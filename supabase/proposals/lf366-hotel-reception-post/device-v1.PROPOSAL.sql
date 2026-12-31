-- LF366 — association durable d'un poste Réception Hôtel. Proposition hors migrations, NON APPLIQUÉE.
-- Schéma séparé : aucune fonction, table ni déclencheur de #447/#455 n'est modifié.
-- L'appareil garde une clé privée P-256 NON EXPORTABLE ; seule la clé publique est enregistrée ici.
-- La preuve du poste (credential) n'est jamais stockée sur l'appareil : chaque reprise en délivre une neuve,
-- invalide la précédente et ferme la session ouverte. Le PIN reste donc exigé après un rechargement.
-- L'Edge (edge-post.mjs, deviceEnabled) vérifie la signature avant d'appeler resume_v1 : comme pour les PIN,
-- la passerelle est de confiance et personne d'autre ne peut exécuter ces fonctions.
begin;
set local search_path=pg_catalog;
set local lock_timeout='5s';
do $preflight$ begin
  if current_user<>'postgres' or to_regrole('rm_hotel_reception_gateway') is null
    or not exists (select 1 from pg_proc p where p.oid=to_regprocedure('hotel_reception_private.pair(bytea)')
      and md5(replace(p.prosrc,E'\r',''))='71b6dc188cbb332ba1a88163df795ba8' and p.proowner='postgres'::regrole
      and p.prosecdef and p.proconfig=array['search_path=""']) then
    raise exception 'LF366 appareil: identité PIN différente du contrat relu';
  end if;
end $preflight$;

create schema hotel_reception_device_private authorization postgres;
revoke all on schema hotel_reception_device_private from public,anon,authenticated,service_role;
grant usage on schema hotel_reception_device_private to rm_hotel_reception_gateway;
create table hotel_reception_device_private.keys (
  post_id uuid primary key,
  restaurant_id uuid not null,
  public_key bytea not null check (octet_length(public_key)=65 and get_byte(public_key,0)=4),
  created_at timestamptz not null default clock_timestamp(),
  resumed_at timestamptz,
  foreign key (restaurant_id,post_id) references hotel_reception_private.posts(restaurant_id,id)
);
create table hotel_reception_device_private.used_challenges (
  challenge_hash bytea primary key check (octet_length(challenge_hash)=32),
  post_id uuid not null references hotel_reception_device_private.keys(post_id),
  expires_at timestamptz not null
);
create index used_challenges_post on hotel_reception_device_private.used_challenges(post_id,expires_at);
alter table hotel_reception_device_private.keys enable row level security;
alter table hotel_reception_device_private.used_challenges enable row level security;
revoke all on all tables in schema hotel_reception_device_private
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;

-- Association par le code à usage unique existant, avec la clé publique de l'appareil.
create function hotel_reception_device_private.pair_v1(p_hash bytea,p_key bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; post hotel_reception_private.posts%rowtype;
begin
  if octet_length(p_key) is distinct from 65 or get_byte(p_key,0)<>4 then return '{"ok":false,"code":"denied"}'; end if;
  result := hotel_reception_private.pair(p_hash);
  if result->'ok' is distinct from 'true'::jsonb then return result; end if;
  select * into strict post from hotel_reception_private.posts p
    where p.credential_hash=sha256(convert_to('lf366-hotel-post-v1:'||(result->>'credential'),'UTF8'));
  insert into hotel_reception_device_private.keys(post_id,restaurant_id,public_key) values(post.id,post.restaurant_id,p_key);
  return result||jsonb_build_object('id',post.id);
end $$;

-- Clé publique d'un poste encore valable, pour la vérification de la signature par l'Edge.
create function hotel_reception_device_private.key_v1(p_post uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce((select jsonb_build_object('ok',true,'key',encode(k.public_key,'hex'))
    from hotel_reception_device_private.keys k
    join hotel_reception_private.posts p on (p.restaurant_id,p.id)=(k.restaurant_id,k.post_id)
    join hotel_reception_private.venues v on v.restaurant_id=k.restaurant_id and v.enabled
    where k.post_id=p_post and p.revoked_at is null and p.credential_hash is not null),'{"ok":false,"code":"denied"}'::jsonb)
$$;

-- Après signature vérifiée : épreuve utilisable une seule fois, preuve du poste renouvelée, session fermée.
create function hotel_reception_device_private.resume_v1(p_post uuid,p_key bytea,p_challenge bytea,p_expires timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid; credential text; stamp timestamptz;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  if octet_length(p_challenge) is distinct from 32 or p_expires is null then return denied; end if;
  select k.restaurant_id into venue from hotel_reception_device_private.keys k where k.post_id=p_post and k.public_key=p_key;
  if venue is null then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  stamp := clock_timestamp();
  if p_expires<=stamp or p_expires>stamp+interval '2 min' then return denied; end if;
  perform 1 from hotel_reception_private.venues v where v.restaurant_id=venue and v.enabled for share;
  if not found then return denied; end if;
  perform 1 from hotel_reception_private.posts p where p.id=p_post and p.restaurant_id=venue
    and p.revoked_at is null and p.credential_hash is not null for update;
  if not found then return denied; end if;
  delete from hotel_reception_device_private.used_challenges c where c.post_id=p_post and c.expires_at<stamp-interval '5 min';
  insert into hotel_reception_device_private.used_challenges values(p_challenge,p_post,p_expires) on conflict do nothing;
  if not found then return denied; end if;
  credential := encode(extensions.gen_random_bytes(32),'hex');
  update hotel_reception_private.posts p
    set credential_hash=sha256(convert_to('lf366-hotel-post-v1:'||credential,'UTF8')) where p.id=p_post;
  delete from hotel_reception_private.sessions s where s.restaurant_id=venue and s.post_id=p_post;
  update hotel_reception_device_private.keys k set resumed_at=stamp where k.post_id=p_post;
  return jsonb_build_object('ok',true,'credential',credential);
end $$;
revoke all on all functions in schema hotel_reception_device_private
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;
grant execute on function hotel_reception_device_private.pair_v1(bytea,bytea),
  hotel_reception_device_private.key_v1(uuid),
  hotel_reception_device_private.resume_v1(uuid,bytea,bytea,timestamptz) to rm_hotel_reception_gateway;
commit;

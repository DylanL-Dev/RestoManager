-- LF366 — noms autorisés sur un poste Réception Hôtel. Proposition hors migrations, NON APPLIQUÉE.
-- Schéma séparé : aucune fonction, table ni déclencheur de #447/#455 n'est modifié.
-- Un poste ne montre que les profils que le Responsable y a autorisés. Sans autorisation : aucun nom.
-- Seul changement d'accès : la passerelle ouvre une session par open_v1, qui exige cette autorisation.
-- Edge à livrer dans la même opération : edge-post.mjs avec rosterEnabled.
begin;
set local search_path=pg_catalog;
set local lock_timeout='5s';

do $preflight$
declare f record; gateway oid := to_regrole('rm_hotel_reception_gateway');
begin
  if current_user<>'postgres' or gateway is null then raise exception 'LF366 poste: prérequis absent'; end if;
  for f in select * from (values
    ('pair(bytea)','71b6dc188cbb332ba1a88163df795ba8'),
    ('open_session(bytea,uuid,bytea)','a8b5d7adf119323631b88ce224c6ae37'),
    ('session_state(bytea,bytea)','7b48942384674b6bf315a3c7298e0297'),
    ('close_session(bytea,bytea)','ec13bd9b887ab55b304b56a3b7a8515c')) v(signature,body) loop
    if not exists (select 1 from pg_proc p where p.oid=to_regprocedure('hotel_reception_private.'||f.signature)
        and md5(replace(p.prosrc,E'\r',''))=f.body and p.proowner='postgres'::regrole and p.prosecdef
        and p.proconfig=array['search_path=""'] and has_function_privilege(gateway,p.oid,'EXECUTE')) then
      raise exception 'LF366 poste: identité PIN différente du contrat relu (%)',f.signature;
    end if;
  end loop;
end $preflight$;

create schema hotel_reception_roster_private authorization postgres;
revoke all on schema hotel_reception_roster_private from public,anon,authenticated,service_role;
grant usage on schema hotel_reception_roster_private to rm_hotel_reception_gateway;

create table hotel_reception_roster_private.post_profiles (
  restaurant_id uuid not null,
  post_id uuid not null,
  employee_id uuid not null,
  granted_by uuid not null,
  granted_at timestamptz not null default clock_timestamp(),
  primary key (post_id,employee_id),
  foreign key (restaurant_id,post_id) references hotel_reception_private.posts(restaurant_id,id),
  foreign key (restaurant_id,employee_id) references hotel_reception_private.profiles(restaurant_id,id)
);
alter table hotel_reception_roster_private.post_profiles enable row level security;
revoke all on hotel_reception_roster_private.post_profiles from public,anon,authenticated,service_role,rm_hotel_reception_gateway;

-- Responsable : lit (p_profiles null) ou remplace la liste d'un poste. Même identité vérifiée que manage().
create function hotel_reception_roster_private.post_profiles_v1(p_actor uuid,p_auth_session uuid,p_post uuid,p_profiles uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  venue uuid; stamp timestamptz;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
begin
  select s.restaurant_id into venue from public.staff_profiles s
    where s.user_id=p_actor and s.active and s.role='fb_admin';
  if venue is null then return denied; end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  stamp := clock_timestamp();
  perform 1 from public.staff_profiles s
    where s.user_id=p_actor and s.restaurant_id=venue and s.active and s.role='fb_admin' for share;
  if not found then return denied; end if;
  perform 1 from auth.sessions s where s.id=p_auth_session and s.user_id=p_actor
    and (s.not_after is null or s.not_after>stamp) for share;
  if not found then return denied; end if;
  perform 1 from hotel_reception_private.venues v where v.restaurant_id=venue and v.enabled for share;
  if not found then return denied; end if;
  perform 1 from hotel_reception_private.posts p where p.restaurant_id=venue and p.id=p_post and p.revoked_at is null
    and (p.credential_hash is not null or p.pair_expires_at>stamp) for share;
  if not found then return denied; end if;
  if p_profiles is not null then
    if cardinality(p_profiles)>50 or array_position(p_profiles,null) is not null or exists (
      select 1 from unnest(p_profiles) x(id) where not exists (select 1 from hotel_reception_private.profiles f
        where f.restaurant_id=venue and f.id=x.id and f.revoked_at is null)) then return denied; end if;
    delete from hotel_reception_roster_private.post_profiles g where g.post_id=p_post and g.employee_id<>all(p_profiles);
    insert into hotel_reception_roster_private.post_profiles(restaurant_id,post_id,employee_id,granted_by)
      select distinct venue,p_post,x.id,p_actor from unnest(p_profiles) x(id) on conflict do nothing;
    delete from hotel_reception_private.sessions s
      where s.restaurant_id=venue and s.post_id=p_post and s.employee_id<>all(p_profiles);
  end if;
  return jsonb_build_object('ok',true,'id',p_post,'profiles',coalesce((
    select jsonb_agg(g.employee_id order by g.employee_id) from hotel_reception_roster_private.post_profiles g
      join hotel_reception_private.profiles f on (f.restaurant_id,f.id)=(g.restaurant_id,g.employee_id)
      where g.post_id=p_post and f.revoked_at is null),'[]'::jsonb));
end $$;

-- Poste : identifiant et nom des seuls profils actifs autorisés ici. L'établissement vient de la preuve du poste.
create function hotel_reception_roster_private.roster_v1(p_post bytea)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce((select jsonb_build_object('ok',true,'post',p.label,'profiles',coalesce((
      select jsonb_agg(jsonb_build_object('id',f.id,'label',f.label) order by f.label,f.id)
        from hotel_reception_roster_private.post_profiles g
        join hotel_reception_private.profiles f on (f.restaurant_id,f.id)=(g.restaurant_id,g.employee_id)
        where g.post_id=p.id and g.restaurant_id=p.restaurant_id and f.revoked_at is null),'[]'::jsonb))
    from hotel_reception_private.posts p
    join hotel_reception_private.venues v on v.restaurant_id=p.restaurant_id and v.enabled
    where p.credential_hash=p_post and p.revoked_at is null),'{"ok":false,"code":"denied"}'::jsonb)
$$;

-- Ouverture : un profil non autorisé suit exactement le chemin d'un profil inconnu (même coût, même refus,
-- échec compté sur le poste). La liste n'est donc pas un simple masquage.
create function hotel_reception_roster_private.open_v1(p_post bytea,p_employee uuid,p_pin bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare venue uuid; allowed uuid;
begin
  select p.restaurant_id into venue from hotel_reception_private.posts p where p.credential_hash=p_post;
  if venue is null then return '{"ok":false,"code":"denied"}'; end if;
  perform pg_advisory_xact_lock(hashtextextended('hotel-reception-pin-v1:'||venue::text,0));
  select g.employee_id into allowed from hotel_reception_roster_private.post_profiles g
    join hotel_reception_private.posts p on (p.restaurant_id,p.id)=(g.restaurant_id,g.post_id)
    where p.credential_hash=p_post and g.employee_id=p_employee;
  return hotel_reception_private.open_session(p_post,allowed,p_pin);
end $$;

revoke all on all functions in schema hotel_reception_roster_private
  from public,anon,authenticated,service_role,rm_hotel_reception_gateway;
grant execute on function hotel_reception_roster_private.post_profiles_v1(uuid,uuid,uuid,uuid[]),
  hotel_reception_roster_private.roster_v1(bytea),hotel_reception_roster_private.open_v1(bytea,uuid,bytea)
  to rm_hotel_reception_gateway;
revoke execute on function hotel_reception_private.open_session(bytea,uuid,bytea) from rm_hotel_reception_gateway;
commit;

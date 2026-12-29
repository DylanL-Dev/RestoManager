-- LF-EMAIL-02 (#402) — rappel une heure avant, dans la file private.rm015_mail existante.
-- PROPOSITION NON APPLIQUÉE. Aucun envoi, aucune planification, aucun réglage activé par ce script.
-- Réapplicable. Retour : v1.ROLLBACK.sql.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$declare current_hash text;begin
 if to_regprocedure('private.rm015_reminder_live(private.rm015_mail,timestamptz)') is null then
  select md5(prosrc) into current_hash from pg_proc where oid=to_regprocedure('public.rm015_mail_v1(text,jsonb)');
  if current_hash is distinct from 'c850fab99e59e7ae03cd86558030d214' then raise exception 'LF-EMAIL-02 : rm015_mail_v1 a divergé, relire avant application';end if;
 end if;
end $$;
-- Rôle propriétaire des fonctions : déjà accordé avec SET par RM-015. Aucune appartenance n'est créée ni modifiée ici.
do $$begin
 if not pg_has_role(current_user,'rm015_public_writer','SET') then raise exception 'LF-EMAIL-02 : SET ROLE rm015_public_writer requis';end if;
 perform set_config('lf_email_02.installer',current_user,true);
end $$;
-- CREATE est ajouté seulement s'il manque, puis retiré seulement dans ce cas.
do $$declare s text;added text:='';begin
 foreach s in array array['private','public'] loop
  if not exists(select 1 from pg_namespace n,aclexplode(n.nspacl) a where n.nspname=s and a.grantee='rm015_public_writer'::regrole and a.privilege_type='CREATE') then
   execute format('grant create on schema %I to rm015_public_writer',s);added:=added||s||',';
  end if;
 end loop;
 perform set_config('lf_email_02.create_added',added,true);
end $$;
-- Heure réservée visée par le rappel. Elle dédoublonne même si la version du dossier change (note, table).
alter table private.rm015_mail add column if not exists remind_for timestamptz;
do $$begin if not exists(select 1 from pg_constraint where conname='rm015_mail_remind_for' and conrelid='private.rm015_mail'::regclass) then
 alter table private.rm015_mail add constraint rm015_mail_remind_for check((event='reminder')=(remind_for is not null));end if;end $$;
create unique index if not exists rm015_mail_reminder_once on private.rm015_mail(request_id,remind_for) where event='reminder';

set local role rm015_public_writer;
-- Fenêtre : de 60 à 30 minutes avant l'heure réservée. Plus tard, le rappel n'est plus envoyé.
-- starts_at est un instant absolu : minuit et changement d'heure ne décalent pas l'heure H-1.
create or replace function private.rm015_reminder_due(p_restaurant uuid,p_stamp timestamptz) returns table(request_id uuid,version integer,starts_at timestamptz) language sql stable security invoker set search_path='' as $$
 select r.id,r.version,b.starts_at from public.reservations b join private.rm015_requests r on r.reservation_id=b.id and r.restaurant_id=b.restaurant_id
 where b.restaurant_id=p_restaurant and b.status in ('reserved','confirmed') and b.starts_at>=p_stamp+interval '30 minutes' and b.starts_at<=p_stamp+interval '60 minutes'
  and r.state='confirmed' and nullif(btrim(r.contact->>'email'),'') is not null
  and not exists(select 1 from private.rm015_mail done where done.request_id=r.id and done.event='reminder' and done.remind_for=b.starts_at)
  -- Réservation faite ou changée moins d'une heure avant : son propre message suffit.
  and not exists(select 1 from private.rm015_mail recent where recent.request_id=r.id and recent.event<>'reminder' and recent.created_at>b.starts_at-interval '60 minutes')
 order by b.starts_at,r.id limit 200
$$;
create or replace function private.rm015_reminder_live(p_mail private.rm015_mail,p_stamp timestamptz) returns boolean language sql stable security invoker set search_path='' as $$
 select p_stamp between p_mail.remind_for-interval '60 minutes' and p_mail.remind_for-interval '30 minutes' and exists(select 1 from private.rm015_requests r join public.reservations b on b.id=r.reservation_id and b.restaurant_id=r.restaurant_id
  where r.id=p_mail.request_id and r.restaurant_id=p_mail.restaurant_id and r.state='confirmed' and b.status in ('reserved','confirmed') and b.starts_at=p_mail.remind_for)
$$;

create or replace function public.rm015_mail_v1(p_action text,p_payload jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.rm015_mail;r private.rm015_requests;c private.rm015_settings;claimed uuid;result jsonb:='[]';v jsonb;added integer;total integer:=0;stamp timestamptz:=private.rm015_now();
begin
 if current_setting('role',true) is distinct from 'service_role' or (coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'sub'))::uuid) is not null or p_action not in ('claim','ack','fail','remind','verify','protocol') then raise exception 'Accès refusé' using errcode='42501';end if;
 if p_action='protocol' then return jsonb_build_object('version',2);end if;
 if p_action='remind' then
  -- Repérage sans verrou, puis relecture sous le verrou du restaurant concerné, toujours dans le même ordre.
  for c in select * from private.rm015_settings order by restaurant_id loop
   perform set_config('rm015.restaurant',c.restaurant_id::text,true);
   if not exists(select 1 from private.rm015_reminder_due(c.restaurant_id,stamp)) then continue;end if;
   perform private.rm015_scope(c.restaurant_id);
   insert into private.rm015_mail(restaurant_id,request_id,version,event,remind_for,next_at,created_at)
    select c.restaurant_id,due.request_id,due.version,'reminder',due.starts_at,stamp,stamp from private.rm015_reminder_due(c.restaurant_id,stamp) due on conflict do nothing;
   get diagnostics added=row_count;total:=total+added;
  end loop;
  return jsonb_build_object('queued',total);
 end if;
 if p_action='claim' then
  -- Un rappel n'est servi que si l'appelant l'a explicitement activé. Sinon il reste en file, puis expire à 30 minutes.
  for j in select * from private.rm015_mail where ((state='queued' and next_at<=stamp) or (state='sending' and lease_until<stamp)) and (event<>'reminder' or p_payload->'reminders'='true'::jsonb) order by restaurant_id,created_at,id limit 5 loop
   perform private.rm015_scope(j.restaurant_id);perform private.rm015_expire(j.restaurant_id);
   if j.created_at<stamp-interval '23 hours' then update private.rm015_mail set state='uncertain' where id=j.id and state in ('sending','queued');continue;end if;
   if exists(select 1 from private.rm015_mail newer where newer.request_id=j.request_id and newer.version>j.version and newer.event<>'reminder' and newer.state<>'superseded')
    or (j.event='reminder' and not private.rm015_reminder_live(j,stamp)) then update private.rm015_mail set state='superseded' where id=j.id and state in ('queued','sending');continue;end if;
   claimed:=gen_random_uuid();
   update private.rm015_mail set state='sending',lease=claimed,lease_until=stamp+interval '90 seconds',attempts=attempts+1 where id=j.id and ((state='queued' and next_at<=stamp) or (state='sending' and lease_until<stamp));
   if not found then continue;end if;
   select * into strict r from private.rm015_requests where id=j.request_id;select * into strict c from private.rm015_settings where restaurant_id=j.restaurant_id;
   v:=private.rm015_view(r.id)->'data';
  -- Liste fermée : ni note, ni allergie, ni chambre, ni téléphone du client ne quittent la base.
  result:=result||jsonb_build_array(jsonb_build_object('id',j.id,'lease',claimed,'event',j.event,'email',r.contact->>'email','tokenCipher',r.token_cipher,'restaurant',c.slug,'restaurantName',coalesce(nullif(c.public_profile->>'name',''),(select name from public.restaurants where id=c.restaurant_id)),'restaurantProfile',jsonb_build_object('address',c.public_profile->'address','phone',c.public_profile->'phone'),'firstName',r.contact->>'firstName','record',jsonb_build_object('state',v->'state','reference',v->'reference','deadline',v->'deadline','tokenExpiresAt',v->'tokenExpiresAt','canModify',v->'canModify','canCancel',v->'canCancel',
    'draft',jsonb_build_object('party',v->'draft'->'party','date',v->'draft'->'date','time',v->'draft'->'time'),
    'booking',case when jsonb_typeof(v->'booking')='object' then jsonb_build_object('party',v->'booking'->'party','date',v->'booking'->'date','time',v->'booking'->'time') end)));
  end loop;return result;
 end if;
 select * into j from private.rm015_mail where id=(p_payload->>'id')::uuid;
 if not found then return jsonb_build_object('accepted',false);end if;perform private.rm015_scope(j.restaurant_id);
 if p_action='verify' then
  if j.lease is distinct from (p_payload->>'lease')::uuid or j.state<>'sending' or j.lease_until<=stamp then return jsonb_build_object('accepted',false);end if;
  if exists(select 1 from private.rm015_mail newer where newer.request_id=j.request_id and newer.version>j.version and newer.event<>'reminder' and newer.state<>'superseded') or (j.event='reminder' and not private.rm015_reminder_live(j,stamp)) then
   update private.rm015_mail set state='superseded',lease_until=null where id=j.id and state='sending';return jsonb_build_object('accepted',false);
  end if;
  return jsonb_build_object('accepted',true);
 end if;
 if p_action='ack' then
  update private.rm015_mail set state='sent',sent_at=stamp,provider_id=left(p_payload->>'providerId',200),lease_until=null where id=j.id and lease=(p_payload->>'lease')::uuid and state='sending';
 else
  update private.rm015_mail set state=case when (p_payload->>'terminal')::boolean then 'failed' when attempts>=8 then 'uncertain' else 'queued' end,next_at=stamp+make_interval(secs=>least(3600,30*(2^least(attempts,7))::integer)),lease_until=null where id=j.id and lease=(p_payload->>'lease')::uuid and state='sending';
  if found then perform private.rm015_audit_event(j.request_id,'email_failure',null,null);end if;
 end if;
 return jsonb_build_object('accepted',found);
end $$;
revoke all on function private.rm015_reminder_due(uuid,timestamptz),private.rm015_reminder_live(private.rm015_mail,timestamptz) from public,anon,authenticated,service_role;
do $$begin perform set_config('role',current_setting('lf_email_02.installer'),true);end $$;
do $$declare s text;begin
 foreach s in array array['private','public'] loop
  if s=any(string_to_array(current_setting('lf_email_02.create_added'),',')) then execute format('revoke create on schema %I from rm015_public_writer',s);end if;
 end loop;
end $$;
commit;

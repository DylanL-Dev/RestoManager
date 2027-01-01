create or replace function public.rm015_mail_v1(p_action text,p_payload jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.rm015_mail;r private.rm015_requests;c private.rm015_settings;claimed uuid;result jsonb:='[]';v jsonb;added integer;total integer:=0;stamp timestamptz:=private.rm015_now();
begin
 if current_setting('role',true) is distinct from 'service_role' or (coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'sub'))::uuid) is not null or p_action not in ('claim','ack','fail','remind','verify','protocol') then raise exception 'Accès refusé' using errcode='42501';end if;
 if p_action='protocol' then return jsonb_build_object('version',2);end if;
 -- LF-MAIL-REPLI: normal mail stays hard OFF until a separately authorized release.
 if true then raise exception 'MAIL_STOPPED_PENDING_EXPLICIT_RESUME' using errcode='55000';end if;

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

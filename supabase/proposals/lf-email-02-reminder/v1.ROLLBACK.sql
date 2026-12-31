-- LF-EMAIL-02 (#402) — retour à la file d'origine. PROPOSITION NON APPLIQUÉE.
-- Désactiver d'abord RM015_REMINDERS_ENABLED. L'historique des rappels et sa colonne sont conservés.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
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
do $$begin if not (select rolsuper or rolbypassrls from pg_roles where rolname=current_user) then raise exception 'LF-EMAIL-02 : un rôle qui voit toute la file est requis';end if;end $$;
update private.rm015_mail set state='superseded',lease_until=null where event='reminder' and state in ('queued','sending');
do $$begin if exists(select 1 from private.rm015_mail where event='reminder' and state in ('queued','sending')) then raise exception 'LF-EMAIL-02 : rappels encore actifs';end if;end $$;
set local role rm015_public_writer;
create or replace function public.rm015_mail_v1(p_action text,p_payload jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.rm015_mail;r private.rm015_requests;c private.rm015_settings;claimed uuid;result jsonb:='[]';stamp timestamptz:=private.rm015_now();
begin
 if current_setting('role',true) is distinct from 'service_role' or (coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb ->> 'sub'))::uuid) is not null or p_action not in ('claim','ack','fail') then raise exception 'Accès refusé' using errcode='42501';end if;
 if p_action='claim' then
  for j in select * from private.rm015_mail where (state='queued' and next_at<=stamp) or (state='sending' and lease_until<stamp) order by restaurant_id,created_at,id limit 5 loop
   perform private.rm015_scope(j.restaurant_id);perform private.rm015_expire(j.restaurant_id);
   if j.created_at<stamp-interval '23 hours' then update private.rm015_mail set state='uncertain' where id=j.id and state in ('sending','queued');continue;end if;
   if exists(select 1 from private.rm015_mail newer where newer.request_id=j.request_id and newer.version>j.version and newer.state<>'superseded') then update private.rm015_mail set state='superseded' where id=j.id and state in ('queued','sending');continue;end if;
   claimed:=gen_random_uuid();
   update private.rm015_mail set state='sending',lease=claimed,lease_until=stamp+interval '90 seconds',attempts=attempts+1 where id=j.id and ((state='queued' and next_at<=stamp) or (state='sending' and lease_until<stamp));
   if not found then continue;end if;
   select * into strict r from private.rm015_requests where id=j.request_id;select * into strict c from private.rm015_settings where restaurant_id=j.restaurant_id;
   result:=result||jsonb_build_array(jsonb_build_object('id',j.id,'lease',claimed,'event',j.event,'email',r.contact->>'email','tokenCipher',r.token_cipher,'restaurant',c.slug,'restaurantName',coalesce(nullif(c.public_profile->>'name',''),(select name from public.restaurants where id=c.restaurant_id)),'restaurantProfile',c.public_profile,'record',private.rm015_view(r.id)->'data'));
  end loop;return result;
 end if;
 select * into j from private.rm015_mail where id=(p_payload->>'id')::uuid;
 if not found then return jsonb_build_object('accepted',false);end if;perform private.rm015_scope(j.restaurant_id);
 if p_action='ack' then
  update private.rm015_mail set state='sent',sent_at=stamp,provider_id=left(p_payload->>'providerId',200),lease_until=null where id=j.id and lease=(p_payload->>'lease')::uuid and state='sending';
 else
  update private.rm015_mail set state=case when (p_payload->>'terminal')::boolean then 'failed' when attempts>=8 then 'uncertain' else 'queued' end,next_at=stamp+make_interval(secs=>least(3600,30*(2^least(attempts,7))::integer)),lease_until=null where id=j.id and lease=(p_payload->>'lease')::uuid and state='sending';
  if found then perform private.rm015_audit_event(j.request_id,'email_failure',null,null);end if;
 end if;
 return jsonb_build_object('accepted',found);
end $$;
drop function if exists private.rm015_reminder_live(private.rm015_mail,timestamptz);
drop function if exists private.rm015_reminder_due(uuid,timestamptz);
do $$begin perform set_config('role',current_setting('lf_email_02.installer'),true);end $$;
do $$declare s text;begin
 foreach s in array array['private','public'] loop
  if s=any(string_to_array(current_setting('lf_email_02.create_added'),',')) then execute format('revoke create on schema %I from rm015_public_writer',s);end if;
 end loop;
end $$;
commit;

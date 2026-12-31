-- LF391 : prévol de catalogue uniquement. Aucun accès aux lignes métier.
begin read only;
select p.oid::regprocedure as signature, pg_get_userbyid(p.proowner) as owner,
       p.prosecdef as security_definer, p.proconfig, p.proacl,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_exec,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_exec,
       md5(pg_get_functiondef(p.oid)) as definition_md5
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where (n.nspname='public' and p.proname in ('booking_draft_v3','reception_reservations_v1','reception_manage_booking_v1','reception_availability_v2','reception_confirm_booking_v2','reception_reservations_v2','reception_reservations_v3','reception_exterior_command_v1','reception_manage_exterior_v1'))
   or (n.nspname='private' and p.proname in ('rm_reception_actor_v1','rm_reception_state_v1','lock_restaurant_mutation_v1','lf391_reception_room_v2','lf391_reception_notes_v2','reception_availability_v2','reception_confirm_booking_v2','reception_reservations_v2','reception_reservations_v3','reception_exterior_command_v1'))
order by n.nspname,p.proname,p.oid;
select c.oid::regclass as relation, pg_get_userbyid(c.relowner) as owner, c.relrowsecurity,
       c.relforcerowsecurity, c.relacl, po.polname, po.polcmd
from pg_class c join pg_namespace n on n.oid=c.relnamespace
left join pg_policy po on po.polrelid=c.oid
where (n.nspname='public' and c.relname in ('reservations','staff_profiles','table_holds'))
   or (n.nspname='private' and c.relname in ('booking_drafts_v3','lf391_reception_receipts_v2','lf391_reception_exterior_slot_v1'))
order by n.nspname,c.relname,po.polname;
select tgname,tgenabled,md5(pg_get_triggerdef(oid)) as definition_md5
from pg_trigger where tgrelid='public.reservations'::regclass and not tgisinternal
order by tgname;
rollback;

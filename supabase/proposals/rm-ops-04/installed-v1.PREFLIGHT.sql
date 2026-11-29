-- Lecture seule, à exécuter dans une base jetable ou sur DEV après autorisation.
begin read only;
select signature,to_regprocedure(signature) is not null as present
from unnest(array[
 'private.lock_express_service_v1(text)',
 'private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamptz,uuid)',
 'private.express_walkin_v2(text,uuid[],integer,text,text,uuid)',
 'public.quick_release_v1(uuid,uuid,uuid[],boolean)',
 'public.service_sync_state_v1()'
]) as required(signature);
select rolname,rolsuper,rolbypassrls,
 has_schema_privilege(rolname,'private','CREATE') as can_create_private
from pg_roles where rolname='resto_service_writer';
select n.nspname,c.relname,c.relrowsecurity,c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where (n.nspname,c.relname) in (('public','reservations'),('public','reservation_tables'),
 ('public','placement_events'),('private','express_occupant_confirmation'));
select schemaname,tablename from pg_publication_tables
where pubname='supabase_realtime' and schemaname='public'
 and tablename in ('reservations','reservation_tables')
order by tablename;
rollback;

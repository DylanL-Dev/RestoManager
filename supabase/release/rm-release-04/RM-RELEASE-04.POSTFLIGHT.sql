-- RM-RELEASE-04 — Postflight, LECTURE SEULE. À exécuter après la migration (PROD) ou, dès maintenant,
-- sur Supabase DEV pour prouver que le catalogue hébergé correspond au dépôt. Aucune donnée client.
-- Empreintes de référence : chaîne DEV (B2, #292, B3, RM-OPS-04) rejouée sur base jetable ; passages RM-005 :
-- version DEV ou version PROD des phases A/B/C (identiques hors espaces pour install_walkin_group_v4),
-- identique à la migration consolidée appliquée sur la base « catalogue PROD 17/11 » (tests/postgres/rm-release-04.cjs).
-- confirm_reservation : 17452a7f = définition DEV réelle lue le 30/11 (tests/postgres/fixtures/hosted-20261130),
-- obtenue octet pour octet par la migration à partir de la définition PROD réelle 6d2361e6 (RM-015 inclus).
-- RM-OPS-05.1 (#307) : express_placement_v3 (capacité express_operations).
-- #308 : express_first_seat_v1 et service_sync_state_v1 356a9087 (capacité express_first_seat ; DEV 20261203184800).
-- Sur DEV, conforme une fois RM-OPS-05.1 et #308 activés (les deux le sont depuis le 03/12, migration 20261203184800).
-- Section 6 : comptage seul des confirmations temporaires (aucun contenu lu), pour la minimisation des données.
begin transaction read only;
set local statement_timeout = '15s';

with expected(sig,hashes) as (values
 ('private.install_walkin_v3(uuid,integer,text,text)',array['ba4169f612685c3084d7077771b0d39b']),
 ('public.install_walkin_group_v3(uuid[],integer,text,text)',array['039236fb2714af1f3def330220c742f9']),
 ('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)',array['4f541533943175c79158f3293d846590','517bce2f40418ad8e15cf9bdd5ae5b2c']),
 ('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)',array['17452a7f9a73563afb6a379cbd01227f']),
 ('private.express_check_tables_v2(uuid,uuid[],integer,tstzrange,timestamp with time zone,uuid)',array['202a580ca8ed50fea103b6dc0a0bcb40']),
 ('private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid)',array['02da9e87be89317a38818e066ddef96a']),
 ('private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)',array['2f627c62847464a64fc82d29f2ffde9f']),
 ('private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',array['412531f5d81319b12d493bd7c4354b10']),
 ('private.express_first_seat_v1(text,uuid,text,uuid,uuid)',array['570328d7a2c8377bd2c6fef83f34405a']),
 ('private.express_seat_v1(text,uuid,text,uuid,jsonb)',array['11a6bfeb8a0e019882704dfc3e5f8970']),
 ('private.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb)',array['f75465e465e32245cb32de73fb29e1eb']),
 ('private.express_walkin_v1(text,uuid,integer,text,text)',array['54f8783d2d4024d95c45584ae2691602']),
 ('private.express_walkin_v2(text,uuid[],integer,text,text,uuid)',array['e312848ee8833c584f25bcce95e37f49']),
 ('private.lock_express_service_v1(text)',array['ed56e05a26842e5590e3ad56a926ce0b']),
 ('private.quick_release_v1(uuid,uuid,uuid[],boolean)',array['8afc901fb551982451cc9e30ae0877be']),
 ('private.rm_ops_seat_span(timestamp with time zone,timestamp with time zone,timestamp with time zone)',array['6679903c777a68929abe189b0eb10e73']),
 ('public.apply_smart_placement_v3(uuid,jsonb)',array['18ecbde3e3b5868fdc143b853188cf96']),
 ('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)',array['ef3fc1703b38eb3c886d7a31a11078c7']),
 ('public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid)',array['cb0f45693f7925797707c9f2b0e85f07']),
 ('public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)',array['1758b2933455d0d72d865a979f73698b']),
 ('public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',array['881b75414b9568597e629f926837e636']),
 ('public.express_first_seat_v1(text,uuid,text,uuid,uuid)',array['e0375cb17b4623f6e737c6220dbe90c2']),
 ('public.express_seat_v1(text,uuid,text,uuid,jsonb)',array['e11860db8dce48179585b1bd6af7724e']),
 ('public.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb)',array['8a9de04207da79bc87bfaf0484ed134f']),
 ('public.express_walkin_v1(text,uuid,integer,text,text)',array['ab1773250dec3070981d11f1a872bd1c']),
 ('public.express_walkin_v2(text,uuid[],integer,text,text,uuid)',array['4b1d9756df37d4ba7db903ae405ee946']),
 ('public.move_seated_party_v1(uuid,uuid,uuid)',array['80f9f60fa45cc769ad923ab31338bb9f']),
 ('public.quick_release_v1(uuid,uuid,uuid[],boolean)',array['6ccd735338af9f68d6fa827240e4cbe6']),
 ('public.seat_reservation_v1(uuid,text,uuid)',array['625daa80134bf78fbf0f50c7dc9f824a']),
 ('public.seat_with_release_v1(uuid,text,uuid,uuid[],boolean)',array['4d6e7ae459e9d273fa33cbaf78a67d6b']),
 ('public.service_sync_state_v1()',array['356a908756294000aefbd10f5bc57eb0'])
),
entrypoints(sig,authenticated) as (values
 ('public.apply_smart_placement_v3(uuid,jsonb)',true),
 ('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)',false),
 ('public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid)',true),
 ('public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)',true),
 ('public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',true),
 ('public.express_first_seat_v1(text,uuid,text,uuid,uuid)',true),
 ('public.express_seat_v1(text,uuid,text,uuid,jsonb)',true),
 ('public.express_seat_v2(text,uuid,text,uuid,uuid[],jsonb)',true),
 ('public.express_walkin_v1(text,uuid,integer,text,text)',true),
 ('public.express_walkin_v2(text,uuid[],integer,text,text,uuid)',true),
 ('public.move_seated_party_v1(uuid,uuid,uuid)',false),
 ('public.quick_release_v1(uuid,uuid,uuid[],boolean)',true),
 ('public.seat_reservation_v1(uuid,text,uuid)',false),
 ('public.seat_with_release_v1(uuid,text,uuid,uuid[],boolean)',false),
 ('public.service_sync_state_v1()',true)
),
tables(name) as (values ('public.placement_events'),('private.quick_release_audit'),('private.quick_release_receipts'),
 ('private.express_occupant_confirmation'),('private.express_installed_confirmation'),('private.express_placement_confirmation')),
checks(step,item,verdict,detail) as (
 select '1 empreintes',e.sig,
  case when p.oid is null then 'ÉCART' when md5(p.prosrc)=any(e.hashes) then 'OK' else 'ÉCART' end,
  coalesce(md5(p.prosrc),'absente')
 from expected e left join pg_proc p on p.oid=to_regprocedure(e.sig)
 union all
 select '2 droits',s.sig,
  case when to_regprocedure(s.sig) is not null
        and not has_function_privilege('anon',s.sig,'execute')
        and has_function_privilege('authenticated',s.sig,'execute')=s.authenticated then 'OK' else 'ÉCART' end,
  'anon refusé, authenticated '||case when s.authenticated then 'autorisé' else 'refusé (interne)' end
 from entrypoints s
 union all
 select '3 tables',t.name,
  case when c.oid is not null and c.relrowsecurity and c.relforcerowsecurity
        and not has_table_privilege('anon',t.name,'select,insert,update,delete')
        and not has_table_privilege('authenticated',t.name,'update,delete,truncate') then 'OK' else 'ÉCART' end,
  coalesce('rls='||c.relrowsecurity||'/'||c.relforcerowsecurity,'absente')
 from tables t left join pg_class c on c.oid=to_regclass(t.name)
 union all
 select '4 rôle d''écriture','execute public.install_walkin_group_v4',
  case when has_function_privilege('resto_service_writer','public.install_walkin_group_v4(uuid[],integer,text,text,boolean)','execute')
        and not has_function_privilege('anon','public.install_walkin_group_v4(uuid[],integer,text,text,boolean)','execute') then 'OK' else 'ÉCART' end,
  'appel interne Express v2 autorisé, anon refusé'
 union all
 select '4 rôle d''écriture','resto_service_writer',
  case when has_schema_privilege('resto_service_writer','public','create') or has_schema_privilege('resto_service_writer','private','create')
       then 'ÉCART' else 'OK' end,'aucun droit de création'
 union all
 select '5 capacités',c.name,
  case when strpos(p.prosrc,'{capabilities,'||c.name||'}')>0 then 'OK' else 'ÉCART' end,'annoncée par service_sync_state_v1'
 from (values ('quick_release'),('express_service'),('express_service_v2'),('express_installed'),('express_operations'),('express_first_seat')) c(name)
 left join pg_proc p on p.oid='public.service_sync_state_v1()'::regprocedure
 union all
 select '6 confirmations temporaires',t.name,case when to_regclass(t.name) is null then 'ÉCART' else 'INFO' end,
  case when to_regclass(t.name) is null then 'absente'
   else (xpath('/row/c/text()',query_to_xml(format('select count(*)||'' ligne(s), dont ''||count(*) filter (where expires_at<=clock_timestamp())||'' expirée(s) — comptage seul'' as c from %s',t.name),false,true,'')))[1]::text end
 from (values ('private.express_placement_confirmation'),('private.express_installed_confirmation'),('private.express_occupant_confirmation')) t(name)
)
select step,item,verdict,detail from checks
union all
select '9 synthèse','—',case when count(*) filter (where verdict='ÉCART')=0 then 'CONFORME' else 'NON CONFORME' end,
 count(*) filter (where verdict='OK')||' OK, '||count(*) filter (where verdict='ÉCART')||' écart(s)'
from checks
order by 1,2;
rollback;

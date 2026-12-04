'use strict';
// RM-RELEASE-04 — assemble the Coup de feu SQL already active on Supabase DEV into one
// PROD transaction, plus two distinct reverse paths. No database client, no network.
//   DISABLE: closes Coup de feu (capabilities, RPC) and keeps the #292 fix. Non-destructive.
//   RESTORE: DISABLE + every pre-existing object modified by the migration back to its exact PROD
//            definition (hash-verified). Re-introduces the PROD room-guard defects fixed by #292.
//
//   node scripts/prepare-rm-release-04.cjs            print the migration
//   node scripts/prepare-rm-release-04.cjs --disable  print the deactivation
//   node scripts/prepare-rm-release-04.cjs --restore  print the full restoration
//   node scripts/prepare-rm-release-04.cjs --write    regenerate supabase/release/rm-release-04/
//   node scripts/prepare-rm-release-04.cjs --check    fail if the committed files drifted
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {buildExpressReleaseSql,buildExpressRollbackSql}=require('./prepare-rm-release-03b.cjs');

const root=path.resolve(__dirname,'..');
const proposals=path.join(root,'supabase/proposals');
const output=path.join(root,'supabase/release/rm-release-04');
const read=file=>fs.readFileSync(path.join(proposals,file),'utf8');

// PROD only: MAIN's RM-005 hotfix (20261111221500) wrote the second-occupant room guard on
// several lines, DEV on one line. #292 patches the exact DEV text and fails closed otherwise.
// This step rewrites whitespace only, proves it inside the transaction, and is a no-op on DEV.
const prodGuardLayout=`do $rm_release_04_prod_layout$
declare
 target regprocedure:='private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)'::regprocedure;
 dev_layout text:=$dev$if v_room is not null and not (v_role='fb_admin' and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]' and current_setting('restomanager.second_occupant_confirmed',true)='yes') and exists ($dev$;
 prod_layout text:=$prod$if v_room is not null and not (
      v_role='fb_admin'
      and p_notes='[RM:WALKIN_SEPARATE_OCCUPANT_V1]'
      and current_setting('restomanager.second_occupant_confirmed',true)='yes'
    ) and exists ($prod$;
 old_body text;
 new_body text;
begin
 select prosrc into strict old_body from pg_proc where oid=target;
 if strpos(old_body,prod_layout)=0 then return; end if;
 if length(old_body)-length(replace(old_body,prod_layout,''))<>length(prod_layout) then
  raise exception 'RM-RELEASE-04 : garde chambre PROD présente plusieurs fois. Arrêt.';
 end if;
 new_body:=replace(old_body,prod_layout,dev_layout);
 if regexp_replace(old_body,'\\s+','','g')<>regexp_replace(new_body,'\\s+','','g') then
  raise exception 'RM-RELEASE-04 : la normalisation de la garde chambre ne doit changer que les espaces.';
 end if;
 execute replace(pg_get_functiondef(target),old_body,new_body);
end
$rm_release_04_prod_layout$;`;

// PROD only: MAIN's RM-005 hotfix revoked install_walkin_group_v4 from PUBLIC and granted it to
// authenticated. On DEV it kept the default ACL. Express v2 calls it from SECURITY DEFINER code owned
// by the internal NOLOGIN role resto_service_writer, so PROD needs this one explicit grant.
const writerMarker='RM-RELEASE-04 : execute accordé à resto_service_writer';
const prodWriterGrant=`do $rm_release_04_prod_writer$
declare target regprocedure:='public.install_walkin_group_v4(uuid[],integer,text,text,boolean)'::regprocedure;
begin
 if not has_function_privilege('resto_service_writer',target,'execute') then
  if obj_description(target,'pg_proc') is not null then
   raise exception 'RM-RELEASE-04 : commentaire existant sur install_walkin_group_v4, droit interne non traçable. Arrêt.';
  end if;
  grant execute on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) to resto_service_writer;
  comment on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) is '${writerMarker}';
 end if;
 if has_function_privilege('anon',target,'execute') then
  raise exception 'RM-RELEASE-04 : install_walkin_group_v4 ne doit pas être exécutable par anon.';
 end if;
end
$rm_release_04_prod_writer$;`;

// Same order and same text as the four migrations applied on Supabase DEV.
const steps=[
 {dev:'20261128043616',label:'B2 — moteur v4, libération renforcée, Express v1 (scripts/prepare-rm-release-03b.cjs)',sql:()=>buildExpressReleaseSql()},
 {label:'Adaptation PROD — garde chambre RM-005 (espaces uniquement) et appel interne des passages groupés (sans effet sur DEV)',sql:()=>'begin;\n'+prodGuardLayout+'\n'+prodWriterGrant+'\ncommit;\n'},
 {dev:'20261128122725',label:'#292 — garde chambre robuste au NULL',file:'rm-ops-engine/express-room-conflict-v1.PROPOSAL.sql'},
 {dev:'20261128140716',label:'B3 — occupants, fusions, permutations (Express v2)',file:'rm-ops-engine/express-service-v2.PROPOSAL.sql'},
 {dev:'20261129202347',label:'RM-OPS-04 — clients installés, noms des passages',file:'rm-ops-04/installed-v1.PROPOSAL.sql'},
 {label:'RM-OPS-05.1 — contrat de placement versionné express_placement_v3, capacité express_operations (#307)',file:'rm-ops-05.1/placement-v3.PROPOSAL.sql'},
 {dev:'20261203184800',label:'Première affectation d\'une réservation sans table express_first_seat_v1, capacité express_first_seat (#308)',file:'rm-release-04-first-seat/first-seat-v1.PROPOSAL.sql'}
];
// PROD rollback must be non-destructive (AGENTS.md §2): the DEV rollbacks drop RM-OPS-04 objects and
// empty the B3 confirmations. Here every entry point is closed instead; tables, columns, journals and
// rows are kept, so a later re-installation finds them intact.
const ops04Rollback=`begin;
revoke all on function public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 private.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid),
 public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text),
 private.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)
 from public,anon,authenticated,service_role;
commit;
`;
function withoutLine(text,line,name){
 if(text.split('\n').filter(row=>row===line).length!==1)throw Error('Ligne attendue une fois dans '+name+' : '+line);
 return text.split('\n').filter(row=>row!==line).join('\n');
}
// RM-OPS-05.1: the DEV rollback drops the contract and its table. Here the server-side switch is the capability
// projection plus the RPC rights: express_operations disappears and express_placement_v3 is closed, whatever
// the page switch says. Only the temporary 60-second confirmations are purged (they carry a client name and a
// room; RM-OPS-04 and B3 confirmations too); reservations, assignments, placement_events and audits are never touched.
const ops051Drops=['drop function if exists public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid);',
 'drop function if exists private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid);',
 'drop table if exists private.express_placement_confirmation;'];
// #308: same principle. The DEV rollback drops the first-seat contract; here it is closed and the capability removed.
const firstSeatDisable=()=>{
 let text=read('rm-release-04-first-seat/first-seat-v1.ROLLBACK.sql');
 for(const line of ['drop function if exists public.express_first_seat_v1(text,uuid,text,uuid,uuid);',
  'drop function if exists private.express_first_seat_v1(text,uuid,text,uuid,uuid);'])text=withoutLine(text,line,'first-seat-v1.ROLLBACK.sql');
 // Replayable DISABLE: the guard accepts every known projection (PROD and lot), not only the #308 states.
 const sync=known['public.service_sync_state_v1()'];
 text=once(text,"md5(prosrc) in ('e40689a84c4a4eaac9bbc5ce5eca8226','356a908756294000aefbd10f5bc57eb0')",
  'md5(prosrc) in ('+[sync.prod,...sync.lot].map(hash=>`'${hash}'`).join(',')+')','first-seat-v1.ROLLBACK.sql');
 return once(text,"set local statement_timeout='60s';\n",`set local statement_timeout='60s';
revoke all on function public.express_first_seat_v1(text,uuid,text,uuid,uuid),
 private.express_first_seat_v1(text,uuid,text,uuid,uuid)
 from public,anon,authenticated,service_role;
`,'first-seat-v1.ROLLBACK.sql');
};
const ops051Disable=()=>{
 let text=read('rm-ops-05.1/placement-v3.ROLLBACK.sql');
 for(const line of ops051Drops)text=withoutLine(text,line,'placement-v3.ROLLBACK.sql');
 return once(text,"set local statement_timeout='60s';\n",`set local statement_timeout='60s';
revoke all on function public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid),
 private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)
 from public,anon,authenticated,service_role;
-- Targeted purge: temporary confirmations only (RM-OPS-05.1, RM-OPS-04 and B3), never reservations or their history.
delete from private.express_placement_confirmation;
delete from private.express_installed_confirmation;
delete from private.express_occupant_confirmation;
`,'placement-v3.ROLLBACK.sql');
};
function once(text,from,to,name){
 if(text.split(from).length!==2)throw Error('Motif attendu une fois dans '+name+' : '+from.trim());
 return text.replace(from,()=>to);
}
const disableSteps=[
 {label:'#308 → RM-OPS-05.1 : capacité express_first_seat retirée, contrat de première affectation fermé',sql:firstSeatDisable},
 {label:'RM-OPS-05.1 → RM-OPS-04 : capacité express_operations retirée, contrat fermé, confirmations temporaires purgées',sql:ops051Disable},
 {label:'RM-OPS-04 → B3 : RPC fermées, table et colonnes de confirmation conservées',sql:()=>ops04Rollback},
 {label:'B3 → B2 (express-service-v2.ROLLBACK.sql ; confirmations temporaires déjà purgées à l\'étape 1)',
  sql:()=>withoutLine(read('rm-ops-engine/express-service-v2.ROLLBACK.sql'),'delete from private.express_occupant_confirmation;','express-service-v2.ROLLBACK.sql')},
 {label:'B2 → état avant Coup de feu (scripts/prepare-rm-release-03b.cjs --rollback)',sql:()=>buildExpressRollbackSql()}
];

function body(text,name){
 const match=text.match(/^((?:--[^\n]*\n|\s)*?)begin;\s*([\s\S]+)\ncommit;\s*$/u);
 if(!match)throw Error('Transaction attendue (begin; … commit;) dans '+name);
 if(/^\s*(?:begin|commit|rollback|end)\s*;\s*$/im.test(match[2].replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/g,'')))
  throw Error('Frontière de transaction inattendue dans '+name);
 return match[2].trim();
}
const sha=text=>crypto.createHash('sha256').update(text).digest('hex');
const source=step=>step.sql?step.sql():read(step.file);
const sourceName=step=>step.file||step.label;

// Every pre-existing object the migration modifies or calls, with each definition it may legitimately
// have (md5 of prosrc): PROD before the lot, DEV, and the intermediate/final states of this lot (re-run).
// PROD walk-ins come from RM-005 phases A/B/C (14/11, archive #121). Anything else stops BEFORE any change.
// confirm_reservation: REAL hosted definitions read-only on 30/11 (tests/postgres/fixtures/hosted-20261130):
//  prod 6d2361e6 = catalogue of 17/11 + RM-015 20261118190351 (held_by<> → IS DISTINCT FROM, web holds);
//  dev  ee21d444 = DEV before #292 = PROD with the single-line guard layout;
//  lot  17452a7f = DEV after #292 (20261128122725) = result of this lot on PROD, byte for byte.
const known={
 'public.apply_smart_placement_v3(uuid,jsonb)':{prod:'4d7538c16784ba283ab62ead4c8a4054',lot:['18ecbde3e3b5868fdc143b853188cf96']},
 'public.service_sync_state_v1()':{prod:'4fff7cd8e1d7c14df367529fae939851',lot:['21f20f78cba91677b5e146d2b0dff6c1','042e6e352daefe12b250472e5bb7829a','675252cbfe284cfa54d68ef65e0f2843','e40689a84c4a4eaac9bbc5ce5eca8226','356a908756294000aefbd10f5bc57eb0']},
 'private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)':{prod:'6d2361e6b3f99dc8ed20abbbbab58273',dev:['ee21d4447239814de0076fd0432cb686'],lot:['17452a7f9a73563afb6a379cbd01227f']},
 'private.install_walkin_v3(uuid,integer,text,text)':{prod:'ba4169f612685c3084d7077771b0d39b'},
 'public.install_walkin_group_v3(uuid[],integer,text,text)':{prod:'039236fb2714af1f3def330220c742f9'},
 'public.install_walkin_group_v4(uuid[],integer,text,text,boolean)':{prod:'517bce2f40418ad8e15cf9bdd5ae5b2c',dev:['4f541533943175c79158f3293d846590']},
 'private.restaurant_service_open_at_v1(uuid,timestamp with time zone)':{prod:'591fbac1db0ea62d8a7bff1076c8b728'}
};
const allowed=entry=>[entry.prod,...(entry.dev||[]),...(entry.lot||[])];
const knownValues=Object.entries(known).map(([signature,entry])=>` ('${signature}',array[${allowed(entry).map(hash=>`'${hash}'`).join(',')}])`).join(',\n');

const prerequisites=`do $rm_release_04_prerequisites$
declare
 missing text;
 unknown text;
begin
 if current_setting('server_version_num')::int < 150000 then
  raise exception 'RM-RELEASE-04 : PostgreSQL 15 ou plus requis.';
 end if;
 select string_agg(signature,', ') into missing
  from unnest(array[
   'private.rm012_sync_api()','public.service_sync_state_v1()',
   'private.lock_restaurant_mutation_v1()','private.staff_restaurant()','private.current_staff_role()',
   'public.change_reservation_status_v3(uuid,text,text)'
  ]) signature
  where to_regprocedure(signature) is null;
 if missing is not null then
  raise exception 'RM-RELEASE-04 : prérequis absents (%). Exécuter le préflight et RM-012-VERIF (#298).',missing;
 end if;
 if not exists(select 1 from pg_roles where rolname='resto_service_writer' and not rolcanlogin and not rolsuper and not rolbypassrls) then
  raise exception 'RM-RELEASE-04 : rôle resto_service_writer absent ou trop privilégié.';
 end if;
 select string_agg(k.signature||'='||coalesce(md5(p.prosrc),'absente'),', ') into unknown
  from (values
${knownValues}
  ) k(signature,hashes)
  left join pg_proc p on p.oid=to_regprocedure(k.signature)
  where p.oid is null or not md5(p.prosrc)=any(k.hashes);
 if unknown is not null then
  raise exception 'RM-RELEASE-04 : définition(s) inconnue(s), aucun remplacement effectué : %',unknown;
 end if;
 if to_regclass('public.placement_events') is not null
  or to_regprocedure('public.express_seat_v1(text,uuid,text,uuid,jsonb)') is not null then
  raise notice 'RM-RELEASE-04 : objets Coup de feu déjà présents, réapplication idempotente.';
 end if;
end
$rm_release_04_prerequisites$;`;

const postconditions=`do $rm_release_04_postconditions$
declare missing text;
begin
 select string_agg(signature,', ') into missing
  from unnest(array[
   'public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)','public.quick_release_v1(uuid,uuid,uuid[],boolean)',
   'public.express_seat_v1(text,uuid,text,uuid,jsonb)','public.express_walkin_v1(text,uuid,integer,text,text)',
   'public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',
   'private.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)',
   'public.express_first_seat_v1(text,uuid,text,uuid,uuid)','private.express_first_seat_v1(text,uuid,text,uuid,uuid)'
  ]) signature
  where to_regprocedure(signature) is null;
 if missing is not null or to_regclass('public.placement_events') is null or to_regclass('private.express_placement_confirmation') is null then
  raise exception 'RM-RELEASE-04 : installation incomplète (%).',coalesce(missing,'public.placement_events / private.express_placement_confirmation');
 end if;
 if not exists(select 1 from pg_class where oid='private.express_placement_confirmation'::regclass and relrowsecurity and relforcerowsecurity)
  or has_function_privilege('anon','public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)','execute') then
  raise exception 'RM-RELEASE-04 : RLS forcée ou fermeture anonyme absente sur RM-OPS-05.1.';
 end if;
 if has_function_privilege('anon','public.express_first_seat_v1(text,uuid,text,uuid,uuid)','execute')
  or has_function_privilege('service_role','public.express_first_seat_v1(text,uuid,text,uuid,uuid)','execute')
  or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid='private.express_first_seat_v1(text,uuid,text,uuid,uuid)'::regprocedure
   and p.prosecdef and r.rolname='resto_service_writer' and not r.rolsuper and not r.rolbypassrls) then
  raise exception 'RM-RELEASE-04 : contrat de première affectation mal protégé (#308).';
 end if;
 if has_schema_privilege('resto_service_writer','public','CREATE') or has_schema_privilege('resto_service_writer','private','CREATE') then
  raise exception 'RM-RELEASE-04 : resto_service_writer ne doit pas pouvoir créer d''objets.';
 end if;
end
$rm_release_04_postconditions$;`;

// RESTORE only: reverse #292 and the layout step on private.confirm_reservation, remove the traced writer
// grant, then prove every pre-existing object is back to its exact PROD definition.
const roomGuardText=(()=>{
 const text=read('rm-ops-engine/express-room-conflict-v1.PROPOSAL.sql');
 const take=name=>{const match=text.match(new RegExp(' '+name+' text:=(\\$(old|new)\\$[\\s\\S]*?\\$\\2\\$);'));if(!match)throw Error('Texte #292 introuvable : '+name);return match[1];};
 return {broken:take('broken'),fixed:take('fixed'),roomOld:take('room_old'),roomNew:take('room_new')};
})();
const layout=(()=>{
 const take=name=>{const match=prodGuardLayout.match(new RegExp(' '+name+' text:=(\\$(dev|prod)\\$[\\s\\S]*?\\$\\2\\$);'));if(!match)throw Error('Mise en forme introuvable : '+name);return match[1];};
 return {dev:take('dev_layout'),prod:take('prod_layout')};
})();
const prodHash=signature=>known[signature].prod;
const restoreBlock=()=>`do $rm_release_04_restore$
declare
 target regprocedure:='private.confirm_reservation(text,text,integer,timestamptz,timestamptz,uuid[],text)'::regprocedure;
 group4 regprocedure:='public.install_walkin_group_v4(uuid[],integer,text,text,boolean)'::regprocedure;
 broken text:=${roomGuardText.broken};
 fixed text:=${roomGuardText.fixed};
 room_old text:=${roomGuardText.roomOld};
 room_new text:=${roomGuardText.roomNew};
 dev_layout text:=${layout.dev};
 prod_layout text:=${layout.prod};
 old_body text;
 new_body text;
 drift text;
begin
 select prosrc into strict old_body from pg_proc where oid=target;
 if md5(old_body) not in (${allowed(known['private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)']).map(hash=>`'${hash}'`).join(',')}) then
  raise exception 'RM-RELEASE-04 : confirm_reservation inconnue (%), restauration refusée.',md5(old_body);
 end if;
 new_body:=old_body;
 if strpos(new_body,fixed)>0 then
  if length(new_body)-length(replace(new_body,fixed,''))<>length(fixed) or length(new_body)-length(replace(new_body,room_new,''))<>length(room_new) then
   raise exception 'RM-RELEASE-04 : correctif #292 présent plusieurs fois, restauration refusée.';
  end if;
  new_body:=replace(replace(new_body,fixed,broken),room_new,room_old);
 end if;
 if strpos(new_body,dev_layout)>0 then new_body:=replace(new_body,dev_layout,prod_layout); end if;
 if md5(new_body)<>'${prodHash('private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)')}' then
  raise exception 'RM-RELEASE-04 : restauration de confirm_reservation non conforme (%).',md5(new_body);
 end if;
 if new_body<>old_body then execute replace(pg_get_functiondef(target),old_body,new_body); end if;
 if obj_description(group4,'pg_proc')='${writerMarker}' then
  revoke execute on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) from resto_service_writer;
  comment on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) is null;
 end if;
 select string_agg(k.signature||'='||coalesce(md5(p.prosrc),'absente'),', ') into drift
  from (values
${Object.entries(known).map(([signature,entry])=>` ('${signature}','${entry.prod}')`).join(',\n')}
  ) k(signature,hash)
  left join pg_proc p on p.oid=to_regprocedure(k.signature)
  where p.oid is null or md5(p.prosrc)<>k.hash;
 if drift is not null then
  raise exception 'RM-RELEASE-04 : objets non revenus à leur définition PROD : %',drift;
 end if;
end
$rm_release_04_restore$;`;

function header(kind,list){
 return [
  `-- RM-RELEASE-04 — ${kind} du mode Coup de feu. FICHIER GÉNÉRÉ : node scripts/prepare-rm-release-04.cjs --write`,
  '-- Ne jamais exécuter sans autorisation écrite du propriétaire pour la cible nommée (DEV ou PROD).',
  '-- Une seule transaction : toute erreur annule l\'ensemble. Aucune réservation n\'est supprimée ni réécrite.',
  ...list.map((step,index)=>`--  ${index+1}. ${step.label}${step.dev?' — DEV '+step.dev:''} — source sha256 ${sha(source(step))}`),
  ''
 ].join('\n');
}

function buildMigration(){
 return header('Migration consolidée',steps)+[
  'begin;',
  "set local lock_timeout = '3s';",
  "set local statement_timeout = '120s';",
  '',
  prerequisites,
  ...steps.map((step,index)=>`\n-- ===== ${index+1}. ${step.label} =====\n`+body(source(step),sourceName(step))),
  '',
  postconditions,
  '',
  'commit;',
  ''
 ].join('\n');
}

// Server-side switch, proven inside the DISABLE transaction whatever the page switch says: no Coup de feu
// capability in the projection, no staff or anonymous role able to call any express_* entry point,
// and no temporary confirmation left (client names and rooms).
const disableProof=`do $rm_release_04_disabled$
declare body text;open_rpc text;left_rows bigint;
begin
 select prosrc into strict body from pg_proc where oid='public.service_sync_state_v1()'::regprocedure;
 if body ~ '(express_service|express_service_v2|express_installed|express_operations|express_first_seat|quick_release)' then
  raise exception 'RM-RELEASE-04 : capacité Coup de feu encore annoncée par service_sync_state_v1.';
 end if;
 select string_agg(p.oid::regprocedure::text||'/'||r.role,', ') into open_rpc
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('authenticated'),('service_role')) r(role)
  where n.nspname in ('public','private') and p.proname like 'express\\_%'
    and has_function_privilege(r.role,p.oid,'execute');
 if open_rpc is not null then raise exception 'RM-RELEASE-04 : entrée Coup de feu encore exécutable : %',open_rpc; end if;
 select (select count(*) from private.express_placement_confirmation)+(select count(*) from private.express_installed_confirmation)
  +(select count(*) from private.express_occupant_confirmation) into left_rows;
 if left_rows<>0 then raise exception 'RM-RELEASE-04 : confirmations temporaires non purgées (%).',left_rows; end if;
end
$rm_release_04_disabled$;`;

function buildDisable(){
 return header('Désactivation',disableSteps)+[
  '-- Désactive le Coup de feu : capacités retirées, RPC Coup de feu fermées, verrou d\'origine du placement v3.',
  '-- Côté serveur, indépendamment de l\'interrupteur de la page : capacités retirées (dont express_operations et express_first_seat),',
  '-- toutes les entrées express_* fermées.',
  '-- Non destructif pour l\'exploitation : aucune table, colonne, réservation, affectation ni journal supprimé.',
  '-- Seule purge : confirmations temporaires (RM-OPS-05.1, RM-OPS-04, B3), qui peuvent contenir nom client et chambre.',
  '-- Conserve volontairement le correctif #292 (garde chambre NULL et établissement) et le droit interne éventuel.',
  '-- Pour revenir exactement aux définitions PROD d\'avant le lot : RM-RELEASE-04.RESTORE.sql.',
  'begin;',
  "set local lock_timeout = '3s';",
  "set local statement_timeout = '120s';",
  ...disableSteps.map((step,index)=>`\n-- ===== ${index+1}. ${step.label} =====\n`+body(source(step),sourceName(step))),
  '',
  '-- ===== Preuve : désactivation effective côté serveur =====',
  disableProof,
  '',
  'commit;',
  ''
 ].join('\n');
}

function buildRestore(){
 const steps=[...disableSteps,{label:'Restauration exacte des objets préexistants (confirm_reservation, droit interne) et vérification des empreintes PROD',sql:()=>'begin;\n'+restoreBlock()+'\ncommit;\n'}];
 return header('Restauration complète',steps)+[
  '-- PROD uniquement. Désactivation, puis retour exact de chaque objet préexistant modifié par la migration :',
  '-- apply_smart_placement_v3, service_sync_state_v1, private.confirm_reservation, droit interne sur install_walkin_group_v4.',
  '-- ATTENTION : réintroduit le défaut PROD corrigé par #292 (garde chambre NULL : un fb_admin peut réserver une chambre déjà',
  '-- occupée sur le créneau) ; le filtre explicite par établissement disparaît (la RLS forcée continue d\'isoler les établissements).',
  '-- Même preuve de désactivation côté serveur que DISABLE, puis retour exact des définitions PROD.',
  '-- Les objets créés par le lot restent présents mais fermés (aucune suppression de données ni de structure).',
  'begin;',
  "set local lock_timeout = '3s';",
  "set local statement_timeout = '120s';",
  ...steps.map((step,index)=>`\n-- ===== ${index+1}. ${step.label} =====\n`+body(source(step),sourceName(step))),
  '',
  '-- ===== Preuve : désactivation effective côté serveur =====',
  disableProof,
  '',
  'commit;',
  ''
 ].join('\n');
}

// Read-only PROD preflight, generated from the same `known` table as the migration (single source).
function buildPreflight(){
 const list=values=>`array[${values.map(hash=>`'${hash}'`).join(',')}]::text[]`;
 const knownRows=Object.entries(known).map(([signature,entry])=>` ('${signature}',${list([entry.prod])},${list(entry.dev||[])},${list(entry.lot||[])})`).join(',\n');
 return `-- RM-RELEASE-04 — Préflight, LECTURE SEULE (catalogue uniquement, aucune ligne client, aucune écriture).
-- FICHIER GÉNÉRÉ : node scripts/prepare-rm-release-04.cjs --write (mêmes empreintes que la migration).
-- Projet PROD attendu : tnsrkargogckgtsxipwd. Exécution par le propriétaire uniquement, après RM-012-VERIF (#298).
-- Même règle que la migration : toute définition inconnue d'un objet modifié ou appelé = ARRÊT, aucune migration.
-- Verdicts OK, INFO ou ARRÊT ; la ligne « Z synthèse » donne GO ou NO-GO. Empreintes : md5(prosrc).
-- PROD attendue = catalogue PROD du 17/11 + fonctions de passage des phases RM-005 A/B/C du 14/11 (archive #121).
begin transaction read only;
set local statement_timeout = '15s';

with known(sig,prod,dev,lot) as (values
${knownRows}
),
required(sig) as (values
 ('private.rm012_sync_api()'),('public.service_sync_state_v1()'),('private.lock_restaurant_mutation_v1()'),
 ('private.staff_restaurant()'),('private.current_staff_role()'),('public.change_reservation_status_v3(uuid,text,text)')
),
absent(sig) as (values
 ('public.placement_events'),('public.apply_smart_placement_v4(uuid,jsonb,boolean,boolean)'),
 ('public.quick_release_v1(uuid,uuid,uuid[],boolean)'),('public.express_seat_v1(text,uuid,text,uuid,jsonb)'),
 ('public.express_walkin_v1(text,uuid,integer,text,text)'),('public.express_walkin_v2(text,uuid[],integer,text,text,uuid)'),
 ('public.express_named_walkin_v1(text,uuid[],integer,text,text,uuid,text)'),
 ('public.express_placement_v3(text,text,uuid,uuid[],jsonb,boolean,jsonb,uuid)'),('private.express_placement_confirmation'),
 ('public.express_first_seat_v1(text,uuid,text,uuid,uuid)')
),
writer as (select rolcanlogin,rolsuper,rolbypassrls from pg_roles where rolname='resto_service_writer'),
group4 as (select to_regprocedure('public.install_walkin_group_v4(uuid[],integer,text,text,boolean)') as oid),
checks(step,item,verdict,detail) as (
 select 'A prérequis',r.sig,case when to_regprocedure(r.sig) is null then 'ARRÊT' else 'OK' end,
        case when to_regprocedure(r.sig) is null then 'absent' else 'présent' end
  from required r
 union all
 select 'B définitions connues',k.sig,
  case when p.oid is not null and md5(p.prosrc)=any(k.prod||k.dev||k.lot) then 'OK' else 'ARRÊT' end,
  case when p.oid is null then 'absente'
       when md5(p.prosrc)=any(k.prod) then 'PROD attendue'
       when md5(p.prosrc)=any(k.dev) then 'version DEV'
       when md5(p.prosrc)=any(k.lot) then 'déjà modifiée par ce lot (réapplication)'
       else 'INCONNUE '||md5(p.prosrc)||' : aucune migration' end
  from known k left join pg_proc p on p.oid=to_regprocedure(k.sig)
 union all
 select 'C rôle d''écriture','resto_service_writer',
  case when exists(select 1 from writer where not rolcanlogin and not rolsuper and not rolbypassrls) then 'OK' else 'ARRÊT' end,
  coalesce((select 'login='||rolcanlogin||' super='||rolsuper||' bypassrls='||rolbypassrls from writer),'absent')
 union all
 select 'C rôle d''écriture','hérite de authenticated','INFO',
  case when pg_has_role('resto_service_writer','authenticated','usage') then 'oui (comme indiqué par 20261109210500)'
       else 'non : droit interne sur install_walkin_group_v4 accordé et tracé par la migration' end
 union all
 select 'C rôle d''écriture','execute private.restaurant_service_open_at_v1',
  case when to_regprocedure('private.restaurant_service_open_at_v1(uuid,timestamp with time zone)') is not null
        and has_function_privilege('resto_service_writer','private.restaurant_service_open_at_v1(uuid,timestamp with time zone)','execute')
       then 'OK' else 'ARRÊT' end,'requis par Express'
 union all
 select 'C rôle d''écriture','commentaire install_walkin_group_v4',
  case when (select oid from group4) is null then 'ARRÊT'
       when has_function_privilege('resto_service_writer',(select oid from group4),'execute') then 'OK'
       when obj_description((select oid from group4),'pg_proc') is null then 'OK' else 'ARRÊT' end,
  coalesce(obj_description((select oid from group4),'pg_proc'),'aucun (droit interne traçable)')
 union all
 select 'C rôle d''écriture','anon sur install_walkin_group_v4',
  case when (select oid from group4) is not null and has_function_privilege('anon',(select oid from group4),'execute') then 'ARRÊT' else 'OK' end,
  'doit être refusé'
 union all
 select 'C rôle d''écriture','create public/private',
  case when has_schema_privilege('resto_service_writer','public','create') or has_schema_privilege('resto_service_writer','private','create')
       then 'ARRÊT' else 'OK' end,'doit être refusé'
 union all
 select 'D objets du lot',a.sig,
  case when coalesce(to_regclass(a.sig)::text,to_regprocedure(a.sig)::text) is null then 'OK' else 'INFO' end,
  case when coalesce(to_regclass(a.sig)::text,to_regprocedure(a.sig)::text) is null then 'absent (attendu)' else 'déjà présent : réapplication idempotente' end
  from absent a
 union all
 select 'E migrations','supabase_migrations.schema_migrations','INFO',
  (select count(*)||' versions, dernière '||coalesce(max(version),'-') from supabase_migrations.schema_migrations)
)
select step,item,verdict,detail from checks
union all
select 'Z synthèse','—',
 case when count(*) filter (where verdict='ARRÊT')=0 then 'GO' else 'NO-GO' end,
 count(*) filter (where verdict='ARRÊT')||' ligne(s) ARRÊT, '||count(*) filter (where verdict='INFO')||' ligne(s) INFO'
from checks
order by 1,2;
rollback;
`;
}

const files={'RM-RELEASE-04.PREFLIGHT.sql':buildPreflight,'RM-RELEASE-04.MIGRATION.sql':buildMigration,'RM-RELEASE-04.DISABLE.sql':buildDisable,'RM-RELEASE-04.RESTORE.sql':buildRestore};

if(require.main===module){
 const [mode]=process.argv.slice(2);
 if(!mode)process.stdout.write(buildMigration());
 else if(mode==='--disable')process.stdout.write(buildDisable());
 else if(mode==='--restore')process.stdout.write(buildRestore());
 else if(mode==='--write'){
  fs.mkdirSync(output,{recursive:true});
  for(const [name,build] of Object.entries(files)){const text=build();fs.writeFileSync(path.join(output,name),text);console.log(sha(text)+'  '+name);}
 }else if(mode==='--check'){
  const drift=Object.entries(files).filter(([name,build])=>!fs.existsSync(path.join(output,name))||fs.readFileSync(path.join(output,name),'utf8')!==build());
  if(drift.length){console.error('Fichiers générés obsolètes : '+drift.map(([n])=>n).join(', '));process.exitCode=1;}
  else console.log('RM-RELEASE-04 : fichiers générés à jour.');
 }else throw Error('Usage: node scripts/prepare-rm-release-04.cjs [--disable|--restore|--write|--check]');
}
module.exports={buildPreflight,buildMigration,buildDisable,buildRestore,steps,disableSteps,known};

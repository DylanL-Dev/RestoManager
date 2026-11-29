'use strict';
// RM-RELEASE-04 — assemble the Coup de feu SQL already active on Supabase DEV into one
// PROD transaction, plus its non-destructive rollback. No database client, no network.
//
//   node scripts/prepare-rm-release-04.cjs            print the migration
//   node scripts/prepare-rm-release-04.cjs --rollback print the rollback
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
const prodWriterGrant=`do $rm_release_04_prod_writer$
begin
 if not has_function_privilege('resto_service_writer','public.install_walkin_group_v4(uuid[],integer,text,text,boolean)','execute') then
  grant execute on function public.install_walkin_group_v4(uuid[],integer,text,text,boolean) to resto_service_writer;
 end if;
 if has_function_privilege('anon','public.install_walkin_group_v4(uuid[],integer,text,text,boolean)','execute') then
  raise exception 'RM-RELEASE-04 : install_walkin_group_v4 ne doit pas être exécutable par anon.';
 end if;
end
$rm_release_04_prod_writer$;`;

// Same order and same text as the four migrations applied on Supabase DEV.
const migration=file=>fs.readFileSync(path.join(root,'supabase/migrations',file),'utf8');
const steps=[
 // Coup de feu was built and validated on top of these RM-005 walk-in definitions (four-table groups,
 // weekly hours, tenant-scoped hours #93). The PROD catalogue of 17/11 already holds the booking and
 // Reception functions of this file; its walk-in functions were not captured. Same text: no-op if present.
 {dev:'20261113153000 + 20261113164500',label:'RM-005 — passages alignés sur DEV (horaires hebdomadaires, groupes de 4 tables, #93)',
  sql:()=>'begin;\n'+migration('20261113153000_rm005_walkin_weekly_server_dev.sql').trim()+'\n\n'+migration('20261113164500_rm005_weekly_helper_writer_grant_dev.sql').trim()+'\ncommit;\n'},
 {dev:'20261128043616',label:'B2 — moteur v4, libération renforcée, Express v1 (scripts/prepare-rm-release-03b.cjs)',sql:()=>buildExpressReleaseSql()},
 {label:'Adaptation PROD — garde chambre RM-005 (espaces uniquement) et appel interne des passages groupés (sans effet sur DEV)',sql:()=>'begin;\n'+prodGuardLayout+'\n'+prodWriterGrant+'\ncommit;\n'},
 {dev:'20261128122725',label:'#292 — garde chambre robuste au NULL',file:'rm-ops-engine/express-room-conflict-v1.PROPOSAL.sql'},
 {dev:'20261128140716',label:'B3 — occupants, fusions, permutations (Express v2)',file:'rm-ops-engine/express-service-v2.PROPOSAL.sql'},
 {dev:'20261129202347',label:'RM-OPS-04 — clients installés, noms des passages',file:'rm-ops-04/installed-v1.PROPOSAL.sql'}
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
const rollbackSteps=[
 {label:'RM-OPS-04 → B3 : RPC fermées, table et colonnes de confirmation conservées',sql:()=>ops04Rollback},
 {label:'B3 → B2 (express-service-v2.ROLLBACK.sql sans purge des confirmations)',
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

// Fail closed before any change: every object the DEV chain relied on must exist in PROD.
const prerequisites=`do $rm_release_04_prerequisites$
declare
 missing text;
 placement_md5 text;
begin
 if current_setting('server_version_num')::int < 150000 then
  raise exception 'RM-RELEASE-04 : PostgreSQL 15 ou plus requis.';
 end if;
 select string_agg(signature,', ') into missing
  from unnest(array[
   'private.rm012_sync_api()','public.service_sync_state_v1()',
   'private.lock_restaurant_mutation_v1()','private.staff_restaurant()','private.current_staff_role()',
   'public.apply_smart_placement_v3(uuid,jsonb)','public.change_reservation_status_v3(uuid,text,text)',
   'public.install_walkin_group_v3(uuid[],integer,text,text)','public.install_walkin_group_v4(uuid[],integer,text,text,boolean)',
   'private.restaurant_service_open_at_v1(uuid,timestamp with time zone)','private.confirm_reservation(text,text,integer,timestamp with time zone,timestamp with time zone,uuid[],text)'
  ]) signature
  where to_regprocedure(signature) is null;
 if missing is not null then
  raise exception 'RM-RELEASE-04 : prérequis absents (%). Exécuter le préflight et RM-012-VERIF (#298).',missing;
 end if;
 if not exists(select 1 from pg_roles where rolname='resto_service_writer' and not rolcanlogin and not rolsuper and not rolbypassrls) then
  raise exception 'RM-RELEASE-04 : rôle resto_service_writer absent ou trop privilégié.';
 end if;
 select md5(prosrc) into placement_md5 from pg_proc where oid='public.apply_smart_placement_v3(uuid,jsonb)'::regprocedure;
 if placement_md5 not in ('4d7538c16784ba283ab62ead4c8a4054','18ecbde3e3b5868fdc143b853188cf96') then
  raise exception 'RM-RELEASE-04 : définition PROD de apply_smart_placement_v3 inconnue (%). Arrêt.',placement_md5;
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
   'public.express_seat_v1(text,uuid,text,uuid,jsonb)','public.express_walkin_v1(text,uuid,integer,text,text)'
  ]) signature
  where to_regprocedure(signature) is null;
 if missing is not null or to_regclass('public.placement_events') is null then
  raise exception 'RM-RELEASE-04 : installation incomplète (%).',coalesce(missing,'public.placement_events');
 end if;
 if has_schema_privilege('resto_service_writer','public','CREATE') or has_schema_privilege('resto_service_writer','private','CREATE') then
  raise exception 'RM-RELEASE-04 : resto_service_writer ne doit pas pouvoir créer d''objets.';
 end if;
end
$rm_release_04_postconditions$;`;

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

function buildRollback(){
 return header('Retour arrière consolidé',rollbackSteps)+[
  '-- Désactive les points d\'entrée Coup de feu et rétablit service_sync_state_v1 sans capacités Express.',
  '-- Non destructif : aucune table, colonne, ligne ni réservation supprimée ; journaux et confirmations conservés.',
  '-- Le correctif #292 (garde chambre NULL) est volontairement conservé : il ne fait que refuser plus tôt.',
  'begin;',
  "set local lock_timeout = '3s';",
  "set local statement_timeout = '120s';",
  ...rollbackSteps.map((step,index)=>`\n-- ===== ${index+1}. ${step.label} =====\n`+body(source(step),sourceName(step))),
  '',
  'commit;',
  ''
 ].join('\n');
}

const files={'RM-RELEASE-04.MIGRATION.sql':buildMigration,'RM-RELEASE-04.ROLLBACK.sql':buildRollback};

if(require.main===module){
 const [mode]=process.argv.slice(2);
 if(!mode)process.stdout.write(buildMigration());
 else if(mode==='--rollback')process.stdout.write(buildRollback());
 else if(mode==='--write'){
  fs.mkdirSync(output,{recursive:true});
  for(const [name,build] of Object.entries(files)){const text=build();fs.writeFileSync(path.join(output,name),text);console.log(sha(text)+'  '+name);}
 }else if(mode==='--check'){
  const drift=Object.entries(files).filter(([name,build])=>!fs.existsSync(path.join(output,name))||fs.readFileSync(path.join(output,name),'utf8')!==build());
  if(drift.length){console.error('Fichiers générés obsolètes : '+drift.map(([n])=>n).join(', '));process.exitCode=1;}
  else console.log('RM-RELEASE-04 : fichiers générés à jour.');
 }else throw Error('Usage: node scripts/prepare-rm-release-04.cjs [--rollback|--write|--check]');
}
module.exports={buildMigration,buildRollback,steps,rollbackSteps};

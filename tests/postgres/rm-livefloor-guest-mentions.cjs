'use strict';
const assert = require('node:assert/strict');
const { employeeDatabase, receiver, manager, station, venue, otherVenue, lit } = require('./rm-employee-service-support.cjs');
const proposal = 'supabase/proposals/rm-livefloor-ux-final/guest-mentions-v1.';
const as = (who, query) => `begin;set local role authenticated;set local request.jwt.claim.sub=${lit(who)};${query};commit;`;
const saved = {v:1,vip:true,regular:true,occasion:'other',occasion_note:'Dîner de groupe fictif'};

async function main() {
 const db = await employeeDatabase();
 try {
  await db.apply(proposal+'PROPOSAL.sql');
  const id = '50000000-0000-4000-8000-000000000841';
  const outsider = '50000000-0000-4000-8000-000000000842';
  const future = '50000000-0000-4000-8000-000000000843';
  const notes = 'ALLERGIES À VÉRIFIER : Noix';
  const day = "((now() at time zone 'Europe/Paris')-interval '5 hours')::date";
  await db.ok(`insert into public.reservations(id,restaurant_id,guest_name,party_size,starts_at,ends_at,notes)
    select id,venue,'Client fictif',2,stamp,stamp+interval '90 minutes',${lit(notes)}
    from (values (${lit(id)}::uuid,${lit(venue)}::uuid,0),(${lit(outsider)},${lit(otherVenue)},0),(${lit(future)},${lit(venue)},1)) r(id,venue,offset_days)
    cross join lateral (select ((${day}+offset_days)+time '19:30') at time zone 'Europe/Paris' as stamp) hours;`);
  const row = () => db.json(`select to_jsonb(r) from public.reservations r where id=${lit(id)}`);
  const version = async () => ({revision:(await db.json(as(manager,'select public.service_sync_state_v1()'))).revision,
   edit:(await row()).edit_version});
  const write = (expected, mentions, rid=id) => `select public.set_guest_mentions_v1(${lit(expected.revision)},${lit(rid)},${lit(expected.edit)},${mentions === null ? 'null' : lit(JSON.stringify(mentions))+'::jsonb'})`;
  const deny = async (actor, sql, pattern) => {
   const result = await db.sql(as(actor,sql));
   assert.notEqual(result.code,0);
   assert.match(result.stderr,pattern);
  };
  const base = await row(), before = await version();
  await deny(receiver,write(before,saved),/réservée/);
  await deny(station(1),write(before,saved),/réservée/);
  await deny(manager,write(before,saved,outsider),/introuvable/);
  const futureVersion=await db.ok(`select edit_version from public.reservations where id=${lit(future)}`);
  await deny(manager,write({...before,edit:futureVersion},saved,future),/service en cours/);
  for (const invalid of [{...saved,v:'1'}, {v:1,vip:true,occasion:null}, {...saved,occasion:null},
   {...saved,occasion_note:' '}, {...saved,date_of_birth:'1980-01-01'}]) {
   await deny(manager,write(before,invalid),/reservations_guest_mentions_shape/);
  }
  const receipt = await db.json(as(manager,write(before,saved)));
  const after = await row(), updated = await version();
  assert.notEqual(updated.revision,before.revision,'le signal de synchronisation évolue');
  assert.notEqual(updated.edit,before.edit);
  assert.equal(receipt.version,after.edit_version,'version réelle après le trigger');
  assert.deepEqual(after.guest_mentions,saved);
  assert.equal(after.notes,base.notes);
  assert.equal(after.status,base.status);
  await deny(manager,write(before,null),/service a changé/i);
  await deny(manager,write({...updated,edit:before.edit},null),/fiche a changé/i);
  assert.deepEqual(await db.json(as(manager,`select guest_mentions from public.reservations where id=${lit(id)}`)),saved);
  assert.deepEqual(await db.json(as(manager,`select coalesce(jsonb_agg(id),'[]'::jsonb) from public.reservations where id=${lit(outsider)}`)),[]);
  assert.deepEqual(await db.json(as(station(1),`select coalesce(jsonb_agg(id),'[]'::jsonb) from public.reservations where id=${lit(id)}`)),[]);
  await db.json(as(manager,write(updated,null)));
  assert.equal((await row()).guest_mentions,null);
  await db.apply(proposal+'ROLLBACK.sql');
  const reverted=await row();
  assert.equal(reverted.notes,notes);
  assert.equal(reverted.starts_at,base.starts_at);
  assert.equal(Object.hasOwn(reverted,'guest_mentions'),false);
  assert.equal(await db.json("select to_jsonb(to_regprocedure('public.set_guest_mentions_v1(text,uuid,uuid,jsonb)') is null)"),true);
  console.log('PASS mentions : rôles #367, établissement, service, forme stricte, version, signal, création et effacement, repli');
 } finally { await db.stop(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

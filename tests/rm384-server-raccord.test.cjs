const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const md5=s=>crypto.createHash('md5').update(s).digest('hex');
test('all legacy paths have exact owner/hash guards and one narrowly-scoped edit',async()=>{
 const {routes,transformRoomRouting,prepareRoomRouting}=await import('../service-rooms/server-raccord.mjs');
 const names=['private.acquire_table_hold','private.acquire_table_hold_v2','private.confirm_reservation','public.booking_draft_v3','private.update_reservation_v4','private.express_check_tables_v2','public.apply_smart_placement_v3','public.apply_smart_placement_v4','public.move_seated_party_v1','public.seat_reservation_v1','public.rm_release05_install_v1','private.rm015_slot'];
 assert.deepEqual(Object.keys(routes).sort(),names.sort());
 for(const [name,route] of Object.entries(routes)){
  assert.match(route.hash,/^[a-f0-9]{32}$/);assert.ok(['postgres','resto_service_writer','rm015_public_writer'].includes(route.owner));
  if(!route.edits)continue;
  const sample=`CREATE OR REPLACE FUNCTION ${name}(a uuid)\nAS $$\n${route.edits.map(e=>e.before).join('\n-- unrelated SQL retained\n')}\n$$;`;
  const changed=transformRoomRouting(name,sample);
  for(const e of route.edits)assert.ok(changed.includes(e.after));
  assert.equal(changed.includes('-- unrelated SQL retained'),route.edits.length>1);
  assert.throws(()=>transformRoomRouting(name,sample.replace(route.edits[0].before,'-- changed by another mission')),/drift/);
  assert.throws(()=>prepareRoomRouting(name,sample,route.owner),/hash/);
 }
 assert.throws(()=>prepareRoomRouting('private.acquire_table_hold','', 'anon'),/owner/);
});
test('exact live definitions: every declared replacement preserves the existing function; no emitted SQL is executed',{skip:!process.env.RM384_LIVE_DEFS},async()=>{
 const {routes,prepareRoomRouting}=await import('../service-rooms/server-raccord.mjs');
 const definitions=JSON.parse(fs.readFileSync(process.env.RM384_LIVE_DEFS,'utf8'));
 for(const [name,route] of Object.entries(routes)){
  const rows=definitions.filter(d=>`${d.schema}.${d.name}`===name);assert.equal(rows.length,1,name);
  const d=rows[0];assert.equal(md5(d.definition),route.hash,name);assert.equal(d.owner,route.owner,name);
  const sql=prepareRoomRouting(name,d.definition,d.owner);
  assert.notEqual(sql,d.definition,name);assert.ok(sql.includes('rm384_')||name==='private.acquire_table_hold_v2');
  assert.equal(sql.slice(0,sql.indexOf('AS $function$')),d.definition.slice(0,d.definition.indexOf('AS $function$')),name+' preserves signature, security and search path');
 }
});

'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {booking,lit}=require('./rm012-support.cjs');
const table=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const ids=numbers=>numbers?'array['+numbers.map(n=>lit(table(n))).join(',')+']::uuid[]':'null';
const script=name=>fs.readFileSync(path.join(__dirname,'../../supabase/proposals/rm-ops-04/installed-v1.'+name+'.sql'),'utf8');

module.exports=async function verifyInstalled(db,reset){
 const migrate=name=>db.ok('set role rm_quick_hosted_admin;'+script(name)+'reset role;');
 const as=(user,sql)=>db.json(db.ctx(user,sql));
 const reject=async (user,sql,reason,role='authenticated')=>{
  const result=await db.sql(db.ctx(user,sql,role));
  assert.notEqual(result.code,0,result.stdout);
  assert.match(result.stderr,reason);
 };
 await reset();
 const preflight=await db.ok(script('PREFLIGHT'));
 assert.match(preflight,/express_walkin_v2.*\|t/);
 assert.match(preflight,/resto_service_writer\|f\|f\|f/);
 await migrate('PROPOSAL');
 await migrate('PROPOSAL');
 const snapshot=(user=1)=>db.snapshot(user);
 const row=async id=>(await snapshot()).reservations.find(r=>r.id===id);
 const rev=async(user=1)=>(await snapshot(user)).revision;
 const walk=(revision,numbers,room=null,name=null,token=null)=>
  `select public.express_named_walkin_v1(${lit(revision)},${ids(numbers)},2,${lit(room?'hotel':'exterieur')},${lit(room)},${lit(token)},${lit(name)})`;
 const edit=(revision,r,{name='Éloïse Fictive',type='hotel',room='42',guests=2,destination=null,token=null}={})=>
  `select public.express_edit_installed_v1(${lit(revision)},${lit(r.id)},${lit(r.edit_version)},${lit(name)},${lit(room)},${lit(type)},${guests},${ids(destination)},${lit(token)})`;
 assert.equal((await snapshot()).capabilities.express_installed,1);
 assert.equal(await db.ok(`select has_table_privilege('authenticated','private.express_installed_confirmation','select')
  or has_function_privilege('anon','public.express_edit_installed_v1(text,uuid,uuid,text,text,text,integer,uuid[],uuid)','execute')
  or has_schema_privilege('resto_service_writer','private','create')`),'f');
 await db.ok(db.ctx(1,`select public.change_fusion_link_v3(null,${ids([5,6])})`));
 const original=await as(1,walk(await rev(),[5,6]));
 const initial=await row(original.reservation_id);
 const named=await as(2,walk(await rev(),[7],'42','Camille Fictive'));
 assert.equal((await row(named.reservation_id)).guest_name,'Camille Fictive');
 await reject(1,walk(await rev(),[8],'42','Autre nom','00000000-0000-4000-8000-000000000001'),/40001/);
 const walkChallenge=await as(1,walk(await rev(),[8],'42','Autre nom'));
 assert.equal(walkChallenge.status,'room_conflict');
 await reject(1,walk(await rev(),[8],'42','Nom modifié',walkChallenge.token),/40001/);
 const revision=await rev(),request=edit(revision,initial,{guests:6});
 await reject(3,request,/42501/);
 await reject(5,request,/42501/);
 await reject(1,request,/42501/,'anon');
 await reject(4,edit(await rev(4),initial),/42501/);
 await reject(1,edit(revision,initial,{guests:40}),/22023/);
 const challenge=await as(1,request);
 assert.equal(challenge.status,'room_conflict');
 assert.equal(await rev(),revision);
 await reject(2,edit(revision,initial,{guests:6,token:challenge.token}),/40001/);
 await reject(1,edit(revision,initial,{guests:5,token:challenge.token}),/40001/);
 const confirmed=edit(revision,initial,{guests:6,token:challenge.token});
 const results=await Promise.all([db.sql(db.ctx(1,confirmed)),db.sql(db.ctx(1,confirmed))]);
 assert.equal(results.filter(result=>result.code===0).length,1,results.map(x=>x.stderr).join('\n'));
 const edited=await row(initial.id);
 assert.deepEqual([edited.status,edited.seated_at,edited.starts_at,edited.ends_at],['seated',initial.seated_at,initial.starts_at,initial.ends_at]);
 assert.deepEqual([edited.guest_name,edited.hotel_room,edited.walkin_type,edited.party_size],['Éloïse Fictive','42','hotel',6]);
 const assigned=async()=> (await snapshot()).assignments.filter(a=>a.reservation_id===initial.id).map(a=>a.table_id).sort();
 assert.deepEqual(await assigned(),[table(5),table(6)]);
 await reject(1,edit(await rev(),edited,{type:'exterieur',room:null,destination:[7]}),/TABLE_CONFLICT/);
 await as(2,edit(await rev(),edited,{type:'exterieur',room:null,destination:[8]}));
 const moved=await row(initial.id);
 assert.deepEqual([moved.status,moved.seated_at,moved.hotel_room,moved.walkin_type],['seated',initial.seated_at,null,'exterieur']);
 assert.deepEqual(await assigned(),[table(8)]);
 assert.equal(await db.ok(`select count(*) from public.placement_events where reservation_id=${lit(initial.id)} and details->>'installed_edit'='true'`),'2');
 // A move consumes only the remaining occupancy. A new 90-minute walk-in would overlap T5.
 await db.ok(`update public.reservations set starts_at=now(),ends_at=now()+interval '90 minutes',
   seated_at=now()-interval '65 minutes' where id=${lit(initial.id)};
  update public.reservations set starts_at=now()+interval '45 minutes',ends_at=now()+interval '135 minutes'
   where id=${lit(booking(4))};
  update public.reservation_tables set table_id=${lit(table(5))}
   where reservation_id=${lit(booking(4))};`);
 await reject(1,walk(await rev(),[5]),/TABLE_CONFLICT/);
 const remaining=await row(initial.id);
 await as(2,edit(await rev(),remaining,{type:'exterieur',room:null,destination:[5]}));
 const movedAgain=await row(initial.id);
 assert.deepEqual(await assigned(),[table(5)]);
 assert.equal(movedAgain.seated_at,remaining.seated_at);
 const release=await db.ok(db.ctx(1,`select public.quick_release_v1(${lit(initial.id)},${lit(movedAgain.edit_version)},${ids([5])},false)`));
 assert.ok(release);
 assert.equal((await row(initial.id)).status,'released');
 await migrate('ROLLBACK');
 assert.equal((await snapshot()).capabilities.express_installed,undefined);
 assert.equal((await snapshot()).capabilities.express_service_v2,1);
 assert.equal((await row(initial.id)).guest_name,'Éloïse Fictive');
 await migrate('PROPOSAL');
 await require('./rm-ops-05-1.cjs')(db,reset);
 await migrate('ROLLBACK');
 console.log('PASS RM-OPS-04 PostgreSQL : noms, capacité et fusion, confirmation, droits, concurrence, déplacement, libération anticipée et retour B3');
};

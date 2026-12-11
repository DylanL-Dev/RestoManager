'use strict';
// Fresh Unix-socket-only cluster. Requires PostgreSQL bin/ on PATH and node-postgres (pg).
// Example: PATH=/path/to/pg/bin:$PATH NODE_PATH=/path/to/test-tools/node_modules node tests/postgres/rm-livefloor-persistence.cjs
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {Client}=require('pg');
const root=path.resolve(__dirname,'../..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'live-floor-'));
const cluster=path.join(tmp,'data'), clients=[];
const id=(group,n)=>group+'0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const rid=id(1,1), room=id(3,1), table='t-'+id(4,1);
const payload={version:1,rooms:[{id:room,x:0,y:0,w:500,h:400,floor:'pl',wins:[]}],
  pos:{[table]:{room,x:100,y:110,r:0,type:'round2'}},decor:[],
  sections:[{id:'w123',name:'Équipe test',color:'#123abc',tables:[table]}]};
const readFile=p=>fs.readFileSync(path.resolve(root,p),'utf8');
async function connect(who) {
  const c=new Client({host:tmp,port:5432,database:'postgres',user:'postgres'});
  await c.connect(); clients.push(c);
  if (who) {
    await c.query('set role authenticated');
    await c.query("select set_config('request.jwt.claim.sub',$1,false)",[id(2,who)]);
  }
  return c;
}
const save=(c,who,v,p=payload,restaurant=rid)=>c.query('select public.save_live_floor_draft_v1($1,$2,$3,$4) as v',
  [restaurant,id(2,who),v,p]);
const publish=(c,who,base,prev)=>c.query('select public.publish_live_floor_v1($1,$2,$3,$4) as v',
  [rid,id(2,who),base,prev]);
const deny=(promise,code)=>assert.rejects(promise,e=>e.code===code);
async function race(a,b,first,second) {
  await a.query('begin');
  await first();
  const rejected=deny(second(),'40001');
  // Observe the lock waiter before committing the winning writer.
  const watcher=await connect();
  let blocked=false;
  for (let i=0;i<100 && !blocked;i++) {
    const r=await watcher.query('select cardinality(pg_blocking_pids($1))>0 as waiting',[b.processID]);
    blocked=r.rows[0].waiting;
    if (!blocked) await new Promise(resolve=>setTimeout(resolve,10));
  }
  await a.query('commit');
  await rejected;
  assert.ok(blocked,'two transactions actually overlapped');
}
async function run() {
  let started=false;
  try {
    execFileSync('initdb',['-D',cluster,'-U','postgres','--auth=trust'],{stdio:'ignore'});
    execFileSync('pg_ctl',['-D',cluster,'-l',path.join(tmp,'pg.log'),'-o',"-c listen_addresses='' -p 5432 -k "+tmp,'start']);
    started=true;
    const db=await connect();
    await db.query(readFile('tests/postgres/fixture.sql'));
    await db.query(readFile('tests/postgres/seed.sql'));
    await db.query(readFile('supabase/migrations/20261210104127_rm_livefloor_persistence_dev.sql'));
    const a=await connect(1),b=await connect(2),other=await connect(4),reception=await connect(3);
    await deny(save(a,1,null),'22023');
    await deny(save(a,1,1),'40001');
    await deny(save(a,1,0,payload,id(1,2)),'42501');
    await deny(save(a,2,0),'42501');
    await deny(save(reception,3,0),'42501');
    await race(a,b,()=>save(a,1,0),()=>save(b,2,0));
    await race(a,b,()=>save(a,1,1),()=>save(b,2,1));
    const select='select * from public.live_floor_plans';
    assert.equal((await b.query(select)).rows[0].published,null);
    for (const c of [other,reception]) assert.equal((await c.query(select)).rowCount,0);
    await deny(a.query('delete from public.live_floor_plans'),'42501');
    await deny(publish(b,2,null,0),'22023');
    await deny(publish(b,2,2,null),'22023');
    await deny(publish(b,2,1,0),'40001');
    await race(a,b,()=>publish(a,1,2,0),()=>publish(b,2,2,0));
    const changed=structuredClone(payload); changed.pos[table].x=200;
    await save(b,2,2,changed);
    const head=(await a.query(select)).rows[0];
    assert.deepEqual(head.published,payload);assert.deepEqual(head.draft,changed);
    const history='select * from public.live_floor_history';
    assert.deepEqual((await a.query(history)).rows.map(r=>[r.version,r.draft_version,r.payload]),[[1,2,payload]]);
    for (const c of [other,reception]) assert.equal((await c.query(history)).rowCount,0);
    for (const bad of [
      p=>p.rooms[0].id=id(3,2),p=>p.rooms.push(p.rooms[0]),p=>p.rooms[0].w=0,
      p=>p.rooms[0].wins.push({side:'r',a:0,b:1001}),p=>p.pos[table].x=501,
      p=>p.pos[table].room=id(3,2),p=>p.pos['t-'+id(4,9)]=p.pos[table],
      p=>p.pos['1']=p.pos[table],p=>p.pos[table].r=null,p=>p.pos[table].type='unknown',
      p=>p.sections[0].tables.push(table),p=>p.sections[0].color='invalid',
      p=>p.decor.push({id:'d1',room,type:'wall',x:12,y:12,w:-1,h:4,r:0,label:''}),
      p=>p.bg={},p=>p.rooms[0].reservations=[],p=>p.sections[0].tables=[null]
    ]) {
      const d=structuredClone(payload);bad(d);await deny(save(a,1,3,d),'22023');
    }
    const sized=structuredClone(changed); Object.assign(sized.pos[table],{w:120,h:120});
    await deny(save(a,1,3,sized),'22023');
    await db.query(readFile('supabase/migrations/20261211154000_rm_livefloor_table_dimensions_dev.sql'));
    assert.equal((await save(a,1,3,sized)).rows[0].v,4);
    assert.deepEqual((await b.query(select)).rows[0].draft,sized);
    assert.deepEqual((await b.query(select)).rows[0].published,payload);
    for(const dims of [{w:120},{w:120,h:80},{w:19,h:19},{w:601,h:601},{w:'120',h:120}]){
      const bad=structuredClone(changed); Object.assign(bad.pos[table],dims);
      await deny(save(a,1,4,bad),'22023');
    }
    await deny(save(reception,3,4,sized),'42501');
    await deny(save(other,4,4,sized),'42501');
    assert.equal((await publish(a,1,4,1)).rows[0].v,2);
    assert.deepEqual((await b.query(select)).rows[0].published,sized);
    assert.deepEqual((await a.query(history+' order by version')).rows.map(r=>r.payload),[payload,sized]);
    await db.query('update public.restaurant_tables set active=false where id=$1',[id(4,1)]);
    await deny(publish(a,1,4,2),'22023');
    assert.equal((await a.query(history)).rowCount,2);
    await db.query('update public.staff_profiles set active=false where user_id=$1',[id(2,1)]);
    await deny(save(a,1,3),'42501');assert.equal((await a.query(select)).rowCount,0);
    await db.query('set role anon');
    await deny(db.query(select),'42501');await deny(save(db,1,0),'42501');
    console.log('PASS PostgreSQL isolé : RLS, révocation, catalogue, géométrie, brouillon, historique et trois courses observées.');
  } finally {
    await Promise.allSettled(clients.map(c=>c.end()));
    if (started) execFileSync('pg_ctl',['-D',cluster,'-m','fast','stop']);
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e.message,e.code);process.exitCode=1;});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const moduleReady=import('../scripts/live-floor/module/persistence.mjs');
const room='00000000-0000-4000-8000-000000000001';
const doc=w=>({version:1,rooms:[{id:room,x:0,y:0,w,h:400,wins:[],floor:'pl'}],pos:{},decor:[],sections:[]});
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve};};
async function fixture() {
  const {floorDraftSession}=await moduleReady;
  const data=new Map(), writes=[];
  const f={scope:'user-1/tenant-a',online:true,head:null};
  const storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  f.api={read:async()=>structuredClone(f.head),async save(base,payload) {
    if (base!==(f.head?.draft_version ?? 0)) throw {code:'40001'};
    writes.push(payload);
    f.head={draft_version:base+1,draft:payload,published_version:0,published:null};
    return base+1;
  },publish(){throw Error('Publication inattendue');}};
  f.open=()=>floorDraftSession({scope:f.scope,currentScope:()=>f.scope,storage,api:f.api,
    online:()=>f.online,changed:()=>{},delay:5});
  return {...{writes,data},f};
}
test('Un accusé tardif conserve les nouvelles modifications et leur bonne version de base',async()=>{
  const {f,writes}=await fixture(),s=f.open(), started=defer(), release=defer();
  const original=f.api.save;
  f.api.save=async(...args)=>{started.resolve();await release.promise;return original(...args);};
  try {
    await s.refresh();s.edit(doc(500));
    const saving=s.save();await started.promise;
    s.edit(doc(600));release.resolve();await saving;
    assert.equal(s.state.dirty,true);assert.equal(s.state.version,1);assert.deepEqual(s.state.draft,doc(600));
    await s.save();assert.deepEqual(writes,[doc(500),doc(600)]);
    assert.equal(s.state.dirty,false);assert.equal(s.state.version,2);
  } finally {s.close();}
});
test('Une écriture sans accusé est conservée au rechargement et provoque un conflit sûr',async()=>{
  const {f}=await fixture(),a=f.open();
  await a.refresh();
  const original=f.api.save;
  f.api.save=async(...args)=>{await original(...args);throw Error('Connexion interrompue');};
  a.edit(doc(500));await a.save();assert.ok(a.state.dirty);a.close();
  const b=f.open();
  try {
    await b.refresh();
    assert.equal(b.state.conflict,true);assert.deepEqual(b.state.draft,doc(500));
    assert.equal(await b.publish(),false);
  } finally {b.close();}
});
test('Un conflit de brouillon PT409 conserve la saisie et bloque la publication',async()=>{
  const {f}=await fixture(),s=f.open();
  try {
    f.api.save=async()=>{throw {code:'PT409'};};
    await s.refresh();
    s.edit(doc(600));
    assert.equal(await s.save(),false);
    assert.equal(s.state.conflict,true);
    assert.equal(s.state.dirty,true);
    assert.deepEqual(s.state.draft,doc(600));
    assert.equal(await s.publish(),false);
  } finally {s.close();}
});
test('La reprise hors ligne isole utilisateur, établissement et réponse de lecture tardive',async()=>{
  const {f}=await fixture();
  const a=f.open();await a.refresh();f.online=false;a.edit(doc(700));a.close();
  for (const identity of ['user-2/tenant-a','user-1/tenant-b']) {
    f.scope=identity;const other=f.open();
    assert.equal(other.state.draft,null);assert.equal(other.state.dirty,false);other.close();
  }
  f.scope='user-1/tenant-a';const b=f.open();assert.deepEqual(b.state.draft,doc(700));f.online=true;
  const read=defer();f.api.read=()=>read.promise;const pending=b.refresh();
  f.scope='user-2/tenant-b';read.resolve({draft_version:2,draft:doc(800)});
  assert.equal(await pending,false);assert.equal(b.state.version,0);b.close();
});
test('Une reconnexion enregistre le brouillon local une fois sans publication',async()=>{
  const {f,writes}=await fixture();const s=f.open();
  try {
    await s.refresh();f.online=false;s.edit(doc(800));await s.save();
    assert.equal(writes.length,0);assert.match(s.state.message,/Hors ligne/);
    f.online=true;
    const done=defer(),save=f.api.save;
    f.api.save=async(...args)=>{const v=await save(...args);done.resolve();return v;};
    await s.refresh();await done.promise;await new Promise(r=>setImmediate(r));
    assert.equal(s.state.dirty,false);assert.equal(f.head.published,null);assert.deepEqual(writes,[doc(800)]);
  } finally {s.close();}
});
test('Les dimensions personnalisées sont facultatives, bornées et sauvegardées en paire',async()=>{
  const {validateFloorDocument}=await moduleReady;
  const key='t-00000000-0000-4000-8000-000000000002';
  const base=doc(500), shape={room,x:200,y:200,r:15,type:'rect6'};
  base.pos[key]=shape;
  assert.equal(validateFloorDocument(base),base);
  const sized=structuredClone(base);
  Object.assign(sized.pos[key],{w:160,h:85});
  assert.equal(validateFloorDocument(sized),sized);
  for(const dimensions of [{w:160},{h:85},{w:19,h:85},{w:160,h:601},{w:'160',h:85},{w:160,h:85,extra:1},
    {type:'round4',w:160,h:85},{type:'high',w:160,h:85}]){
    const bad=structuredClone(base);
    Object.assign(bad.pos[key],dimensions);
    assert.throws(()=>validateFloorDocument(bad),/incompatible/);
  }
  const {f}=await fixture(), a=f.open();
  try {
    await a.refresh(); a.edit(sized);
    assert.equal(await a.save(),true);
    assert.deepEqual(f.head.draft,sized);
    assert.equal(f.head.published,null);
  } finally {a.close();}
});

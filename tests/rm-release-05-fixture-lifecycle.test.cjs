'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const {LAB}=require('./browser/rm-release-05-fixture-gate.cjs');
const file=path.join(__dirname,'browser/rm-release-05-fixture-lifecycle.cjs');
const runId='12345678-1000-4000-8000-012345678901';
const rowId='12345678-1000-4000-8000-012345678902';
const tuple={id:rowId,restaurant_id:LAB,guest_name:'RM05-QA-'+runId};
const load=()=>fs.existsSync(file)?require(file).withOwnedFixture:undefined;
test('checks creation, reports the original failure, and verifies cleanup after it',async()=>{
 const fn=load();
 assert.equal(typeof fn,'function','the lifecycle must own cleanup');
 let row=null,checks=0,writes=0;
 const err=new Error('installation interrupted');
 await assert.rejects(fn({runId,rowId,create:async e=>{row=e;},read:async()=>{checks++;return row;},
   removeExact:async e=>{assert.deepEqual(e,tuple);writes++;row=null;},
   exercise:async()=>{throw err;}}),e=>e===err);
 assert.equal(writes,1);assert.equal(checks,4);
});
test('recovers after a timed-out creation and never cleans unknown or pre-existing fixtures',async()=>{
 const fn=load();
 assert.equal(typeof fn,'function');
 let row=null,writes=0;
 const args={runId,rowId,create:async e=>{row=e;throw Error('timeout');},read:async()=>row,
   removeExact:async()=>{writes++;row=null;},exercise:async()=>{assert.fail('never run');}};
 await assert.rejects(fn(args),/timeout/);
 assert.equal(writes,1);
 row=tuple;
 await assert.rejects(fn(args),/déjà présent/);
 row=null;
 await assert.rejects(fn({...args,create:async e=>{row={...e,guest_name:'Autre dossier'};}}),/Nettoyage QA non confirmé/);
 assert.equal(writes,1);
});
test('does not claim cleanup if the fixture remains; cannot target a foreign lab',async()=>{
 const fn=load();
 assert.equal(typeof fn,'function');
 let row=null;
 const args={runId,rowId,read:async()=>row,removeExact:async()=>{},exercise:async()=>42};
 await assert.rejects(fn({...args,create:async e=>{row=e;}}),/Nettoyage QA non confirmé/);
 row=null;
 await assert.rejects(fn({...args,create:async e=>{row={...e,restaurant_id:rowId};},removeExact:async()=>assert.fail()}),/Nettoyage QA non confirmé/);
});

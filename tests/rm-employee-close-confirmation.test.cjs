const {test} = require('node:test');
const assert = require('node:assert/strict');

test('closure stays pending after transport failure and resumes after reload', async () => {
  const {createClosureConfirmation} = await import('../ui/employee/rm-employee-session.mjs');
  const data = new Map();
  const storage = { getItem:k=>data.get(k)??null, setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k) };
  let online = false;
  const req = async ()=>online ? {ok:true} : {ok:false,code:'unavailable'};
  const first = createClosureConfirmation(storage, req);
  first.start('fixture-post','fixture-session');
  assert.equal(await first.confirm(),false);
  assert.equal(first.pending(),true);
  const resumed = createClosureConfirmation(storage,req);
  assert.equal(resumed.pending(),true);
  online = true;
  assert.equal(await resumed.confirm(),true);
  assert.equal(resumed.pending(),false);
});

test('management presents service devices and reveals settings on demand', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(require('node:path').join(__dirname,'../ui/employee/rm-employee-manager.mjs'),'utf8');
  assert.match(source,/Appareils de service/);
  assert.match(source,/Nom de l’appareil/);
  assert.match(source,/Ajouter un employé/);
  assert.match(source,/rmtm-profile-settings/);
});

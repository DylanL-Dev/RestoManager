const test = require('node:test');
const assert = require('node:assert/strict');
const load = import('../scripts/live-floor/module/ranks.mjs');
const fallback = [{id:'ancien',name:'Camille',color:'#123456',tables:['one','gone']}];
const tables = [{id:'one'},{id:'two'}];
test('les rangs du service priment sur les valeurs du plan, même après minuit', async () => {
  const {rankAddress, editableServiceRanks} = await load;
  assert.deepEqual(rankAddress({day:'2032-11-08',key:'dinner',now:1455}), ['2032-11-08','dinner']);
  assert.deepEqual(rankAddress({day:'2032-11-08',key:'lunch',now:780}), ['2032-11-08','lunch']);
  assert.equal(rankAddress({day:'2032-11-08',key:null}),null);
  const local = editableServiceRanks(null,fallback,tables);
  local[0].tables.push('two');
  assert.deepEqual(fallback[0].tables,['one','gone']);
  assert.deepEqual(editableServiceRanks({sections:[]},fallback,tables),[]);
  assert.deepEqual(editableServiceRanks({sections:[{id:'current',name:'Sacha',color:'#345678',tables:['two']}]},fallback,tables)[0].tables,['two']);
});
test('attribuer une table à un rang ne la conserve pas dans le précédent', async () => {
  const {assignServiceTable} = await load;
  const rows = [{id:'old',tables:['one']},{id:'new',tables:['two']}];
  assert.deepEqual(assignServiceTable(rows,'one','new').map(s=>s.tables),[[],['two','one']]);
  assert.deepEqual(rows.map(s=>s.tables),[['one'],['two']]);
});

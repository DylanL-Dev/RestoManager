const {test}=require('node:test');const assert=require('node:assert/strict');
const at='2026-12-30T20:01:00+00:00',tables=[{number:1,roomId:'a'},{number:2,roomId:'b'}];
const value={ok:true,at,rights:{employeeId:'fixture-server',rank:{id:'fixture-rank'}},service:{day:'2026-12-30',key:'dinner'},room_states:{day:'2026-12-30',key:'dinner',observedAt:at,rooms:[{room_id:'a',state:'open',active:true},{room_id:'b',state:'reserve',active:true}]}};
test('station scopes only its authorized catalog and exact observation; never drops occupied tables',async()=>{const {employeeRoomPlacement}=await import('../service-rooms/employee-placement-projection.mjs');const s=employeeRoomPlacement(value,tables,true);assert.equal(s.ready,true);assert.equal(s.displayTables,tables);assert.deepEqual(s.newTables,[tables[0]]);assert.equal(s.permitsExisting([2],{status:'seated',tables:[2]}),true);assert.equal(s.permitsNew([2]),false);});
test('other day, rank absent, extra room, missing service projection or stale timestamp block new options',async()=>{const {employeeRoomPlacement}=await import('../service-rooms/employee-placement-projection.mjs');for(const v of [{...value,room_states:null},{...value,rights:{employeeId:'fixture-server'}},{...value,at:'2026-12-30T20:02:00+00:00'},{...value,room_states:{...value.room_states,key:'lunch'}},{...value,room_states:{...value.room_states,rooms:[...value.room_states.rooms,{room_id:'unscoped',state:'open',active:true}]}}]){const s=employeeRoomPlacement(v,tables,true);assert.equal(s.ready,false);assert.equal(s.displayTables,tables);assert.equal(s.permitsNew([1]),false);}});
test('inactive deployment keeps legacy server authorized choices',async()=>{const {employeeRoomPlacement}=await import('../service-rooms/employee-placement-projection.mjs');assert.equal(employeeRoomPlacement(value,tables,false).permitsNew([2]),true);});
test('the dedicated PIN station consumes its scoped room projection without the manager origin flag',async()=>{
 const {employeeRoomPlacement}=await import('../service-rooms/employee-placement-projection.mjs');
 const placement=employeeRoomPlacement(value,tables);
 assert.equal(placement.tableState(1),'open');
 assert.equal(placement.tableState(2),'reserve');
 assert.equal(placement.permitsNew([2]),false);
 for(const current of [{...value,fresh:false},{...value,room_states:null}]){
  const unknown=employeeRoomPlacement(current,tables);
  assert.equal(unknown.tableState(1),'unknown');
  assert.equal(unknown.permitsNew([1]),false);
  assert.equal(unknown.displayTables,tables);
 }
});

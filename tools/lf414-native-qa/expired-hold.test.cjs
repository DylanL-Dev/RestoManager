const test=require('node:test'),assert=require('node:assert/strict');
const {validateExpiredHolds}=require('./expired-hold.cjs');
const actor='10000000-0000-4000-8000-000000000001',table='10000000-0000-4000-8000-000000000002',inventory={actor,tableIds:[table]};
const row={id:'09f261fa-a1f4-4566-9e89-d4121c8c60e2',table_id:table,held_by:actor,created_at:'2026-12-06T07:09:20.958794Z',expires_at:'2026-12-06T07:12:20.981376Z'};
test('only the exact previously expired QA hold or no hold is accepted',()=>{assert(validateExpiredHolds([],inventory));assert(validateExpiredHolds([row],inventory));});
test('unknown, changed, active, reassigned, duplicate hold fails closed',()=>{for(const r of [{...row,id:table},{...row,held_by:table},{...row,table_id:actor},{...row,created_at:'2026-12-07T07:09:20.958794Z'},{...row,expires_at:'2026-12-29T23:59:00Z'},{...row,expires_at:'2026-12-06T07:12:21Z'}])assert(!validateExpiredHolds([r],inventory));assert(!validateExpiredHolds([row,row],inventory));});

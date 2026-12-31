'use strict';
// A single synthetic historical hold attested by scoped read-only DEV inventory.
// This module never clears or renews it, and rejects every new or active hold.
const id='09f261fa-a1f4-4566-9e89-d4121c8c60e2';
const created=Date.parse('2026-12-06T07:09:20.958794Z'),expires=Date.parse('2026-12-06T07:12:20.981376Z');
function validateExpiredHolds(rows,{actor,tableIds}){
 return Array.isArray(rows)&&rows.length<=1&&rows.every(r=>r?.id===id&&r.held_by===actor&&tableIds.includes(r.table_id)&&Date.parse(r.created_at)===created&&Date.parse(r.expires_at)===expires&&expires<Date.now());
}
module.exports={validateExpiredHolds};

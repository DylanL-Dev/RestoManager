'use strict';
// Static migration contract checks only. Real SQL behavior is verified separately in disposable PostgreSQL.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const dir=path.join(__dirname,'../supabase/proposals/rm-release-05-employee-isolation');
const file=type=>fs.readFileSync(path.join(dir,'employee-optional-ranks-v1.'+type+'.sql'),'utf8');
test('proposal has exact post405 preflight, inactive new policy and no table grants to untrusted roles',()=>{
 const s=file('PROPOSAL');
 assert.match(s,/ee2da4cbb144045b886a44019dd98f7a/);
 assert.match(s,/cd671ec70f4ef47f47f0fcc13c979f72/);
 for(const table of ['lf366_work_policy','lf366_work_permissions','lf366_work_audit','lf366_scope_original']){
  assert.match(s,new RegExp('alter table employee_isolation_private\\.'+table+' enable row level security','i'));
 }
 assert.doesNotMatch(s,/grant\s+(?:select|insert|update|delete|all)\b[\s\S]{0,80}\b(?:anon|authenticated|service_role)\b/i);
 assert.match(s,/when policy\.restaurant_id is not null then employee_isolation_private\.lf366_section_v1/);
 assert.match(s,/else \(select case when count\(\*\)=1/);
});
test('new scope projects actual rank or null, explicit action rights and strips unauthorized raw notes on server',()=>{
 const s=file('PROPOSAL');
 assert.match(s,/'workPolicy',1/);
 assert.match(s,/'rank',case when s\.section->>'lf366_scope'='mine'/);
 assert.match(s,/'release',s\.section is not null/);
 assert.match(s,/'reassign',s\.section is not null and s\.role='server'/);
 assert.match(s,/to_jsonb\(r\)-'service_notes'/);
 assert.match(s,/s\.policy_on and not s\.allergies_allowed/);
});
test('private setting calls check manager tenant, session and lock; rollback fails if settings not empty',()=>{
 const s=file('PROPOSAL'),r=file('ROLLBACK');
 assert.match(s,/auth\.sessions/);assert.match(s,/employee_isolation_private\.manager_venue\(p_actor\)/);
 assert.match(s,/pg_advisory_xact_lock\(hashtextextended\('restaurant-mutation-v1:'\|\|venue::text,0\)\)/);
 assert.match(s,/grant execute on function employee_isolation_private\.lf366_manage_work_v1[\s\S]*?to rm_employee_isolation_service;/);
 assert.match(r,/lf366_work_policy/);assert.match(r,/settings must be drained/);
 assert.match(r,/pg_get_functiondef\(p\.oid\) is distinct from f\.installed_definition/);
});

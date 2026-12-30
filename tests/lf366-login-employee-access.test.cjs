const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('login.html','utf8');
const script=fs.readFileSync('login-environment.js','utf8').replace(/^import[^\n]*\n/m,'');
test('employee access is hidden until DEV origin is verified and outside the credential form',()=>{
  assert.match(html,/<a\b[^>]*id="employeeAccess"[^>]*rel="noreferrer"[^>]*hidden[^>]*>/);
  assert.ok(html.indexOf('id="employeeAccess"')<html.indexOf('<form id="login"'));
  assert.doesNotMatch(html,/<a\b[^>]*id="employeeAccess"[^>]*href=/);
});
for (const [origin,name,allowed] of [
  ['https://dev.livefloor.fr','DEV',true],
  ['https://restomanager-v3-supabase-integration.onrender.com','DEV',true],
  ['https://unknown.onrender.com','DEV',false],
  ['http://dev.livefloor.fr','DEV',false],
  ['https://app.livefloor.fr','PROD',false],
  ['https://example.github.io','PROD',false],
  ['https://dev.livefloor.fr','PROD',false]
]){
  test('employee access origin gate: '+origin+' '+name,()=>{
    const link={hidden:true,href:''},label={dataset:{}};
    vm.runInNewContext(script,{supabaseEnvironment:{name},location:{origin},document:{getElementById:id=>id==='environmentLabel'?label:link}});
    assert.equal(link.hidden,!allowed);
    assert.equal(link.href,allowed?'https://livefloor-employee-dev.onrender.com/employee-station.html':'');
  });
}

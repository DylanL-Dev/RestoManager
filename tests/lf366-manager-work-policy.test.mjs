import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readWorkPolicy,buildWorkPolicyCommand,workPolicyPersisted} from '../ui/employee/rm-employee-work-policy.mjs';
const a='10000000-0000-4000-8000-000000000001',h='10000000-0000-4000-8000-000000000002';
const profiles=[{id:a,role:'server'},{id:h,role:'host'}];
const raw={ok:true,workPolicy:1,ranksEnabled:false,profiles:[{id:a,workWithoutRank:true,allergiesAllowed:false,reinforcement:null},{id:h,workWithoutRank:false,allergiesAllowed:true,reinforcement:null}]};
test('verified settings only; absent response, invented ids or malformed permissions fail closed',()=>{
 const policy=readWorkPolicy(raw,profiles);assert.ok(policy);assert.equal(policy.ranksEnabled,false);assert.equal(policy.profiles.get(a).workWithoutRank,true);assert.equal(policy.profiles.get(h).allergiesAllowed,true);
 assert.equal(readWorkPolicy({...raw,profiles:[raw.profiles[0]]},profiles),null);
 assert.equal(readWorkPolicy({...raw,profiles:[raw.profiles[0],raw.profiles[0]]},profiles),null);
 assert.equal(readWorkPolicy({...raw,workPolicy:2},profiles),null);
 assert.equal(readWorkPolicy({...raw,profiles:[{...raw.profiles[0],allergiesAllowed:'true'},raw.profiles[1]]},profiles),null);
 assert.equal(readWorkPolicy({ok:false},profiles),null);
});
test('new rights changes have exact verified IDs and explicit booleans; host never gains conditional rank work',()=>{
 const policy=readWorkPolicy(raw,profiles), context={policy,profiles,assignment:{address:'2026-12-26:dinner',ranks:[{id:'rank1'}]},current:true};
 assert.ok(policy);assert.deepEqual(buildWorkPolicyCommand('work-policy-set-ranks',{mode:'on'},context),{settings:{ranksEnabled:true}});
 assert.deepEqual(buildWorkPolicyCommand('work-policy-set-permissions',{id:a,work:'yes'},context),{id:a,settings:{workWithoutRank:true,allergiesAllowed:false}});
 assert.equal(buildWorkPolicyCommand('work-policy-set-permissions',{id:h,work:'yes'},context),null);
 assert.equal(buildWorkPolicyCommand('work-policy-set-reinforcement',{id:a,rank:'rank1',minutes:'30'},context),null,'renfort when ranks OFF');
 const ranked={...context,policy:{...policy,ranksEnabled:true}};
 assert.deepEqual(buildWorkPolicyCommand('work-policy-set-reinforcement',{id:a,rank:'rank1',minutes:'30'},ranked),{id:a,settings:{rankId:'rank1',service:'2026-12-26:dinner',minutes:30}});
 assert.equal(buildWorkPolicyCommand('work-policy-set-reinforcement',{id:a,rank:'fake',minutes:'30'},ranked),null);
 assert.equal(buildWorkPolicyCommand('work-policy-set-reinforcement',{id:a,rank:'rank1',minutes:'30'},{...ranked,current:false}),null);
});
test('success message only after exact new settings are read back',()=>{
 const policy=readWorkPolicy(raw,profiles);
 assert.equal(workPolicyPersisted('work-policy-set-ranks',{settings:{ranksEnabled:false}},policy),true);
 assert.equal(workPolicyPersisted('work-policy-set-ranks',{settings:{ranksEnabled:true}},policy),false);
 assert.equal(workPolicyPersisted('work-policy-set-permissions',{id:a,settings:{workWithoutRank:true,allergiesAllowed:false}},policy),true);
 assert.equal(workPolicyPersisted('work-policy-set-permissions',{id:a,settings:{workWithoutRank:true,allergiesAllowed:true}},policy),false);
 assert.equal(workPolicyPersisted('work-policy-clear-reinforcement',{id:a,settings:{}},policy),true);
 assert.equal(workPolicyPersisted('work-policy-set-reinforcement',{id:a,settings:{rankId:'rank1',service:'2026-12-26:dinner',minutes:30}},policy),false);
 assert.equal(workPolicyPersisted('work-policy-set-ranks',{settings:{ranksEnabled:false}},null),false);
});

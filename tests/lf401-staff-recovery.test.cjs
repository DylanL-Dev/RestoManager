'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('Staff callback only accepts the dedicated DEV route and erases query or fragment before networking',async()=>{
  const {recoveryClient}=await import('../ui/staff-recovery/client.mjs');
  const fragment='#recover='+'a'.repeat(43);
  const variants=[
    {origin:'https://dev.livefloor.fr',pathname:'/staff-recovery.html',search:'?code=example',hash:fragment},
    {origin:'https://dev.livefloor.fr',pathname:'/staff-recovery.html',search:'',hash:'#access_token=example'},
    {origin:'https://dev.livefloor.fr',pathname:'/creator.html',search:'',hash:fragment},
    {origin:'https://dev.livefloor.fr.attacker.example',pathname:'/staff-recovery.html',search:'',hash:fragment}
  ];
  for (const [index,location] of variants.entries()) {
    const history=[];
    const client=recoveryClient({location,history:{replaceState:(...args)=>history.push(args)},
      fetcher:()=>assert.fail('an invalid callback must not perform an exchange')});
    assert.equal(client.hasLink,false);
    assert.deepEqual(await client.open(),{state:'invalid'});
    assert.deepEqual(history,index<2?[[null,'','/staff-recovery.html']]:[]);
  }
});

test('apparent recovery data with a failed HTTP status cannot activate a form',async()=>{
  const {recoveryClient}=await import('../ui/staff-recovery/client.mjs');
  const {RECOVERY_ENDPOINT}=await import('../ui/staff-recovery/contract.mjs');
  const paths=[];
  const location={origin:'https://dev.livefloor.fr',pathname:'/staff-recovery.html',search:'',hash:'#recover='+'a'.repeat(43)};
  const client=recoveryClient({location,history:{replaceState:(_state,_title,path)=>{
    paths.push(path);
    Object.assign(location,{pathname:path,search:'',hash:''});
  }},
    fetcher:async (url,options)=>{
      assert.equal(url,RECOVERY_ENDPOINT);
      assert.deepEqual(paths,['/staff-recovery.html']);
      assert.equal(options.credentials,'omit');
      return Response.json({state:'ready',grant:'b'.repeat(43)},{status:503});
    }});
  assert.equal(client.hasLink,true);
  assert.deepEqual(await client.open(),{state:'uncertain'});
  assert.deepEqual(await client.finish('Un exemple valable','Un exemple valable'),{state:'invalid'});
  assert.deepEqual(await client.open(),{state:'invalid'});
});

test('password contract handles confirmation and GoTrue bcrypt byte limits',async()=>{
  const {validPassword}=await import('../ui/staff-recovery/contract.mjs');
  for(const [password,confirmation,valid] of [
    ['court','court',false],[' '.repeat(24),' '.repeat(24),false],
    ['long caractère','long autre mot',false],['douze symboles','douze symboles',true],
    ['é'.repeat(36),'é'.repeat(36),true],['é'.repeat(37),'é'.repeat(37),false]
  ]) assert.equal(validPassword(password,confirmation),valid);
});

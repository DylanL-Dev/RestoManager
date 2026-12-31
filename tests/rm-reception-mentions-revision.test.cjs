'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
test('cache actualisé pendant édition : révision affichée épinglée et collègue préservé',async()=>{
 const {createMentionsGateway}=await import('../ui/reception/mentions-gateway.mjs');
 const id='aa000000-0000-4000-8000-000000000001';
 let server={id,revision:1,mentions:{v:1,vip:true,regular:false,occasion:null}},writes=0;
 const a=createMentionsGateway({rpc:async(name,args)=>{
  if(name==='guest_mentions_read_v1')return {data:[structuredClone(server)]};
  writes++;if(args.p_revision!==server.revision)return {error:{code:'RM001'}};
  server={id,revision:server.revision+1,mentions:args.p_mentions};return {data:structuredClone(server)};
 }});
 await a.load([id]);const displayed=a.entry(id);
 server={id,revision:2,mentions:{...server.mentions,regular:true}};
 await a.load([id]);
 await assert.rejects(a.write(id,displayed.mentions,{...displayed.mentions,occasion:'birthday'},displayed.revision),{code:'RM001'});
 await assert.rejects(a.write(id,displayed.mentions,{occasion:'birthday'}),{code:'RM001'});
 assert.equal(writes,0);assert.equal(server.mentions.regular,true);
 const fresh=a.entry(id);await a.write(id,fresh.mentions,{...fresh.mentions,occasion:'wedding'},fresh.revision);
 assert.equal(server.mentions.regular,true);assert.equal(server.mentions.occasion,'wedding');
});
test('confirmation reste unique, intention non confirmée visible si port perdu ou reçu absent',async()=>{
 const {EMPTY_MENTIONS,hasMentions,mentionBadges}=await import('../ui/live-floor/lf-guest-mentions.mjs');
 const source=fs.readFileSync(path.join(__dirname,'../ui/reception-desk/reception-desk.mjs'),'utf8');
 const match=source.match(/  async function confirm\(\) \{[\s\S]*?\n  \}\n\n  \/\* ---------- Disponibilités/);
 assert.ok(match);
 const fn=match[0].replace(/\n\n  \/\* ---------- Disponibilités$/,'');
 for(const [available,receipt] of [[false,{id:'aa000000-0000-4000-8000-000000000001'}],[true,{}]]){
  const node={replaceChildren(){},querySelector(){return {focus(){}}}};
  const intent={...EMPTY_MENTIONS,vip:true,regular:true,occasion:'birthday'};let writes=0,confirms=0;
  const ctx={writable:()=>true,flow:{state:{phase:'retry'},confirm:async()=>{confirms++;return {phase:'confirmed',request:{name:'Fictif'},reservation:receipt}},reset(){}},draft:{request:{},mentions:intent},stopped:false,hasMentions,mentionBadges,mentionsReady:()=>available,mentions:{write:async()=>{writes++}},blank:()=>({mentions:EMPTY_MENTIONS}),painted:new Set(),R:()=>node,draw(){},reload:async()=>{}};
  vm.createContext(ctx);await vm.runInContext(fn+'\nconfirm()',ctx);
  assert.equal(confirms,1);assert.equal(writes,0);
  assert.match(ctx.done.note,/non confirmées/);assert.match(ctx.done.note,/VIP/);assert.match(ctx.done.note,/Habitué/i);assert.match(ctx.done.note,/Anniversaire/i);
 }
});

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
 for(const [available,receipt,type] of [[false,{id:'aa000000-0000-4000-8000-000000000001'},'hotel'],[true,{},'hotel'],[true,{id:'aa000000-0000-4000-8000-000000000001'},'exterieur']]){
  const node={replaceChildren(){},querySelector(){return {focus(){}}}};
  const intent={...EMPTY_MENTIONS,vip:true,regular:true,occasion:'birthday'};let writes=0,confirms=0;
  const ctx={writable:()=>true,flow:{state:{phase:'retry'},confirm:async()=>{confirms++;return {phase:'confirmed',request:{name:'Fictif'},reservation:receipt}},reset(){}},draft:{type,request:{type},mentions:intent},stopped:false,hasMentions,mentionBadges,mentionsReady:()=>available,mentions:{write:async()=>{writes++}},blank:()=>({mentions:EMPTY_MENTIONS}),painted:new Set(),R:()=>node,draw(){},reload:async()=>{}};
  vm.createContext(ctx);await vm.runInContext(fn+'\nconfirm()',ctx);
  assert.equal(confirms,1);assert.equal(writes,0);
  if(type === 'exterieur'){assert.equal(ctx.done.note,'','pas de mention Hôtel transférée au client extérieur');continue;}
  assert.match(ctx.done.note,/non confirmées/);assert.doesNotMatch(ctx.done.note,/VIP|Habitué|Anniversaire/i);
 }
});

test('révision zéro projetée, omission inconnue/extérieur ne donne jamais droit à écrire',async()=>{
 const {createMentionsGateway}=await import('../ui/reception/mentions-gateway.mjs');
 const {receptionService,DAY,uuid}=require('./browser/fixtures/rm-reception-desk-service.cjs');
 const V=receptionService(),id=V.next.id,unknown=uuid(999999),outside=uuid(999998),past=uuid(999997);
 V.rows.push({id:outside,type:'exterieur',hotelRoom:null,date:DAY,time:'19:30',details:'[RESTOMANAGER:EXTERIEUR]'}, {id:past,type:'hotel',hotelRoom:'303',date:'2032-11-06',time:'12:00',details:'[RESTOMANAGER:HOTEL]'});
 assert.deepEqual(await V.rpc('guest_mentions_read_v1',{p_ids:[id,id,unknown,outside,past]}),{data:[{id,revision:0,mentions:null}],error:null});
 const a=createMentionsGateway({rpc:V.rpc});await a.load([id,unknown,outside,past]);const before=a.entry(id);assert.equal(before.known,true);assert.equal(before.revision,0);
 const wanted={...before.mentions,vip:true};for(const missing of [unknown,outside,past]){const e=a.entry(missing);assert.equal(e.known,false);await assert.rejects(a.write(missing,e.mentions,wanted,e.known?e.revision:null),{code:'RM001'});}assert.deepEqual(V.writes(),[]);
 // Omission même pour ID précédemment connu : une relecture ne peut pas fabriquer rev0.
 const original=V.rows.splice(V.rows.indexOf(V.next),1)[0];await a.load([id]);assert.equal(a.entry(id).known,false);await assert.rejects(a.write(id,before.mentions,wanted,null),{code:'RM001'});assert.deepEqual(V.writes(),[]);V.rows.push(original);
 await a.load([id]);const receipt=await a.write(id,before.mentions,wanted,a.entry(id).revision);assert.equal(receipt.revision,1);assert.deepEqual(V.writes(),['guest_mentions_write_v1']);
 const direct=await V.rpc('guest_mentions_write_v1',{p_id:id,p_revision:0,p_mentions:null});assert.equal(direct.error.code,'RM001');
 await a.load([id]);const now=a.entry(id);const clear=await a.write(id,now.mentions,{vip:false,regular:false,occasion:null},now.revision);assert.equal(clear.revision,2);await a.load([id]);assert.equal(a.entry(id).known,true);assert.equal(a.entry(id).revision,2);
});

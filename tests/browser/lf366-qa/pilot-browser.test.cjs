'use strict';

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const G=require('./guard.cjs');
const {createTransport}=require('./hosted-transport.cjs');
const uid=n=>`6a760000-0000-4000-8000-${String(n).padStart(12,'0')}`;

// Browser component integration, with each network response supplied in memory.
// The product UI, selectors and the pilot's transport are the real files.
test('Playwright monte la Gestion, soumet un changement unique et ouvre un poste par PIN sans rang',async()=>{
  const origin=[...G.MANAGERS][0],scope=G.scopeFor({repository:'DylanL-Dev/RestoManager',environment:'rm-qa-render-dev',
    runnerRef:G.PROTECTED_REF,runnerSha:'a'.repeat(40),approvedRunnerSha:'a'.repeat(40),run:'123',attempt:'1',
    tenant:G.TENANT,backend:G.BACKEND,productTree:G.PRODUCT_TREE,base:G.DEV,candidate:G.CANDIDATE,address:'2026-12-26:dinner',
    ranks:['rang-a','rang-b'],pins:['0123','4567','8901'],reservations:{RA:uid(1),RB:uid(2),RC:uid(3)},tables:{TA:uid(4),TA2:uid(5),TB:uid(6),TC:uid(7)}});
  const code='c'.repeat(64),credential='e'.repeat(64),token='f'.repeat(64),actorId=uid(8),profileId=uid(9),postId=uid(10);
  const nameA=`${scope.prefix}-A`,nameP1=`${scope.prefix}-P1`,service={day:'2026-12-26',key:'dinner',open:true};
  const profile={id:profileId,name:nameA,displayName:nameA,role:'server',rank:null};
  const post=scope.posts.get(nameP1);
  post.code=code;
  let enabled=false,rankCalls=0,blocked=0;
  const root=path.resolve(__dirname,'../../..');
  const source={apikey:'fixture-key',staticFile(file){
    assert(/^\/[a-z0-9./-]+$/i.test(file)&&!file.includes('..'));
    const contentType={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html'}[path.extname(file)];
    assert(contentType,file);
    return {status:200,contentType,body:readFileSync(path.join(root,file))};
  }};
  const reply=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  const fetcher=async(url,options)=>{
    assert.equal(new URL(url).origin,G.BACKEND);
    if(url.endsWith('/auth/v1/token?grant_type=password'))return reply({access_token:'mock-bearer',user:{id:actorId}});
    if(url.includes('/rest/v1/staff_profiles?'))return reply([{user_id:actorId,restaurant_id:G.TENANT,active:true,role:'fb_admin'}]);
    assert.equal(url,G.BACKEND+G.EDGE);
    const body=JSON.parse(options.body);
    switch(body.operation) {
      case 'list':return reply({ok:true,service,canEnroll:true,autonomousEnrollment:true,station:`${G.STATION}/employee-station.html`,
        ranks:[{id:'rang-a',name:'A'},{id:'rang-b',name:'B'}],profiles:[profile],posts:[{name:nameP1,id:postId,postOrigin:'native',state:'pending'}]});
      case 'work-policy-read':return reply({ok:true,workPolicy:1,ranksEnabled:enabled,
        profiles:[{id:profileId,workWithoutRank:false,allergiesAllowed:false,reinforcement:null}]});
      case 'work-policy-set-ranks':rankCalls++;assert.deepEqual(body.settings,{ranksEnabled:true});enabled=true;return reply({ok:true});
      case 'pair':assert.equal(body.code,code);return reply({ok:true,credential});
      case 'profiles':return reply({ok:true,profiles:[profile]});
      case 'open':assert.deepEqual(body,{operation:'open',post:credential,employee:profileId,pin:'0123'});
        return reply({ok:true,session:{token,expiresAt:'2026-12-26T20:00:00Z'}});
      case 'snapshot':return reply({ok:true,at:'2026-12-26T19:00:00Z',escort_hold:1,service,
        rights:{employeeId:profileId,role:'server',roleLabel:'Serveur',displayName:nameA,workPolicy:1,rank:null,scopes:[],defaultScope:null,
          can:{accompany:false,install:false,release:false,reassign:false,allergies:false}},tables:[],reservations:[],notifications:[],counts:{waiting:0}});
      default:assert.fail(body.operation);
    }
  };
  const api=createTransport({source,scope,input:{},fetcher,onBlocked:()=>blocked++,onObserve:()=>{}});
  const browser=await chromium.launch({executablePath:process.env.QA366_CHROMIUM||undefined,args:['--disable-background-networking']});
  try {
    const actor=await api.signIn('fb_admin','fixture-password',origin);
    const ui=await api.guardedContext(browser,{actor,origin});
    const form=ui.page.locator('form[data-employee-operation="work-policy-set-ranks"]');
    actor.next={operation:'work-policy-set-ranks',settings:{ranksEnabled:true}};
    await form.locator('select[name=mode]').selectOption('on');
    await form.locator('button[type=submit]').click();
    await ui.page.getByText('Autorisations enregistrées.',{exact:true}).waitFor();
    assert.equal(rankCalls,1);
    assert.equal(actor.next,null);
    const station=await api.guardedContext(browser,{origin:G.STATION,post,width:390,height:844});
    await station.page.bringToFront();
    station.principal.next={operation:'pair',code};
    await station.page.getByText('J’ai un code d’association',{exact:true}).click();
    await station.page.locator('#employeePair input[name=credential]').fill(code);
    await station.page.locator('#employeePair button[type=submit]').click();
    await station.page.locator(`[data-profile-id="${profileId}"]`).click();
    station.principal.next={operation:'open',post:credential,employee:profileId,pin:'0123'};
    for(const digit of '0123')await station.page.locator(`[data-rmemp-action="pin-digit"][data-digit="${digit}"]`).click();
    await station.page.getByText('Votre périmètre de service reste à définir.',{exact:true}).waitFor();
    assert.equal(api.observed(post).rights.employeeId,profileId);
    assert.equal(blocked,0);
  } finally {await browser.close();}
});

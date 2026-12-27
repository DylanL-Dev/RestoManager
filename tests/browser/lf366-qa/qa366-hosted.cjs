#!/usr/bin/env node
'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {randomInt}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const G=require('./guard.cjs');
const {candidate,createTransport}=require('./hosted-transport.cjs');
const {protectedInputs,stepPayload,frame,deadline,safeEvent,stamp,check}=require('./pilot-contract.cjs');
const mode=action=>`[data-rmemp-action="${action}"]`;
const form=operation=>`form[data-employee-operation="${operation}"]`;
const abortAt=error=>error?.message==='prévol du lanceur'?'prévol du lanceur':null;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function poll(fn,label,ms=12000) {
  const end=Date.now()+ms;
  do {
    const value=await fn();
    if(value)return value;
    await sleep(250);
  } while(Date.now()<end);
  throw Error(label);
}

async function focus(page) {
  await page.bringToFront();
  await page.waitForFunction(()=>document.visibilityState==='visible');
}

async function pin(page,code) {
  for(const digit of code)await page.locator(`${mode('pin-digit')}[data-digit="${digit}"]`).click();
}

function withStep(principal,payload,action) {
  check(principal.next==null,'étape précédente terminée');
  principal.next=payload;
  return Promise.resolve().then(action).then(async value=>{
    await poll(()=>principal.next===null,'requête exacte non observée');
    return value;
  }).finally(()=>{principal.next=null;});
}

async function releaseInRush({page,principal},payload,readBack) {
  // The one-shot guard clears next before Edge finishes the reservation write.
  const [response]=await Promise.all([
    page.waitForResponse(result=>{
      const request=result.request();
      return result.url()===G.BACKEND+G.EDGE && request.method()==='POST' &&
        isDeepStrictEqual(request.postDataJSON(),payload);
    }),
    withStep(principal,payload,async()=>{
      await page.locator(`${mode('offer-release')}[data-id="${payload.reservation}"]`).click();
      await page.locator(`${mode('release')}[data-id="${payload.reservation}"]`).click();
    })
  ]);
  check(response.ok() && (await response.json())?.ok===true,'libération Edge non confirmée');
  await readBack();
}

function pins() {
  const values=new Set();
  while(values.size<3)values.add(String(randomInt(10000)).padStart(4,'0'));
  return [...values];
}

async function run(env) {
  let stage='runner-preflight',blocked=0,handle,browser,transport,scope,ctx,mainActor;
  let completed=false,clean=false,started=false;
  const views=new Map(),actionLog=[];
  const byRef=key=>ctx.reservations[key];
  const profile=key=>ctx.profiles[key];
  const post=key=>ctx.posts[key];
  const log=(verdict,data)=>fs.writeSync(handle,JSON.stringify({utc:new Date().toISOString(),...safeEvent(stage,verdict,data)})+'\n');
  const advance=name=>{stage=name;check(blocked===0,'trafic inattendu');log('start');};
  const list=async actor=>(await transport.edge(actor,{operation:'list',address:scope.address})).value;
  const policy=async actor=>{
    const result=await transport.edge(actor,{operation:'work-policy-read',settings:{}});
    check(result.ok&&result.value?.workPolicy===1&&Array.isArray(result.value.profiles)&&
      result.value.profiles.length===scope.profileIds.size&&new Set(result.value.profiles.map(row=>row.id)).size===scope.profileIds.size&&
      result.value.profiles.every(row=>scope.profileIds.has(row.id)),'politique armée du laboratoire');
    return result.value;
  };
  const token=p=>[...p.tokens][0];
  const observations=async (p,rights)=>poll(()=>{
    const value=transport.observed(p);
    return value?.rights?.employeeId && rights(value)?value:null;
  },'projection attendue');
  function assertScope(value,key,level,expectedTables,expectedReservations,allergies=false,rankId=null) {
    const rights=value.rights;
    const same=(actual,expected)=>actual.length===expected.length&&expected.every(key=>actual.includes(key));
    check(rights.employeeId===profile(key).id&&rights.role===profile(key).role&&rights.defaultScope===level&&
      rights.rank?.id===(rankId??undefined)&&same(rights.scopes,level?[level]:[])&&
      rights.can.allergies===allergies&&rights.can.accompany===Boolean(level)&&rights.can.install===Boolean(level)&&
      rights.can.release===Boolean(level)&&rights.can.reassign===Boolean(level&&key!=='H')&&
      same(value.tables.map(row=>row.id),expectedTables.map(key=>ctx.tables[key]))&&
      same(value.reservations.map(row=>row.id),expectedReservations.map(byRef)), 'périmètre de travail exact');
    for(const row of value.reservations)log('fixture',{ref:Object.keys(ctx.reservations).find(key=>byRef(key)===row.id),version:row.version,stamp:value.at});
  }
  const rowOf=(value,ref)=>value?.reservations.find(row=>row.id===byRef(ref));
  const actionButton=(page,ref,action)=>page.locator(`${mode(action)}[data-arrival-id="${byRef(ref)}"]`);
  const install=(page,table)=>page.locator(`${mode('install')}[data-table-id="${ctx.tables[table]}"]`);
  const nameOf=ref=>`${scope.prefix}-${ref}`;
  const launch=async(options,key)=>{
    const ui=await transport.guardedContext(browser,options);
    views.set(key,ui);
    return ui;
  };
  function bindPost(key) {
    const record=post(key),current=token(record);
    return {...ctx,posts:{...ctx.posts,[key]:{...record,token:current,versions:record.snapshots.get(current)?.versions}}};
  }
  async function managerMutation(ui,step,key,action) {
    return withStep(ui.principal,stepPayload(step,ctx,key),action);
  }
  async function managerForm(ui,step,key,operation,fill) {
    await focus(ui.page);
    if(key) {
      const details=ui.page.locator(`.rmtm-profile-settings[data-settings="${profile(key).id}"]`);
      if(await details.evaluate(el=>!el.open))await details.locator('summary').click();
    }
    const selector=key?`${form(operation)}[data-id="${profile(key).id}"]`:form(operation);
    const box=ui.page.locator(selector);
    await fill(box);
    await managerMutation(ui,step,key,()=>box.locator('button[type=submit]').click());
    await ui.page.locator('.rmtm-msg').filter({hasText:step==='rank-a'?'Enregistré.':'Autorisations enregistrées.'}).waitFor();
  }
  async function createProfile(ui,key) {
    const add=ui.page.locator('.rmtm-add');
    if(await add.evaluate(el=>!el.open))await add.locator('summary').click();
    const box=add.locator(form('create-profile'));
    await box.locator('input[name=name]').fill(nameOf(key));
    await box.locator('select[name=role]').selectOption(profile(key).role);
    await managerMutation(ui,'create',key,async()=>{
      await box.locator('button[type=submit]').click();
      await pin(ui.page,profile(key).pin);
    });
    await ui.page.locator('[data-profile]').filter({hasText:nameOf(key)}).waitFor();
    await list(ui.principal);
    check(G.UUID.test(profile(key).id),'id profil observé');
    log('profile',{ref:key,entity:profile(key).id});
  }
  async function pair(ui,key,width,height) {
    await focus(ui.page);
    const box=ui.page.locator('#rmtmEnroll');
    await box.locator('input[name=name]').fill(nameOf(key));
    await managerMutation(ui,'enroll',key,()=>box.getByRole('button',{name:'Générer un code d’association'}).click());
    await ui.page.locator('.rmtm-pair input').waitFor();
    check(await ui.page.locator('.rmtm-pair input').inputValue()===post(key).code,'code reçu par le poste exact');
    await list(ui.principal);
    check(scope.postIds.has(post(key).id),'id poste observé');
    log('post',{ref:key,entity:post(key).id});
    const station=await launch({origin:G.STATION,post:post(key),width,height},key);
    await focus(station.page);
    await station.page.getByText('J’ai un code d’association',{exact:true}).click();
    await station.page.locator('#employeePair input[name=credential]').fill(post(key).code);
    await withStep(station.principal,stepPayload('pair',ctx,key),()=>station.page.locator('#employeePair button[type=submit]').click());
    await poll(()=>G.HEX.test(post(key).credential),'association native exacte');
    return station;
  }
  async function enter(station,key,person,{locked=false}={}) {
    await focus(station.page);
    if(!locked)await station.page.locator(`${mode('pick-profile')}[data-profile-id="${profile(person).id}"]`).click();
    await withStep(station.principal,stepPayload('open',bindPost(key),key,person),()=>pin(station.page,profile(person).pin));
    const value=await observations(post(key),item=>item.rights.employeeId===profile(person).id);
    frame(ctx,value.service,value.at);
    return value;
  }
  async function close(station,key,switching=false) {
    await focus(station.page);
    await withStep(station.principal,stepPayload('close',bindPost(key),key),()=>station.page.locator(mode(switching?'switch-user':'lock')).first().click());
    await poll(()=>post(key).tokens.size===0,'fermeture arrêtée');
    await transport.verifyClosed(station.principal);
    if(!switching)await station.page.locator('#employeePin').waitFor();
  }
  function doAction(station,key,ref,step,action) {
    const payload=stepPayload(step,bindPost(key),key,ref);
    return withStep(station.principal,payload,action??(()=>transport.edge(station.principal,payload,null,G.STATION)));
  }
  function checkedStatus(rows,ref,status) {
    const row=rows.find(item=>item.id===byRef(ref));
    check(row?.status===status,'statut exact du dossier');
    log('fixture',{ref,version:row.edit_version});
    return row;
  }

  try {
    check(env.RM366_QA_LIVE==='1'&&env.RM366_QA_INPUT&&env.RM366_QA_PRODUCT&&env.RM366_QA_JOURNAL,'prévol du lanceur');
    const inputs=protectedInputs(env,JSON.parse(fs.readFileSync(env.RM366_QA_INPUT,'utf8')));
    const source=candidate(env.RM366_QA_PRODUCT,inputs);
    scope=G.scopeFor({...inputs,productTree:G.PRODUCT_TREE,base:G.DEV,candidate:G.CANDIDATE,pins:pins()});
    ctx={...inputs,prefix:scope.prefix,profiles:Object.fromEntries(['A','B','H'].map(key=>[key,scope.profiles.get(`${scope.prefix}-${key}`)])),
      posts:Object.fromEntries(['P1','P2'].map(key=>[key,scope.posts.get(`${scope.prefix}-${key}`)]))};
    handle=fs.openSync(env.RM366_QA_JOURNAL,'wx',0o600);
    fs.writeSync(handle,JSON.stringify({kind:'run',utc:new Date().toISOString(),run:scope.run,attempt:scope.attempt,tenant:G.TENANT,
      address:ctx.address,ranks:ctx.ranks,window:{start:ctx.start,end:ctx.end},reservations:ctx.reservations,tables:ctx.tables,
      productSha:ctx.productSha,runnerSha:ctx.runnerSha,edgeVersion:ctx.edgeVersion,managerDeploys:ctx.managerDeploys,
      stationDeploy:ctx.stationDeploy,armedAt:ctx.armedAt,armReceipt:ctx.armReceipt,lf405Before:ctx.lf405Before})+'\n');
    check(stamp(ctx.armedAt)<=Date.now()&&Date.now()-stamp(ctx.armedAt)<30*60_000&&stamp(ctx.end)-Date.now()>6*60_000,'service armé avec fenêtre suffisante');
    advance('public-asset-parity');
    await source.verifyPublicAssets();
    log('observed');
    const origins=[...G.MANAGERS];
    transport=createTransport({source,input:ctx,scope,onBlocked:()=>{blocked++;},onObserve:(body,value,principal)=>{
      if(body.operation==='action')actionLog.push({action:body.action,reservation:body.reservation,ok:value?.ok===true});
      if(body.operation==='snapshot'&&principal.post)frame(ctx,value.service,value.at);
    }});
    advance('auth-and-frame');
    mainActor=await transport.signIn('fb_admin',env.RM_QA_RESTAURANT_PASSWORD,origins[0]);
    const actorB=await transport.signIn('fb_admin',env.RM_QA_RESTAURANT_PASSWORD,origins[1]);
    const reception=await transport.signIn('reception',env.RM_QA_RECEPTION_PASSWORD,origins[0]);
    check(mainActor.authorization!==actorB.authorization&&reception.uid!==mainActor.uid,'bearers distincts');
    for(const a of [mainActor,actorB]) {
      const current=(await transport.edge(a,{operation:'list'})).value;
      check(current.profiles.length===0&&current.posts.length===0&&current.canEnroll===true,'service courant réel et propre');
    }
    const arm=await policy(mainActor);
    check(arm.ranksEnabled===false&&arm.profiles.length===0,'armement synthétique OFF seul');
    const initial=await transport.rows(mainActor);
    for(const ref of ['RA','RB','RC'])checkedStatus(initial,ref,'confirmed');
    const projection=await transport.claims(mainActor);
    check(projection.claims.length===0,'aucune prise initiale');
    log('projection',{revision:projection.revision});
    const negativeBody={operation:'work-policy-read',settings:{}};
    const denied=await withStep(reception,negativeBody,()=>transport.edge(reception,negativeBody));
    check([401,403].includes(denied.status)&&denied.value?.ok!==true,'lecture Réception refusée');
    log('server-denied',{detail:'reception-policy'});
    const {chromium}=require(require.resolve('playwright',{paths:[source.cwd]}));
    browser=await chromium.launch();

    advance('manager-profiles');started=true;
    const manager=await launch({origin:origins[0],actor:mainActor},'M1');
    for(const key of ['A','B','H'])await createProfile(manager,key);
    const station1=await pair(manager,'P1',390,844);
    const second=await launch({origin:origins[1],actor:actorB,width:834,height:1194},'M2');
    const station2=await pair(second,'P2',834,1194);
    check(post('P1').credential!==post('P2').credential,'deux justificatifs distincts');
    advance('off-pin');
    assertScope(await enter(station1,'P1','A'),'A',null,[],[]);
    assertScope(await enter(station2,'P2','B'),'B',null,[],[]);
    check(token(post('P1'))!==token(post('P2')),'deux sessions personnelles');
    await close(station2,'P2',true);
    assertScope(await enter(station2,'P2','H'),'H','all',['TA','TA2','TB','TC'],['RA','RB','RC']);
    await close(station2,'P2',true);
    assertScope(await enter(station2,'P2','B'),'B',null,[],[]);
    log('observed');

    advance('off-permission-and-health');
    const permission=async (step,allergies)=>managerForm(manager,step,'A','work-policy-set-permissions',async box=>{
      await box.locator('input[name=work]').setChecked(true);
      await box.locator('input[name=allergies]').setChecked(allergies);
    });
    const all=async allergies=>{
      await focus(station1.page);
      const value=await observations(post('P1'),x=>x.rights.defaultScope==='all'&&x.rights.can.allergies===allergies);
      assertScope(value,'A','all',['TA','TA2','TB','TC'],['RA','RB','RC'],allergies);
      return value;
    };
    await permission('allow-all',false);
    await all(false);
    const health=`${nameOf('RA')}-SANTE`,note=`${nameOf('RA')}-NOTE`;
    const healthVisible=()=>station1.page.getByText(health,{exact:false});
    await permission('allergies-on',true);
    const sensitive=rowOf(await all(true),'RA').service_notes;
    check(sensitive.includes(health)&&sensitive.includes(note),'deux sentinelles fictives explicites');
    await healthVisible().first().waitFor();
    await permission('allergies-off',false);
    await all(false);
    await healthVisible().first().waitFor({state:'hidden'});
    await station1.page.getByText(note,{exact:false}).first().waitFor({state:'hidden'});
    check(await station1.page.locator('#manageEmployees').count()===0,'aucune commande de gestion au poste');
    log('observed');

    advance('ranks-on');
    await managerForm(manager,'ranks-on',null,'work-policy-set-ranks',box=>box.locator('select[name=mode]').selectOption('on'));
    const assign=key=>managerForm(manager,'rank-a',key,'assign-rank',box=>box.locator('select[name=rank]').selectOption(ctx.ranks[0]));
    await assign('B');
    await focus(station2.page);
    assertScope(await observations(post('P2'),x=>x.rights.rank?.id===ctx.ranks[0]),'B','mine',['TA','TA2'],['RA'],false,ctx.ranks[0]);
    await focus(station1.page);
    assertScope(await observations(post('P1'),x=>x.rights.defaultScope===null),'A',null,[],[]);
    check(!G.stationAllowed({operation:'action',post:post('P1').credential,session:token(post('P1')),action:'accompany',
      reservation:byRef('RA'),version:initial.find(row=>row.id===byRef('RA')).edit_version},scope,post('P1')),'ancienne portée bloquée localement');
    log('local-denied',{detail:'mode-change'});

    advance('reinforcement');
    const reinforce=async()=>{
      await focus(station1.page);
      const before=(await observations(post('P1'),()=>true)).at;
      await managerForm(manager,'reinforce-b','A','work-policy-set-reinforcement',async box=>{
        await box.locator('select[name=rank]').selectOption(ctx.ranks[1]);
        await box.locator('select[name=minutes]').selectOption('15');
      });
      const rights=(await policy(mainActor)).profiles.find(item=>item.id===profile('A').id);
      await focus(station1.page);
      const after=await observations(post('P1'),x=>x.rights.rank?.id===ctx.ranks[1]);
      check(rights?.reinforcement?.rankId===ctx.ranks[1]&&`${rights.reinforcement.day}:${rights.reinforcement.key}`===ctx.address&&
        deadline(ctx,rights.reinforcement.until,after.at,before),'échéance vérifiée sur l’horloge serveur');
      assertScope(after,'A','mine',['TB'],['RB'],false,ctx.ranks[1]);
      log('deadline-observed',{stamp:rights.reinforcement.until});
      return after;
    };
    await reinforce();
    await assign('A');
    await focus(station1.page);
    assertScope(await observations(post('P1'),x=>x.rights.rank?.id===ctx.ranks[0]),'A','mine',['TA','TA2'],['RA'],false,ctx.ranks[0]);
    check((await policy(mainActor)).profiles.find(item=>item.id===profile('A').id)?.reinforcement===null,'réaffectation annule le renfort');
    log('expiry-proved-isolated');

    advance('acquire');
    await focus(station1.page);
    await doAction(station1,'P1','RA','accompany',()=>actionButton(station1.page,'RA','accompany').click());
    await install(station1.page,'TA').waitFor();
    const held=await observations(post('P1'),x=>rowOf(x,'RA')?.own_claim===true);
    const owned=rowOf(held,'RA');
    check(owned.status==='confirmed'&&frame(ctx,held.service,held.at).remaining>3*60_000,'prise sans installation et fenêtre de reprise');
    await focus(station2.page);
    await observations(post('P2'),x=>rowOf(x,'RA')?.claimed===true&&rowOf(x,'RA').own_claim===false);
    check(await actionButton(station2.page,'RA','resume-accompany').count()===0,'autre poste ne reprend pas');
    const rival=await doAction(station2,'P2','RA','accompany');
    check(rival.status===409&&rival.value?.ok!==true,'prise concurrente refusée');
    const managerClaim=await transport.claims(mainActor);
    await transport.legacyNegative(mainActor,checkedStatus(await transport.rows(mainActor),'RA','confirmed'),managerClaim,ctx.tables.TA,owned.table_ids);
    log('server-denied',{detail:'claim-conflict',revision:managerClaim.revision});

    advance('resume-floor-and-stale-scope');
    await focus(station1.page);
    const count=actionLog.length;
    await station1.page.reload();
    await actionButton(station1.page,'RA','resume-accompany').click();
    await install(station1.page,'TA').waitFor();
    await station1.page.reload();
    await station1.page.getByRole('button',{name:'Ouvrir le plan Live Floor',exact:true}).click();
    const floor=station1.page.locator('#rmLiveFloor');
    await floor.locator(`[data-id="t-${ctx.tables.TA}"]`).first().click();
    await floor.getByRole('button',{name:'Placer la réservation',exact:true}).click();
    await install(station1.page,'TA').waitFor();
    check(actionLog.length===count,'reprise sans nouvelle prise');
    const stale=stepPayload('install',bindPost('P1'),'P1','RA');
    const afterScopeChange=await reinforce();
    check(stamp(afterScopeChange.at)-stamp(held.at)<2*60_000,'réévaluation avant expiration naturelle de la prise');
    await install(station1.page,'TA').waitFor({state:'hidden'});
    check(!G.stationAllowed(stale,scope,post('P1')),'installation ancienne portée bloquée');
    log('local-denied',{detail:'stale-install'});

    advance('rush-takeover-install');
    await focus(station2.page);
    await observations(post('P2'),x=>rowOf(x,'RA')?.claimed===false);
    const b=station2.page;
    await b.getByRole('button',{name:'Coup de feu',exact:true}).click();
    let rush=b.locator('#rmExpress');
    await rush.getByRole('button',{name:new RegExp(nameOf('RA'))}).first().click();
    await doAction(station2,'P2','RA','accompany',()=>rush.getByRole('button',{name:'Je l’accompagne',exact:true}).click());
    await install(b,'TA').waitFor();
    await b.reload();
    await b.getByRole('button',{name:'Ouvrir Coup de feu',exact:true}).click();
    rush=b.locator('#rmExpress');
    await rush.getByRole('button',{name:new RegExp(nameOf('RA'))}).first().click();
    await rush.getByRole('button',{name:'Reprendre l’accompagnement',exact:true}).click();
    await doAction(station2,'P2','RA','install',()=>install(b,'TA').click());
    await b.getByText('Installé déclaré',{exact:true}).first().waitFor();
    checkedStatus(await transport.rows(mainActor),'RA','seated');
    check(actionLog.filter(entry=>entry.action==='install'&&entry.ok).length===1,'une installation unique');
    check((await transport.claims(actorB)).claims.every(row=>row.reservation_id!==byRef('RA')),'prise consommée');
    advance('rush-release-edge');
    await releaseInRush(station2,stepPayload('release',bindPost('P2'),'P2','RA'),
      async()=>{
        advance('rush-release-readback');
        checkedStatus(await transport.rows(mainActor),'RA','released');
      });
    advance('rush-clear-reinforcement');
    await managerForm(manager,'clear-reinforcement','A','work-policy-clear-reinforcement',async()=>{});
    advance('rush-close-sessions');
    await close(station1,'P1');
    await close(station2,'P2');
    completed=true;
  } catch(error) {
    console.error(`FAIL QA366 ${abortAt(error)??stage}`);
    if(handle!==undefined)log('failed');
  } finally {
    stage='cleanup';
    for (const ui of views.values())await ui.context.close().catch(()=>{blocked++;});
    if(started&&mainActor) {
      try {
        await list(mainActor);
        for(const id of [...scope.profileIds]) {
          const body={operation:'revoke-profile',id};
          await withStep(mainActor,body,()=>transport.edge(mainActor,body));
          log('profile-revoked',{entity:id});
        }
        for(const id of [...scope.postIds]) {
          const body={operation:'revoke-post',id};
          await withStep(mainActor,body,()=>transport.edge(mainActor,body));
          log('post-revoked',{entity:id});
        }
        const remaining=await list(mainActor);
        clean=remaining.profiles.length===0&&remaining.posts.length===0&&(await transport.claims(mainActor)).claims.length===0;
      }catch{clean=false;}
    }
    if(transport && !await transport.signOut())clean=false;
    await browser?.close().catch(()=>{clean=false;});
    if(handle!==undefined) {log(clean?'edge-clean':'operator-postflight-required');fs.closeSync(handle);}
    console.log(`QA366 ${completed&&clean&&blocked===0?'PASS pilotage Edge et UI':'STOP postflight propriétaire requis'} ; requêtes bloquées ${blocked}`);
    return completed&&clean&&blocked===0;
  }
}

module.exports={releaseInRush};

if(require.main===module) {
  if(process.argv.length===3&&process.argv[2]==='--self-test') {
    check(!G.requestAllowed({url:'https://invalid.example',method:'POST'},{prefix:'qa'},{scope:'qa'}),'origine refusée');
    console.log('QA366 garde chargé, réseau désactivé');
  } else if(process.argv.length===2) {
    run(process.env).then(ok=>{if(!ok)process.exitCode=1;});
  } else process.exitCode=1;
}

'use strict';
// RM-019.1. Creator shell and assistance run on a loopback-only fictional service.
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const output=process.env.BROWSER_ARTIFACTS;
const mime={'.html':'text/html;charset=utf-8','.js':'text/javascript;charset=utf-8','.css':'text/css;charset=utf-8','.svg':'image/svg+xml'};
const requests=[],authImports=[];
const server=http.createServer((req,res)=>{
 requests.push(req.method+' '+req.url);
 const url=new URL(req.url,'http://127.0.0.1');
 const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
 if(!file.startsWith(root+path.sep)){res.writeHead(403);return res.end();}
 fs.readFile(file,(error,bytes)=>{
  if(error){res.writeHead(404);return res.end();}
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(bytes);
 });
});

async function install(page){
 await page.evaluate(async()=>{
  document.getElementById('loginPanel').hidden=true;
  document.getElementById('ownerPanel').hidden=false;
  const state=window.__rm019={
   failUpdate:false,failRead:false,failDirectory:false,delay:0,updates:[],reads:[],events:0,
   reports:[
    {id:'ticket-independent',restaurant_id:'independent',submitted_role:'fb_admin',kind:'question',severity:'normal',title:'Changer une table',description:'Peut-on consulter les tables libres ?',reply_contact:null,screen:'reservations',status:'reviewing',created_at:'2026-12-20T17:30:00Z'},
    {id:'ticket-hotel',restaurant_id:'hotel',submitted_role:'reception',kind:'bug',severity:'urgent',title:'Panne de caisse',description:'Le service est bloqué depuis midi.\nL’équipe réception reste disponible.',reply_contact:'Service réception',screen:'administration',status:'new',created_at:'2026-12-20T10:00:00Z'},
    {id:'ticket-html',restaurant_id:'independent',submitted_role:'fb_admin',kind:'bug',severity:'normal',title:'Information interface',description:'<img src=x onerror=alert(1)> texte non fiable.',reply_contact:null,screen:'custom-screen',status:'new',created_at:'2026-12-19T12:00:00Z'},
    {id:'ticket-unknown',restaurant_id:'unmapped',submitted_role:null,kind:'suggestion',severity:'normal',title:'Signalement sans annuaire',description:'Un établissement fictif absent de la liste.',reply_contact:null,screen:null,status:'new',created_at:'2026-12-18T12:00:00Z'},
    {id:'ticket-resolved',restaurant_id:'hotel',submitted_role:'reception',kind:'bug',severity:'urgent',title:'Panne de la tablette',description:'Merci pour la correction.',reply_contact:null,screen:'administration',status:'resolved',created_at:'2026-12-17T12:00:00Z'}
   ],
   directory:[{id:'hotel',name:'À l’Épicerie — Rouen'},{id:'independent',name:'Le Jardin'}]
  };
  window.addEventListener('restomanager:root-reports-updated',()=>state.events++);
  const client={from(table){
   if(table==='platform_reports')return{
    select(columns){
     const call={table,columns};
     const query={order(field,config){Object.assign(call,{field,config});return query;},async limit(limit){
      if(limit!==1000)state.reads.push({...call,limit});
      return {data:state.failRead?null:structuredClone(state.reports.slice(0,limit)),error:state.failRead?new Error('fictional read failure'):null};
     }};
     return query;
    },
    update(change){
     const filters=[];
     let columns;
     const query={eq(column,value){filters.push([column,value]);return query;},select(value){columns=value;return query;},async maybeSingle(){
      const [[column,id],[statusColumn,previous]]=filters;
      state.updates.push({column,id,statusColumn,previous,change,columns});
      if(state.delay)await new Promise(resolve=>setTimeout(resolve,state.delay));
      if(state.failUpdate)return {data:null,error:new Error('fictional status refusal')};
      const row=state.reports.find(report=>report.id===id&&report.status===previous);
      if(!row)return {data:null,error:null};
      row.status=change.status;
      return {data:{id:row.id,status:row.status},error:null};
     }};
     return query;
    }
   };
   if(table==='restaurants')return {select(columns){
    const read=()=>Promise.resolve({data:state.failDirectory?null:structuredClone(state.directory),error:state.failDirectory?new Error('fictional directory failure'):null});
    return {order:read,then(resolve,reject){state.reads.push({table,columns});return read().then(resolve,reject);}};
   }};
   throw Error('Unexpected table '+table);
  }};
  const {installOwnerInbox}=await import('./creator-admin.js?v=20261123-rm019-rm0191-final');
  const {installCreatorConsole}=await import('./creator-console.js?v=20261123-rm0174-rm0204');
  installCreatorConsole({client,installOwnerInbox});
 });
 const menu=page.locator('#ownerNavToggle');
 if(await menu.isVisible())await menu.click();
 await page.locator('#ownerSidebar [data-owner-nav=reports]').click();
}

const statusMessage=(page,text)=>page.locator('#ownerSupportActionFeedback').filter({hasText:text}).waitFor({state:'attached'});
const summary=(page,text)=>page.locator('#ownerReportsFeedback').filter({hasText:text}).waitFor();
const ticket=(page,text)=>page.locator('.ownerSupportRow').filter({hasText:text});
const pill=(page,text)=>page.locator('.ownerReportFilter').getByText(text,{exact:true});

async function checkWorkflow(page,width){
 const detail=page.locator('#ownerSupportDetail');
 const search=page.locator('#ownerReportSearch'),urgent=page.locator('#ownerReportUrgentOnly');
 const reset=page.getByRole('button',{name:'Réinitialiser les filtres'});
 const venue=page.locator('#ownerReportVenue'),origin=page.locator('#ownerReportOrigin'),kind=page.locator('#ownerReportKind');
 const initialReads=await page.evaluate(()=>window.__rm019.reads.length);
 await search.fill('recepTION epicerie caisse');
 assert.equal(await page.locator('.ownerSupportRow').count(),1);
 assert.match(await ticket(page,'Panne de caisse').innerText(),/Incident[\s\S]*Urgent/);
 await search.fill('gestion ticket-hotel');
 assert.equal(await page.locator('.ownerSupportRow').count(),1);
 await search.fill('sans-correspondance');
 assert.equal(await page.locator('.ownerSupportRow').count(),0);
 await page.getByRole('heading',{name:'Aucun résultat',exact:true}).waitFor();
 assert.equal(await detail.isVisible(),false);
 await reset.click();
 if(width<=540){
  assert.equal(await venue.isVisible(),false);
  await page.locator('.ownerSupportRefinementLabel').click();
 }
 await venue.selectOption('hotel');
 await origin.selectOption('reception');
 await kind.selectOption('bug');
 if(width<=540)assert.match(await page.locator('.ownerSupportRefinementLabel').innerText(),/3 actifs/);
 await urgent.click();
 assert.equal(await urgent.getAttribute('aria-pressed'),'true');
 assert.equal(await page.locator('.ownerSupportRow').count(),1);
 await pill(page,'Résolus').click();
 assert.equal(await page.locator('.ownerSupportRow').count(),1,'resolved urgent reports remain searchable');
 await ticket(page,'Panne de la tablette').click();
 assert.match(await detail.innerText(),/Urgent · service bloqué/);
 await reset.click();
 assert.equal(await page.evaluate(()=>window.__rm019.reads.length),initialReads,'all filters operate on the existing snapshot only');

 await ticket(page,'Information interface').click();
 assert.match(await detail.innerText(),/<img src=x onerror=alert\(1\)>/);
 assert.equal(await page.locator('#ownerInbox img').count(),0);
 assert.match(await detail.innerText(),/custom-screen/);
 if(width<980){
  assert.equal(await page.evaluate(()=>document.activeElement.className),'ownerSupportDetailTitle');
  await page.getByRole('button',{name:'Retour aux signalements'}).click();
  assert.match(await page.evaluate(()=>document.activeElement.textContent),/Information interface/);
 }
 await ticket(page,'Signalement sans annuaire').click();
 assert.match(await detail.innerText(),/Établissement non identifié[\s\S]*unmapped[\s\S]*Origine non renseignée/);
 await ticket(page,'Panne de caisse').click();
 const status=page.locator('#ownerStatus_ticket-hotel');
 await status.selectOption('reviewing');
 await statusMessage(page,'Statut enregistré');
 assert.equal(await status.inputValue(),'reviewing');
 assert.equal(await page.evaluate(()=>window.__rm019.events),1);
 await page.locator('#ownerNewReports').filter({hasText:/^2$/}).waitFor({state:'attached'});
 await page.evaluate(()=>window.__rm019.failUpdate=true);
 await status.selectOption('resolved');
 await statusMessage(page,'La modification a échoué');
 assert.match(await detail.locator('.ownerStatusFeedback').innerText(),/statut précédent est conservé/);
 assert.equal(await status.inputValue(),'reviewing','a failed write restores the previous status');
 assert.equal(await page.evaluate(()=>window.__rm019.events),1);

 await page.evaluate(()=>{
  window.__rm019.failUpdate=false;
  window.__rm019.reports.find(row=>row.id==='ticket-hotel').status='resolved';
 });
 await status.selectOption('new');
 await statusMessage(page,'Le statut a pu changer');
 assert.equal(await status.inputValue(),'reviewing');
 await page.getByRole('button',{name:'Actualiser'}).click();
 await summary(page,'5 signalements');
 assert.equal(await ticket(page,'Panne de caisse').count(),0,'refresh reflects the concurrently resolved ticket');
 await pill(page,'Résolus').click();
 await ticket(page,'Panne de caisse').click();
 await status.selectOption('reviewing');
 await statusMessage(page,'Statut enregistré');
 assert.equal(await ticket(page,'Panne de caisse').count(),0);
 await pill(page,'À traiter').click();
 await ticket(page,'Panne de caisse').click();
 await status.selectOption('resolved');
 await statusMessage(page,'Statut enregistré');
 assert.equal(await ticket(page,'Panne de caisse').count(),0,'successfully resolved tickets leave the open queue');
 assert.equal(await page.locator('#ownerSupportOpen').innerText(),'3');

 await page.evaluate(()=>window.__rm019.failDirectory=true);
 await page.getByRole('button',{name:'Actualiser'}).click();
 await summary(page,'5 signalements');
 await page.getByText('Le nom de certains établissements est indisponible.',{exact:false}).waitFor();
 assert.equal(await page.locator('.ownerSupportRow').count(),3,'directory failure preserves the authorized reports');
 await ticket(page,'Changer une table').click();
 assert.match(await detail.innerText(),/Établissement non identifié[\s\S]*independent/);

 await page.evaluate(()=>window.__rm019.failRead=true);
 await page.getByRole('button',{name:'Actualiser'}).click();
 await page.getByRole('heading',{name:'Chargement impossible'}).waitFor();
 assert.equal(await page.locator('.ownerSupportRow').count(),0);
 assert.equal(await detail.isVisible(),false);
 assert.equal(await page.locator('#ownerSupportOpen').innerText(),'—');
 await page.evaluate(()=>{window.__rm019.failRead=false;window.__rm019.failDirectory=false;window.__rm019.reports=[];});
 await page.getByRole('button',{name:'Réessayer'}).click();
 await page.getByRole('heading',{name:'Aucun signalement à traiter',exact:true}).waitFor();
 await page.getByText('Les équipes n’ont encore envoyé aucun signalement.',{exact:true}).waitFor();
 assert.equal(await page.locator('#ownerSupportOpen').innerText(),'0');

 await page.evaluate(()=>{
  const now='2026-12-20T10:00:00Z';
  window.__rm019.reports=Array.from({length:205},(_,index)=>({id:'extra-'+index,restaurant_id:'hotel',
   submitted_role:'reception',title:'Demande de test '+index,kind:'question',severity:'normal',status:'new',created_at:now}));
 });
 await page.getByRole('button',{name:'Actualiser'}).click();
 await summary(page,'200 signalements');
 assert.equal(await page.locator('#ownerSupportOpen').innerText(),'200');
 const {events,updates,reads}=await page.evaluate(()=>window.__rm019);
 assert.equal(events,3);
 assert.deepEqual(updates.map(({id,previous,change})=>[id,previous,change.status]),[
  ['ticket-hotel','new','reviewing'],['ticket-hotel','reviewing','resolved'],['ticket-hotel','reviewing','new'],
  ['ticket-hotel','resolved','reviewing'],['ticket-hotel','reviewing','resolved']
 ]);
 assert.ok(updates.every(update=>update.column==='id'&&update.statusColumn==='status'&&update.columns==='id,status'
  &&Object.keys(update.change).join()==='status'));
 assert.ok(reads.filter(read=>read.table==='platform_reports').every(read=>read.limit===200&&read.field==='created_at'&&
  read.config.ascending===false&&read.columns==='id,restaurant_id,submitted_role,kind,severity,title,description,reply_contact,screen,status,created_at'));
 assert.ok(reads.filter(read=>read.table==='restaurants').every(read=>read.columns==='id,name'));
}

async function checkConcurrentNavigation(page){
 const initial=page.locator('#ownerStatus_ticket-hotel');
 await page.evaluate(()=>window.__rm019.delay=650);
 await initial.selectOption('reviewing');
 await statusMessage(page,'Enregistrement du statut');
 await ticket(page,'Changer une table').click();
 const selected=page.locator('#ownerStatus_ticket-independent');
 assert.equal(await selected.isDisabled(),true);
 await statusMessage(page,'Statut enregistré');
 assert.equal(await selected.isEnabled(),true);
 assert.equal(await selected.inputValue(),'reviewing');
 assert.equal(await page.evaluate(()=>window.__rm019.updates.length),1);
}

(async()=>{
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const executablePath=process.env.CHROMIUM_PATH||undefined;
  browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  if(output)fs.mkdirSync(output,{recursive:true});
  for(const width of [320,390,768,1024,1440])for(const theme of ['light','dark']){
   const height=width<500?844:width===768?1024:900;
   const ctx=await browser.newContext({viewport:{width,height},locale:'fr-FR',serviceWorkers:'block',reducedMotion:'reduce'});
   const external=[],writes=[],errors=[];
   await ctx.addInitScript(theme=>localStorage.setItem('rm:creator:theme',theme),theme);
   await ctx.route('**/*',route=>{
    const request=route.request(),url=request.url();
    if(new URL(url).origin!==origin){external.push(url);return route.abort();}
    if(request.method()!=='GET')writes.push(url);
    if(/\/creator-auth\.js(?:\?|$)/.test(url)){
     authImports.push(new URL(url).searchParams.get('v'));
     return route.fulfill({status:200,contentType:'text/javascript',body:'// Fictional context, no actual Creator sign-in'});
    }
    return route.continue();
   });
   const page=await ctx.newPage();
   page.on('pageerror',error=>errors.push(error.message));
   await page.goto(origin+'/creator.html',{waitUntil:'load'});
   assert.equal(await page.locator('section[data-owner-section=reports]').isVisible(),false,'private before the test-only mount');
   await install(page);
   await summary(page,'5 signalements');
   assert.equal(await page.locator('html').getAttribute('data-creator-theme'),theme);
   assert.equal(await page.locator('#ownerSupportOpen').innerText(),'4');
   assert.equal(await page.locator('#ownerSupportUrgent').innerText(),'1');
   assert.equal(await page.locator('#ownerSupportResolved').innerText(),'1');
   assert.equal(await page.locator('.ownerSupportRow').count(),4);
   assert.match(await page.locator('.ownerSupportRow').first().innerText(),/Panne de caisse[\s\S]*À l’Épicerie[\s\S]*Réception/);
   assert.match(await page.locator('#ownerSupportDetail').innerText(),/Panne de caisse/);
   assert.ok(await page.locator('#ownerInbox svg.lucide').count()>=8,'real local Lucide icons');
   for(const selector of ['#ownerRefreshReports','#ownerReportUrgentOnly','.ownerSupportSearchBox']){
    assert.equal(await page.locator(selector+' svg').count(),1,'one icon per control despite the existing shell observer');
   }
   assert.equal(await page.locator('#ownerSidebar [data-owner-nav=reports]').getAttribute('aria-current'),'page');
   const layout=await page.locator('#ownerInbox').evaluate(node=>{
    const list=node.querySelector('.ownerSupportQueuePanel').getBoundingClientRect();
    const detail=node.querySelector('.ownerSupportDetail').getBoundingClientRect();
    const overflow=document.documentElement.scrollWidth-innerWidth;
    return {document:overflow,inbox:node.scrollWidth-node.clientWidth,
     stacked:detail.top>=list.bottom,adjacent:detail.left>=list.right&&Math.abs(list.top-detail.top)<2,
     overflowing:overflow>1?[...document.querySelectorAll('body *')].filter(el=>el.getBoundingClientRect().right>innerWidth+1&&el.getBoundingClientRect().width)
      .slice(0,10).map(el=>el.id||el.getAttribute('class')||el.tagName):[]};
   });
   assert.ok(layout.document<=1&&layout.inbox<=1,'horizontal overflow '+JSON.stringify(layout));
   assert.ok(width<980?layout.stacked:layout.adjacent,'unexpected layout '+JSON.stringify(layout));
   await page.evaluate(fs.readFileSync(path.join(root,'node_modules/axe-core/axe.min.js'),'utf8'));
   const violations=await page.evaluate(async()=>{
    const result=await axe.run(document.querySelector('section[data-owner-section=reports]'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});
    return result.violations.map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target)}));
   });
   assert.deepEqual(violations,[],'A11y '+width+' '+theme);
   if(output&&[390,768,1440].includes(width))await page.screenshot({path:path.join(output,width+'-'+theme+'.png'),fullPage:true});
   if(width===390&&theme==='light'||width===1440&&theme==='dark')await checkWorkflow(page,width);
   if(width===1440&&theme==='light')await checkConcurrentNavigation(page);
   assert.deepEqual(errors,[]);
   assert.deepEqual(external,[]);
   assert.deepEqual(writes,[]);
   await ctx.close();
   console.log('PASS RM-019.1 '+width+'px '+theme+' · rendu, Lucide, WCAG');
  }
  assert.ok(requests.every(r=>r.startsWith('GET ')));
  assert.equal(authImports.length,10);
  assert.ok(authImports.every(version=>version==='20261124-rm0191-visible-rm0204-rmauth01-rm0191-final'));
  assert.ok(requests.some(req=>req.includes('/creator-admin.js?v=20261123-rm019-rm0191-final')));
  console.log('PASS RM-019.1 — filtres, statuts, concurrence, lecture dégradée, limite et reprise sur données fictives');
 }catch(error){console.error(error.stack||error);process.exitCode=1;}
 finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})();

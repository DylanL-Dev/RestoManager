'use strict';
// RM-015 · Portail public 2027 — parcours connecté sur API simulée (aucun réseau, aucune base, données fictives).
// Couvre : bande de jours et fermetures publiées, alternatives, barre d'action mobile, agenda .ics,
// thème sombre, mouvement réduit, contraste pendant les transitions, cibles tactiles et axe aux 10 largeurs.
// RM015_ROOT permet de photographier une autre copie du dépôt (captures « avant ») ; RM015_CAPTURE_ONLY=1
// limite alors l'exécution aux captures communes.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const repo=path.resolve(__dirname,'../..'),root=path.resolve(process.env.RM015_ROOT||repo),captureOnly=process.env.RM015_CAPTURE_ONLY==='1';
const out=path.resolve(process.env.BROWSER_ARTIFACTS||'test-results/rm015-experience');
const widths=process.env.RM015_WIDTHS?process.env.RM015_WIDTHS.split(',').map(Number).filter(Boolean):[320,360,390,430,768,834,1024,1280,1440,1920];
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.png':'image/png'};
const external=[];
const server=http.createServer((req,res)=>{
 const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
 const file=pathname==='/__axe.js'?require.resolve('axe-core/axe.min.js',{paths:[path.join(repo,'tests/05a-browser-tools'),repo]}):path.resolve(root,'.'+pathname);
 if(!file.startsWith(root+path.sep)&&pathname!=='/__axe.js'){res.writeHead(403);return res.end();}
 fs.readFile(file,(error,bytes)=>{if(error){res.writeHead(404);return res.end();}res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(bytes);});
});
const today='2032-11-08',serverTime='2032-11-08T09:00:00Z';
const open=(start,last)=>({enabled:true,start,lastArrival:last});
const hours=[['monday'],['tuesday',false,false],['wednesday'],['thursday'],['friday'],['saturday'],['sunday',true,false]].map(([day,lunch=true,dinner=true])=>({day,lunch:lunch?open('12:00','13:30'):{enabled:false},dinner:dinner?open('19:00','21:30'):{enabled:false}}));
const profile={name:'Le Jardin d’Hiver',today,serverTime,maxParty:12,leadMinutes:30,horizonDays:30,pendingMinutes:60,hotelGuestsEnabled:false,emailRequired:true,address:'12 rue des Exemples\n75000 Paris',phone:'+33 1 00 00 00 00',openingHours:hours,publicProfile:{description:'Cuisine de saison, produits du marché.\nRestaurant fictif de test.'},privacyNotice:'Données fictives de test.',cancellationNotice:'Annulation gratuite jusqu’à 2 heures avant la venue.',privacyContact:'Email : contact@example.invalid'};
const dayKey=date=>['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(date+'T12:00Z').getUTCDay()];
function slotsFor({date,service,party}){
 const h=hours.find(d=>d.day===dayKey(date))[service];if(!h.enabled)return [];
 const times=service==='lunch'?['12:00','12:15','12:30','12:45','13:00','13:15','13:30']:['19:00','19:15','19:30','19:45','20:00','20:15','20:30','20:45','21:00','21:15','21:30'];
 const full=date==='2032-11-12'&&service==='dinner';
 return times.map((time,i)=>({time,available:!full&&i%4!==3&&!(party>6&&i%2),level:i%5===2?'limited':'normal'}));
}
function api(store){
 return async route=>{
  const body=route.request().postDataJSON();store.calls.push(body);const reply=data=>route.fulfill({json:{data}});
  if(body.action==='profile')return reply(profile);
  if(body.action==='availability')return reply({serverTime,slots:slotsFor(body.draft)});
  if(body.action==='hold'){store.record={reference:'WEB-0A1B2C3D4E5F',state:'draft',version:1,draft:{...body.draft},deadline:'2032-11-08T09:10:00Z',canModify:false,canCancel:false};return reply(store.record);}
  if(body.action==='recover')return reply(store.record);
  if(body.action==='release'){store.record={...store.record,state:'expired'};return reply(store.record);}
  if(body.action==='submit'){store.record={...store.record,state:'confirmed',version:2,booking:{...body.draft},contact:body.contact,managementToken:'t'.repeat(43),canModify:true,canCancel:true};return reply(store.record);}
  if(body.action==='read')return reply(store.record);
  return route.fulfill({status:400,json:{error:{code:'UNKNOWN',message:'Action inconnue'}}});
 };
}
let browser,origin;const results=[];const pass=name=>{console.log('PASS '+name);results.push(name);};
async function context(width,options={}){
 const height=options.height||(width<768?844:width<=1024?1112:900);
 const c=await browser.newContext({viewport:{width,height},isMobile:width<768,hasTouch:width<=1024,timezoneId:'Europe/Paris',locale:'fr-FR',serviceWorkers:'block',reducedMotion:options.reducedMotion||'no-preference',colorScheme:options.colorScheme||'light',acceptDownloads:true});
 const store={calls:[],record:null};
 await c.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==origin){external.push(u.origin);return route.abort();}return route.continue();});
 await c.route('**/reservation/runtime.json',route=>route.fulfill({json:{schema:1,channel:'dev',activated:true,api:'/__rm015-experience',allowedApiOrigin:origin}}));
 await c.route('**/__rm015-experience',api(store));
 const page=await c.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto(origin+'/reservation/live.html?restaurant=jardin-hiver');await page.locator('.slots input:not(:disabled)').first().waitFor({state:'attached'});
 return {c,page,store,errors};
}
async function axe(page,name){
 if(!await page.evaluate(()=>!!window.axe))await page.addScriptTag({url:origin+'/__axe.js'});
 const report=await page.evaluate(async()=>(await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v=>({id:v.id,nodes:v.nodes.slice(0,4).map(n=>n.target.join(' '))})));
 assert.deepEqual(report,[],'axe '+name+': '+JSON.stringify(report));
}
async function confirmationContrast(page,name){
 const button=page.locator('button[data-action="confirm"]');
 await button.scrollIntoViewIfNeeded();
 if(!await page.evaluate(()=>!!window.axe))await page.addScriptTag({url:origin+'/__axe.js'});
 const motion=await button.evaluate(node=>{
  const stage=node.closest('.rmStage');
  const animations=[...stage.getAnimations(),...node.getAnimations()].filter(item=>item instanceof CSSAnimation);
  for(const animation of animations){animation.pause();animation.currentTime=0;}
  return {hover:matchMedia('(hover:hover)').matches,animations:animations.map(item=>item.animationName)};
 });
 assert.ok(motion.animations.includes('rmEnterForward')&&motion.animations.includes('rmRise'),name+' entry motion');
 for(const hovered of motion.hover?[false,true]:[false]){
  if(hovered){
   const box=await button.boundingBox();
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  }
  const sample=await button.evaluate(node=>{
   const stage=node.closest('.rmStage');
   const animations=[...stage.getAnimations(),...node.getAnimations()];
   const ends=animations.map(animation=>animation.effect.getComputedTiming().endTime);
   const duration=Math.max(...ends);
   const {Color,flattenColors,getContrast}=window.axe.commons.color;
   function color(value){
    const parsed=new Color();
    parsed.parseString(value);
    return parsed;
   }
   const surface=color(getComputedStyle(stage.closest('.booking-card')).backgroundColor);
   let minimum={ratio:Infinity,time:0};
   let opaque=true;
   for(let time=0;;time=Math.min(time+8,duration)){
    animations.forEach((animation,index)=>{animation.pause();animation.currentTime=Math.min(time,ends[index]);});
    const style=getComputedStyle(node);
    opaque&&=style.opacity==='1'&&getComputedStyle(stage).opacity==='1';
    // Les deux extrémités du dégradé évoluent dans le même sens pour chaque canal RVB.
    const stops=style.backgroundImage.match(/rgba?\([^)]*\)/g);
    const backgrounds=stops||[style.backgroundColor];
    const ratio=Math.min(...backgrounds.map(value=>getContrast(flattenColors(color(value),surface),color(style.color))));
    if(ratio<minimum.ratio)minimum={ratio,time};
    if(time===duration)break;
   }
   return {minimum,opaque,duration,hovered:node.matches(':hover')};
  });
  assert.equal(sample.hovered,hovered,name+' pointer state');
  assert.ok(sample.opaque&&Number.isFinite(sample.minimum.ratio)&&sample.minimum.ratio>=4.5,name+' contrast '+JSON.stringify(sample));
  console.log(`${name} ${hovered?'hover':'rest'} contrast ≥ ${sample.minimum.ratio.toFixed(2)}:1 over ${sample.duration} ms`);
 }
 await button.evaluate(node=>{
  for(const target of [node.closest('.rmStage'),node])for(const animation of target.getAnimations())animation.finish();
 });
}
async function overflow(page,name){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' horizontal overflow');}
// Capture pleine page : la barre collante est figée à sa place dans le flux pour ne pas masquer le contenu de l'image.
async function shot(page,name,full=true){if(full)await page.evaluate(()=>{scrollTo(0,0);for(const n of document.querySelectorAll('.rmDock,.restaurant-story'))n.style.position='static';});await page.screenshot({path:path.join(out,name+'.png'),fullPage:full,animations:'disabled'});if(full)await page.evaluate(()=>{for(const n of document.querySelectorAll('.rmDock,.restaurant-story'))n.style.position='';});}
async function toConfirmation(page){
 await page.locator('.slots input:not(:disabled)').first().check();
 await page.getByRole('button',{name:/^Continuer/}).click();await page.getByLabel('Prénom *',{exact:true}).waitFor();
 await page.getByLabel('Prénom *',{exact:true}).fill('Camille');await page.getByLabel('Nom *',{exact:true}).fill('Exemple');await page.getByLabel('Email *',{exact:true}).fill('camille@example.invalid');
 await page.getByLabel('J’accepte les conditions',{exact:false}).check();
}
(async()=>{
 fs.mkdirSync(out,{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH} : {});
 try{
  for(const width of widths){
   const {c,page,errors}=await context(width);
   await page.locator('.slots input:not(:disabled)').first().check();await page.waitForTimeout(400);
   await overflow(page,'venue '+width);await shot(page,'venue-'+width);
   if(!captureOnly){
    await axe(page,'venue '+width);
    // Cibles tactiles : au moins 44 px pour chaque contrôle du parcours (objectif supérieur au minimum WCAG 2.5.8).
    const small=await page.evaluate(()=>[...document.querySelectorAll('#booking :is(.choice label,button,.date-field,select)')].filter(n=>{const r=n.getBoundingClientRect();return r.width&&(r.height<44||r.width<44);}).map(n=>n.textContent.trim().slice(0,20)+':'+Math.round(n.getBoundingClientRect().width)+'x'+Math.round(n.getBoundingClientRect().height)));
    assert.deepEqual(small,[],'touch targets '+width);
    // Barre d'action : collante jusqu'à 1023 px, intégrée au-delà ; le bouton reste visible sans défilement sur mobile.
    const dock=await page.locator('.rmDock').evaluate(n=>getComputedStyle(n).position);assert.equal(dock,width<1024?'sticky':'static','dock '+width);
    if(width<768){const box=await page.getByRole('button',{name:/^Continuer/}).boundingBox();assert.ok(box&&box.y+box.height<=844+1,'Continue reachable '+width);}
    await shot(page,'venue-viewport-'+width,false);
   }
   await page.getByRole('button',{name:/^Continuer/}).click();await page.getByLabel('Prénom *',{exact:true}).waitFor();await page.waitForTimeout(400);
   await overflow(page,'coordinates '+width);await shot(page,'coordinates-'+width);if(!captureOnly)await axe(page,'coordinates '+width);
   assert.deepEqual(errors,[],'page errors '+width);await c.close();pass('Venue and coordinates '+width+': overflow'+(captureOnly?'':', axe, touch targets, dock'));
  }
  if(captureOnly)return;
  // Bande de jours : fermetures publiées, sélection et synchronisation avec le champ date.
  {const {c,page,store,errors}=await context(390);
   // Pendant une vérification, les jours sont désactivés : la zone défilante doit rester focalisable (axe scrollable-region-focusable).
   let release;const held=new Promise(r=>{release=r;});let hold=true;
   await page.route('**/__rm015-experience',async route=>{const b=route.request().postDataJSON();if(hold&&b.action==='hold'){hold=false;await held;}return route.fallback();});
   await page.locator('.slots input:not(:disabled)').first().check();await page.getByRole('button',{name:/^Continuer/}).click();await page.getByRole('button',{name:'Vérification…'}).waitFor();
   assert.equal(await page.locator('.rmDayStrip input:not(:disabled)').count(),0);assert.equal(await page.locator('.rmDayStrip').getAttribute('tabindex'),'0');
   await axe(page,'day strip while busy 390');release();await page.getByLabel('Prénom *',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Votre venue',exact:false}).click();await page.locator('.slots input:not(:disabled)').first().waitFor({state:'attached'});
   assert.equal(await page.locator('.rmDayStrip').getAttribute('tabindex'),null,'no extra tab stop once days are enabled');
   assert.equal(await page.locator('.rmDayStrip input').count(),14);
   assert.equal(await page.locator('#visitDay-2032-11-09').isDisabled(),true,'Tuesday published as closed');
   assert.match(await page.locator('label[for="visitDay-2032-11-09"]').innerText(),/Fermé/);
   assert.equal(await page.locator('#visitDay-2032-11-08').isChecked(),true);
   await page.locator('label[for="visitDay-2032-11-10"]').click();await page.locator('.slots input:not(:disabled)').first().waitFor({state:'attached'});
   assert.equal(await page.locator('#visitDate').inputValue(),'2032-11-10');assert.match(await page.locator('#dateHint').innerText(),/mercredi 10 novembre/);
   assert.equal(store.calls.filter(x=>x.action==='availability').at(-1).draft.date,'2032-11-10');
   assert.equal(await page.evaluate(()=>document.activeElement.id),'visitDay-2032-11-10','focus stays on the chosen day');
   await page.keyboard.press('ArrowRight');await page.locator('.slots input:not(:disabled)').first().waitFor({state:'attached'});
   assert.equal(await page.locator('#visitDate').inputValue(),'2032-11-11','arrow keys move through days');
   await page.locator('#visitDate').fill('2032-11-12');await page.locator('#service-dinner').check({force:true});
   await page.locator('.rmAlternatives').waitFor();assert.match(await page.locator('#slotsNote').innerText(),/Aucun créneau/);
   assert.equal(await page.locator('#visitDay-2032-11-12').isChecked(),true,'native date synchronises the strip');
   await shot(page,'alternatives-390');await axe(page,'alternatives 390');
   await page.getByRole('button',{name:'Voir le midi'}).click();await page.locator('.slots input:not(:disabled)').first().waitFor({state:'attached'});
   assert.equal(await page.locator('[name=service]:checked').inputValue(),'lunch');
   await page.locator('#service-dinner').check({force:true});await page.locator('.rmAlternatives').waitFor();
   await page.getByRole('button',{name:'Voir demain'}).count().then(n=>assert.equal(n,0,'tomorrow label only for the real next day'));
   await page.locator('.rmAlternatives [data-action=altDay]').click();await page.locator('.slots input:not(:disabled)').first().waitFor({state:'attached'});
   assert.equal(await page.locator('#visitDate').inputValue(),'2032-11-13');
   assert.deepEqual(errors,[]);await c.close();pass('Day strip, published closures, keyboard, native date sync and one-tap alternatives');}
  // Parcours complet, transitions sans perte de contraste, confirmation et agenda.
  for(const width of [390,834,1440]){
   const {c,page,store,errors}=await context(width);
   await toConfirmation(page);await page.mouse.move(0,0);await page.getByRole('button',{name:/Vérifier ma demande/}).press('Enter');
   await page.getByRole('heading',{name:'Tout est prêt ?'}).waitFor();
   const during=await page.evaluate(()=>{const n=document.querySelector('.rmStage');return {enter:n.dataset.enter,opacity:[n,...n.children].map(x=>getComputedStyle(x).opacity)};});
   assert.equal(during.enter,'forward');assert.ok(during.opacity.every(o=>o==='1'),'no fading during transition');await axe(page,'review during transition '+width);
   await confirmationContrast(page,'light review '+width);
   await page.getByRole('button',{name:'Confirmer ma réservation'}).click();await page.getByRole('heading',{name:'Votre réservation est confirmée'}).waitFor();
   assert.match(await page.locator('.reference').innerText(),/WEB-0A1B2C3D4E5F/);await page.waitForTimeout(700);await overflow(page,'confirmed '+width);await axe(page,'confirmed '+width);await shot(page,'confirmed-'+width);
   const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Ajouter à mon agenda'}).click()]);
   const ics=fs.readFileSync(await download.path(),'utf8');
   assert.match(download.suggestedFilename(),/^reservation-WEB-0A1B2C3D4E5F\.ics$/);assert.match(ics,/^BEGIN:VCALENDAR\r\n/);
   const booked=store.record.booking;const expected=new Date(Date.UTC(...booked.date.split('-').map((n,i)=>i===1?n-1:+n),...booked.time.split(':').map(Number))-60*60000).toISOString().replace(/[-:]/g,'').replace('.000','');
   assert.ok(ics.includes('DTSTART:'+expected),'Paris winter time converted to UTC: '+expected+'\n'+ics);
   assert.ok(!ics.includes('t'.repeat(20)),'management token never written to the calendar file');assert.match(ics,/LOCATION:12 rue des Exemples\\n75000 Paris/);
   assert.deepEqual(errors,[]);await c.close();pass('Confirmation journey, opaque transitions and calendar file '+width);
  }
  // Thème sombre : système puis bascule explicite mémorisée, axe sur chaque étape.
  for(const width of [390,834,1440]){
   const {c,page,errors}=await context(width,{colorScheme:'dark'});
   assert.equal(await page.locator('#themeToggle').getAttribute('aria-pressed'),'true');await page.waitForTimeout(400);
   await axe(page,'dark venue '+width);await shot(page,'venue-dark-'+width);
   await toConfirmation(page);await page.mouse.move(0,0);await page.getByRole('button',{name:/Vérifier ma demande/}).press('Enter');
   await confirmationContrast(page,'dark review '+width);
   await page.getByRole('button',{name:'Confirmer ma réservation'}).click();
   await page.getByRole('heading',{name:'Votre réservation est confirmée'}).waitFor();await page.waitForTimeout(700);await axe(page,'dark confirmed '+width);await shot(page,'confirmed-dark-'+width);
   await page.locator('#themeToggle').click();await page.waitForTimeout(600);
   assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'light');assert.equal(await page.locator('#themeToggle').getAttribute('aria-pressed'),'false');
   await page.reload();await page.locator('#booking h2').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'light','explicit choice remembered');
   assert.deepEqual(errors,[]);await c.close();pass('Dark theme, toggle and persistence '+width);
  }
  // Mouvement réduit : aucune animation perceptible.
  {const {c,page,errors}=await context(390,{reducedMotion:'reduce'});
   await page.locator('.slots input:not(:disabled)').first().check();await page.getByRole('button',{name:/^Continuer/}).click();await page.getByLabel('Prénom *',{exact:true}).waitFor();
   const durations=await page.evaluate(()=>[...document.querySelectorAll('.rmStage,.rmStage>*,.steps li')].flatMap(n=>[getComputedStyle(n).animationDuration,getComputedStyle(n,'::after').animationDuration]).map(parseFloat));
   assert.ok(durations.every(d=>d<0.001),'reduced motion: '+durations.join(','));assert.deepEqual(errors,[]);await c.close();pass('prefers-reduced-motion disables transitions');}
  // Démonstration fictive : choix d'établissement lisible puis parcours complet, mêmes composants que le portail connecté.
  for(const width of widths){
   const c=await browser.newContext({viewport:{width,height:width<768?844:900},isMobile:width<768,hasTouch:width<=1024,timezoneId:'Europe/Paris',locale:'fr-FR',serviceWorkers:'block'});
   await c.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==origin){external.push(u.origin);return route.abort();}return route.continue();});
   const page=await c.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+'/reservation/index.html');await page.locator('.rmVenueList a').first().waitFor();await page.waitForTimeout(450);
   const cards=await page.locator('.rmVenueCard strong').evaluateAll(n=>n.map(x=>({w:x.getBoundingClientRect().width,lines:Math.round(x.getBoundingClientRect().height/parseFloat(getComputedStyle(x).lineHeight||'20'))})));
   assert.equal(cards.length,2);for(const card of cards)assert.ok(card.w>=150,'venue name readable at '+width+': '+JSON.stringify(cards));
   await overflow(page,'demo chooser '+width);await axe(page,'demo chooser '+width);await shot(page,'demo-chooser-'+width);
   await page.getByRole('link',{name:/Jardin/}).click();await page.locator('#booking h2').waitFor();await page.locator('.slots input:not(:disabled)').first().waitFor({state:'attached'});
   assert.ok(await page.locator('.rmDayStrip input').count()>=2,'demo day strip');assert.equal(await page.locator('.rmPartyRow .choice').count(),6);
   await page.locator('.slots input:not(:disabled)').first().check();await page.waitForTimeout(450);await overflow(page,'demo venue '+width);await axe(page,'demo venue '+width);await shot(page,'demo-venue-'+width);
   if(width<1024)assert.equal(await page.locator('.rmDock').evaluate(n=>getComputedStyle(n).position),'sticky');
   await page.getByRole('button',{name:/^Continuer/}).click();await page.getByRole('button',{name:/Vérifier mon exemple/}).waitFor();await page.waitForTimeout(450);await shot(page,'demo-coordinates-'+width);await axe(page,'demo coordinates '+width);
   await page.locator('#accepted').check();await page.getByRole('button',{name:/Vérifier mon exemple/}).click();await page.getByRole('button',{name:/Terminer la réservation fictive/}).click();
   await page.getByRole('heading',{name:'Votre exemple est prêt'}).waitFor();await page.waitForTimeout(700);await overflow(page,'demo finished '+width);await axe(page,'demo finished '+width);await shot(page,'demo-finished-'+width);
   assert.deepEqual(errors,[]);await c.close();pass('Demo chooser and journey '+width);
  }
  // Paysage mobile et tablette paysage.
  for(const [w,h] of [[844,390],[1024,768]]){const {c,page,errors}=await context(w,{height:h});await overflow(page,'landscape '+w);await axe(page,'landscape '+w);await shot(page,'venue-landscape-'+w+'x'+h);assert.deepEqual(errors,[]);await c.close();pass('Landscape '+w+'×'+h);}
  assert.deepEqual(external,[],'no external request');
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({widths,results,privacy:'Intercepted fictitious API; no network, database or credentials'},null,2));
 }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});

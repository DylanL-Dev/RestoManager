'use strict';
// RM-DESIGN-01 (#317) : le texte de Coup de feu reste lisible pendant toute son apparition, pas seulement à la fin.
// Vraie page, simulation locale fictive, vraies animations déclenchées par un vrai choix puis arrêtées à chaque phase.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),fixture=require('./rm013a-management.cjs');
const axeSource=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8'),PHASES=[0,40,100,200,300,420,600];
async function open(browser,origin,width,height,theme,reduced){
 const v=await fixture.open(browser,origin,width,'fb_admin',{height,colorScheme:theme,virtualDevOrigin:true}),{page}=v;page.setDefaultTimeout(8000);
 // Le choix du mouvement est lu au chargement de l'écran.
 if(reduced){await page.emulateMedia({reducedMotion:'reduce',colorScheme:theme});await page.reload();await page.waitForFunction(()=>window.RestoSupabaseReady===true);}
 await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;window.RestoScreens.show('tables')},theme);
 const account=page.locator('#mobileAccountToggle');if(await account.isVisible())await account.click();
 const deskRush=page.locator('.rmdk-modes:visible [data-act="rush"]');if(await deskRush.isVisible())await deskRush.click();else await page.locator('button:visible').filter({hasText:/^\s*Mode Coup de feu/}).first().click();
 const view=page.locator('#rmExpress');await view.getByRole('button',{name:'Simuler un service'}).click();await view.getByText('Simulation · données fictives').waitFor();
 return {...v,view};
}
const choose=async(view,room)=>{await view.getByRole('searchbox').fill(room);await view.locator('[data-arrivals]').getByRole('button',{name:new RegExp('Ch. '+room)}).click();await view.locator('[data-booking] h2').filter({hasText:room}).waitFor();};
const contrast=(page,panel)=>page.evaluate(async panel=>(await window.axe.run(panel,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>v.id+' : '+v.nodes.map(n=>n.target+' '+(n.any[0]?.message||'')).join(' | ')),panel);
/** Attentes maximales, en millisecondes : clic, ouverture après le clic, relevés après l'ouverture, réponse de la page. */
const LIMITS={click:20000,visible:4000,sample:3000,page:10000};
const bounded=(promise,name)=>{let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(name+' : page sans réponse après '+LIMITS.page+' ms')),LIMITS.page)})]).finally(()=>clearTimeout(timer))};
/**
 * Images réellement affichées après une vraie ouverture : la plus faible opacité, ancêtres compris, le plus grand décalage du panneau et le dernier.
 * La page a une horloge simulée : temps et images viennent donc de document.timeline, celle de l'affichage. Les 700 ms partent de
 * l'ouverture qui suit le clic, première image comprise, et non de l'appel : sur une machine chargée le clic peut arriver bien après.
 */
const watch=(page,panel)=>bounded(page.evaluate(([panel,limits])=>{
 const seen=window.__seen={frames:0,opacity:1,shift:0,last:0},now=()=>document.timeline.currentTime,start=now();let clicked=null,opened=null,image=null;
 addEventListener('click',()=>{clicked??=now()},{capture:true,once:true});
 const sample=()=>{const box=document.querySelector(panel);if(!box?.getClientRects().length)return;
  if(clicked!==null){opened??=now();if(image!==now()){image=now();seen.frames++}}
  let o=1;for(let e=box;e;e=e.parentElement)o*=Number(getComputedStyle(e).opacity);seen.opacity=Math.min(seen.opacity,o);
  const m=getComputedStyle(box).transform;seen.last=m==='none'?0:new DOMMatrix(m).m42;seen.shift=Math.max(seen.shift,seen.last)};
 const opening=new MutationObserver(()=>{sample();if(opened!==null)opening.disconnect()});opening.observe(document,{subtree:true,childList:true,attributes:true});
 const next=run=>{const wait=new Animation(new KeyframeEffect(null,null,1));wait.play();wait.ready.then(()=>{wait.cancel();run()})};
 (function frame(){sample();
  if(clicked===null){if(now()-start>limits.click)seen.limit='aucun clic'}
  else if(opened===null){if(now()-clicked>limits.visible)seen.limit='panneau jamais visible'}
  else if(now()-opened>=700&&seen.frames>3)seen.done=true;
  else if(now()-opened>limits.sample)seen.limit='trop peu d’images';
  if(seen.limit)seen.done=true;
  if(seen.done)opening.disconnect();else next(frame)})()},[panel,LIMITS]),'ouverture de '+panel);
const measured=async(page,name)=>{await page.waitForFunction(()=>window.__seen.done,null,{timeout:LIMITS.page});const seen=await bounded(page.evaluate(()=>window.__seen),name);assert.equal(seen.limit,undefined,name+' : '+JSON.stringify(seen));return seen};
/** Rejoue ensemble, depuis leur début, les animations d'apparition que l'ouverture vient de lancer ; mesure chaque phase. */
async function phases(page,panel,name,expected){
 const names=await page.evaluate(panel=>{const box=document.querySelector(panel);
  window.__in=[box,...box.querySelectorAll('*')].flatMap(e=>e.getAnimations()).filter(a=>['cf-in','cf-sheet','cf-fade-bg'].includes(a.animationName)||a.effect.target===box&&['transform','opacity'].includes(a.transitionProperty));for(const a of window.__in)a.pause();return window.__in.map(a=>a.animationName||a.transitionProperty)},panel);
 for(const animation of expected)assert.ok(names.includes(animation),name+' : '+animation+' non trouvée dans '+names);
 const seen=[];
 for(const at of PHASES){
  const state=await page.evaluate(at=>window.__in.map(a=>{a.currentTime=at;const s=getComputedStyle(a.effect.target);return {name:a.animationName||a.transitionProperty,opacity:Number(s.opacity),y:s.transform==='none'?0:new DOMMatrix(s.transform).m42,delay:a.effect.getTiming().delay}}),at);
  assert.ok(state.every(x=>x.opacity===1),name+' : opacité à '+at+' ms '+JSON.stringify(state.map(x=>[x.name,x.opacity])));
  assert.deepEqual(await contrast(page,panel),[],name+' à '+at+' ms');seen.push(state);
 }
 await page.evaluate(()=>{for(const a of window.__in)a.finish()});
 const rows=seen.map(state=>state.filter(x=>x.name==='cf-in')),sheet=seen.map(state=>state.find(x=>x.name==='cf-sheet'));
 assert.ok(seen.at(-1).every(x=>Math.abs(x.y)<.5),name+' : position finale');
 if(expected.includes('cf-in')){assert.ok(rows[0].every(x=>x.y===8),name+' : le déplacement est conservé');assert.ok(new Set(rows[0].map(x=>x.delay)).size>1&&rows[2].some((x,i)=>i&&x.y>rows[2][0].y),name+' : les lignes arrivent l’une après l’autre');}
 if(expected.includes('cf-sheet')){assert.equal(sheet[0].y,40,name+' : la fiche glisse toujours');assert.ok(sheet[2].y>0&&sheet[2].y<40,name+' : glissement progressif');}
}
/** Délai des arrivées (« −12 min ») : écrit par .cf-time::after, qu'axe ne lit pas. Contraste calculé au pire instant de toute animation. */
const delays=page=>page.evaluate(()=>{
 const canvas=document.createElement('canvas').getContext('2d',{willReadFrequently:true}),rgba=value=>{canvas.clearRect(0,0,1,1);canvas.fillStyle=value;canvas.fillRect(0,0,1,1);const [r,g,b,a]=canvas.getImageData(0,0,1,1).data;return [r,g,b,a/255]};
 const over=(top,under,alpha=top[3])=>[0,1,2].map(i=>top[i]*alpha+under[i]*(1-alpha)),light=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
 const back=e=>{const chain=[];for(let n=e;n;n=n.parentElement)chain.push(rgba(getComputedStyle(n).backgroundColor));return chain.reverse().reduce((under,top)=>over(top,under),[255,255,255])};
 return [...document.querySelectorAll('#rmExpress .rmExpressArrival .cf-time[data-eta]')].filter(e=>e.getClientRects().length).map(e=>{
  const moving=e.getAnimations({subtree:true}).filter(a=>a.effect.pseudoElement==='::after');let opacity=Number(getComputedStyle(e,'::after').opacity);
  for(const a of moving){const {duration,delay}=a.effect.getTiming();a.pause();for(let step=0;step<=20;step++){a.currentTime=delay+duration*step/20;opacity=Math.min(opacity,Number(getComputedStyle(e,'::after').opacity))}}
  const style=getComputedStyle(e,'::after'),under=back(e),ink=rgba(style.color),a=light(over(ink,under,ink[3]*opacity)),b=light(under);
  return {tone:e.closest('.rmExpressArrival').dataset.rmTone||'',text:e.dataset.eta,shown:style.content.includes(e.dataset.eta),opacity,animated:moving.length,ratio:+((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2),ink:style.color};
 })});
(async()=>{let browser;const {server}=fixture;try{
 // Machine figée quelques secondes : l'échéance d'inactivité fermait une connexion dont la demande n'était pas encore lue (ECONNRESET).
 // Connexions gardées jusqu'à la fermeture du serveur, plus bas.
 server.keepAliveTimeout=0;
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const jobs=[[1440,900],[834,1112],[390,844]].flatMap(([width,height])=>['light','dark'].flatMap(theme=>[false,true].map(reduced=>async()=>{
  const {page,view,context,errors}=await open(browser,origin,width,height,theme,reduced),name=`${width} px ${theme}${reduced?' mouvement réduit':''}`;
  const phone=width===390,fiche='#rmExpress [data-reservation]',passage='#rmExpress [data-passage]';await page.evaluate(axeSource);
  await view.locator('.rmExpressArrival[data-rm-tone="late"] .cf-time[data-eta]').first().waitFor();const shown=await delays(page);
  assert.ok(shown.some(x=>x.tone==='late'&&x.shown&&/\d/.test(x.text)),name+' : délai de retard affiché');
  for(const x of shown.filter(x=>x.tone==='late'))assert.deepEqual([x.opacity,x.ratio>=4.5],[1,true],name+' : délai de retard au pire instant '+JSON.stringify(x));
  assert.ok(shown.filter(x=>x.tone==='late').every(x=>shown.every(y=>y.tone==='late'||y.ink!==x.ink)),name+' : couleur propre au retard');
  await watch(page,fiche);await choose(view,'214');
  if(reduced){
   assert.equal(await page.evaluate(()=>document.getAnimations().filter(a=>['cf-in','cf-sheet'].includes(a.animationName)).length),0,name+' : aucun déplacement');
   assert.deepEqual(await contrast(page,fiche),[],name);
  }else{
   await page.waitForFunction(()=>document.querySelectorAll('#rmExpress [data-booking] > .cf-in').length>1);
   const seen=await measured(page,name);
   assert.ok(seen.frames>3&&seen.opacity===1,name+' : images affichées '+JSON.stringify(seen));if(phone){assert.ok(seen.shift>0,name+' : glissement visible '+JSON.stringify(seen));assert.ok(seen.last<seen.shift,name+' : la fiche se met en place '+JSON.stringify(seen));}
   await phases(page,fiche,name,phone?['cf-in','cf-sheet']:['cf-in']);
  }
  if(phone){
   // Gestes et clavier de la fiche : réduire, agrandir, choisir une table.
   const handle=view.locator('.cf-handle'),opened=await handle.getAttribute('aria-expanded'),height=async()=>(await page.locator(fiche).boundingBox()).height,full=await height();
   assert.equal(opened,'true',name);await handle.tap();assert.equal(await handle.getAttribute('aria-expanded'),'false');await page.waitForTimeout(400);assert.ok(await height()<full,name+' : fiche réduite');
   await handle.focus();await page.keyboard.press('Enter');assert.equal(await handle.getAttribute('aria-expanded'),'true');assert.equal(await handle.evaluate(e=>document.activeElement===e),true,name+' : focus gardé sur la poignée');await page.waitForTimeout(400);
   await view.locator('[data-suggestions] button').first().tap();await page.waitForFunction(()=>document.activeElement?.dataset.action==='install');
  }
  if(phone){
   // Seconde fiche du téléphone qui glisse de la même façon.
   await watch(page,passage);await view.getByRole('button',{name:'Passage',exact:true}).evaluate(button=>button.click());await page.locator(passage).waitFor();
   if(reduced)assert.deepEqual(await contrast(page,passage),[],name+' passage');
   else{assert.equal((await measured(page,name+' passage')).opacity,1,name+' passage : première image');await phases(page,passage,name+' passage',['cf-sheet']);}
   await page.locator(passage+' [data-action="dismiss-sheet"]').click();await page.locator(passage).waitFor({state:'hidden'});
  }
  // Panneau de choix : installer le client fictif, ouvrir « Modifier », puis le type de client. Le voile s'installe, le panneau reste opaque.
  await choose(view,'214');await page.keyboard.press('1');await page.waitForFunction(()=>document.activeElement?.dataset.action==='install');await page.keyboard.press('Enter');
  const edit=view.locator('[data-action="edit-installed"]');await edit.waitFor();await edit.click();const picker='.v3-picker-backdrop';
  await watch(page,picker+' .v3-picker-panel');await view.locator('[data-edit-type]').click();await page.locator(picker).waitFor();
  assert.ok(await page.evaluate(()=>document.activeElement.closest('.v3-picker-panel')!==null),name+' : focus dans le panneau de choix');
  if(reduced)assert.deepEqual(await contrast(page,picker),[],name+' panneau de choix');
  else{
   const seen=await measured(page,name+' panneau de choix');assert.ok(seen.frames>3&&seen.opacity===1&&seen.shift>0,name+' panneau de choix : images affichées '+JSON.stringify(seen));
   assert.ok(seen.last<seen.shift,name+' panneau de choix : le panneau se met en place '+JSON.stringify(seen));
   await phases(page,picker,name+' panneau de choix',['cf-fade-bg','cf-sheet']);
   assert.deepEqual(await page.evaluate(()=>{const a=window.__in.find(x=>x.animationName==='cf-fade-bg'),alpha=at=>{a.currentTime=at;return Number(getComputedStyle(a.effect.target).backgroundColor.match(/[\d.]+/g)[3]??1)};const result=[alpha(0)===0,alpha(110)>0,alpha(220)>.5];a.finish();return result}),[true,true,true],name+' : le voile apparaît toujours progressivement');
  }
  await page.keyboard.press('Escape');await page.locator(picker).waitFor({state:'hidden'});await view.locator('[data-action="cancel-installed"]').click();
  // « Départ à vérifier », puis la notification de libération : même principe, par transition.
  const floor=view.locator('details[data-floor]');if(!await floor.evaluate(d=>d.open))await floor.locator('summary').click();
  const appear=async(panel,label)=>{
   await page.locator(panel).waitFor();assert.equal((await measured(page,name+label)).opacity,1,name+label+' : première image');
   // La transition dure 0,2 s : elle est relancée sur le même élément pour en mesurer chaque phase.
   await page.evaluate(panel=>{const box=document.querySelector(panel);box.style.transition='none';box.classList.remove('cf-show');void box.offsetWidth;box.style.transition='';box.classList.add('cf-show');void box.offsetWidth;for(const a of box.getAnimations())a.pause()},panel);
   const moving=await page.evaluate(panel=>document.querySelector(panel).getAnimations().some(a=>a.transitionProperty==='transform'),panel);assert.ok(moving,name+label+' : le déplacement est conservé');
   await phases(page,panel,name+label,['transform']);
  };
  // Un défilement ferme cette fiche, c'est voulu : amener d'abord la table au milieu de l'écran.
  const late=floor.locator('[data-state="departure"][data-cf-arm]').first();await late.evaluate(tile=>tile.scrollIntoView({block:'center',behavior:'instant'}));await page.waitForTimeout(300);
  await watch(page,'.cf-dep');await late.click();await appear('.cf-dep',' départ à vérifier');
  assert.ok(await page.evaluate(()=>document.activeElement.closest('.cf-dep')!==null),name+' : focus dans la fiche de départ');
  await watch(page,'.cf-rel');await page.locator('.cf-dep .cf-dep-free').click();await appear('.cf-rel',' notification');
  assert.equal(await page.locator('.cf-rel').getByRole('button',{name:'Annuler'}).isEnabled(),true);
  assert.deepEqual(errors,[]);await context.unrouteAll({behavior:'ignoreErrors'});await context.close();console.log('PASS Coup de feu lisible '+(reduced?'':'à chaque phase ')+name);
 })));
 await Promise.all(Array.from({length:4},async()=>{while(jobs.length)await jobs.shift()()}));
}catch(error){console.error(error);process.exitCode=1; // affichée d'abord : la fermeture ne doit pas la remplacer
}finally{
 // Un cas en échec laisse les autres pages en plein chargement : leurs routes sont arrêtées avant le navigateur.
 await Promise.all((browser?.contexts()??[]).map(context=>context.unrouteAll({behavior:'ignoreErrors'}).catch(()=>{})));
 await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}})().catch(error=>{console.error(error);process.exitCode=1});

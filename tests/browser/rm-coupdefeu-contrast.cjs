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
 await page.locator('button:visible').filter({hasText:/^\s*Mode Coup de feu/}).first().click();
 const view=page.locator('#rmExpress');await view.getByRole('button',{name:'Simuler un service'}).click();await view.getByText('Simulation · données fictives').waitFor();
 return {...v,view};
}
const choose=async(view,room)=>{await view.getByRole('searchbox').fill(room);await view.locator('[data-arrivals]').getByRole('button',{name:new RegExp('Ch. '+room)}).click();await view.locator('[data-booking] h2').filter({hasText:room}).waitFor();};
const contrast=(page,panel)=>page.evaluate(async panel=>(await window.axe.run('#rmExpress '+panel,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>v.id+' : '+v.nodes.map(n=>n.target+' '+(n.any[0]?.message||'')).join(' | ')),panel);
/** Images réellement affichées après une vraie ouverture : la plus faible opacité, ancêtres compris, et le plus grand décalage du panneau. */
const watch=(page,panel)=>page.evaluate(panel=>{const seen=window.__seen={frames:0,opacity:1,shift:0};const until=performance.now()+700;(function frame(){
 const box=document.querySelector('#rmExpress '+panel);if(box&&box.getClientRects().length){seen.frames++;let o=1;for(let e=box;e;e=e.parentElement)o*=Number(getComputedStyle(e).opacity);seen.opacity=Math.min(seen.opacity,o);const m=getComputedStyle(box).transform;if(m!=='none')seen.shift=Math.max(seen.shift,new DOMMatrix(m).m42)}
 if(performance.now()<until)requestAnimationFrame(frame);else seen.done=true})()},panel);
/** Rejoue ensemble, depuis leur début, les animations d'apparition que l'ouverture vient de lancer ; mesure chaque phase. */
async function phases(page,panel,name,expected){
 const names=await page.evaluate(panel=>{const box=document.querySelector('#rmExpress '+panel);
  window.__in=[box,...box.querySelectorAll('*')].flatMap(e=>e.getAnimations()).filter(a=>['cf-in','cf-sheet'].includes(a.animationName));for(const a of window.__in)a.pause();return window.__in.map(a=>a.animationName)},panel);
 for(const animation of expected)assert.ok(names.includes(animation),name+' : '+animation+' non trouvée dans '+names);
 const seen=[];
 for(const at of PHASES){
  const state=await page.evaluate(at=>window.__in.map(a=>{a.currentTime=at;const s=getComputedStyle(a.effect.target);return {name:a.animationName,opacity:Number(s.opacity),y:s.transform==='none'?0:new DOMMatrix(s.transform).m42,delay:a.effect.getTiming().delay}}),at);
  assert.ok(state.every(x=>x.opacity===1),name+' : opacité à '+at+' ms '+JSON.stringify(state.map(x=>[x.name,x.opacity])));
  assert.deepEqual(await contrast(page,panel),[],name+' à '+at+' ms');seen.push(state);
 }
 await page.evaluate(()=>{for(const a of window.__in)a.finish()});
 const rows=seen.map(state=>state.filter(x=>x.name==='cf-in')),sheet=seen.map(state=>state.find(x=>x.name==='cf-sheet'));
 assert.ok(seen.at(-1).every(x=>Math.abs(x.y)<.5),name+' : position finale');
 if(expected.includes('cf-in')){assert.ok(rows[0].every(x=>x.y===8),name+' : le déplacement est conservé');assert.ok(new Set(rows[0].map(x=>x.delay)).size>1&&rows[2].some((x,i)=>i&&x.y>rows[2][0].y),name+' : les lignes arrivent l’une après l’autre');}
 if(expected.includes('cf-sheet')){assert.equal(sheet[0].y,40,name+' : la fiche glisse toujours');assert.ok(sheet[2].y>0&&sheet[2].y<40,name+' : glissement progressif');}
}
(async()=>{let browser;const {server}=fixture;try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const jobs=[[1440,900],[834,1112],[390,844]].flatMap(([width,height])=>['light','dark'].flatMap(theme=>[false,true].map(reduced=>async()=>{
  const {page,view,context,errors}=await open(browser,origin,width,height,theme,reduced),name=`${width} px ${theme}${reduced?' mouvement réduit':''}`;
  const phone=width===390,fiche='[data-reservation]',passage='[data-passage]';await page.evaluate(axeSource);
  await watch(page,fiche);await choose(view,'214');
  if(reduced){
   assert.equal(await page.evaluate(()=>document.getAnimations().filter(a=>['cf-in','cf-sheet'].includes(a.animationName)).length),0,name+' : aucun déplacement');
   assert.deepEqual(await contrast(page,fiche),[],name);
  }else{
   await page.waitForFunction(()=>document.querySelectorAll('#rmExpress [data-booking] > .cf-in').length>1);
   await page.waitForFunction(()=>window.__seen.done);const seen=await page.evaluate(()=>window.__seen);
   assert.ok(seen.frames>3&&seen.opacity===1,name+' : images affichées '+JSON.stringify(seen));if(phone)assert.ok(seen.shift>0,name+' : glissement visible '+JSON.stringify(seen));
   await phases(page,fiche,name,phone?['cf-in','cf-sheet']:['cf-in']);
  }
  if(phone){
   // Gestes et clavier de la fiche : réduire, agrandir, choisir une table.
   const handle=view.locator('.cf-handle'),opened=await handle.getAttribute('aria-expanded'),height=async()=>(await view.locator(fiche).boundingBox()).height,full=await height();
   assert.equal(opened,'true',name);await handle.tap();assert.equal(await handle.getAttribute('aria-expanded'),'false');await page.waitForTimeout(400);assert.ok(await height()<full,name+' : fiche réduite');
   await handle.focus();await page.keyboard.press('Enter');assert.equal(await handle.getAttribute('aria-expanded'),'true');assert.equal(await handle.evaluate(e=>document.activeElement===e),true,name+' : focus gardé sur la poignée');await page.waitForTimeout(400);
   await view.locator('[data-suggestions] button').first().tap();await page.waitForFunction(()=>document.activeElement?.dataset.action==='install');
  }
  if(phone){
   // Seconde fiche du téléphone qui glisse de la même façon.
   await watch(page,passage);await view.getByRole('button',{name:'Passage',exact:true}).evaluate(button=>button.click());await view.locator(passage).waitFor();
   if(reduced)assert.deepEqual(await contrast(page,passage),[],name+' passage');
   else{await page.waitForFunction(()=>window.__seen.done);assert.equal(await page.evaluate(()=>window.__seen.opacity),1,name+' passage : première image');await phases(page,passage,name+' passage',['cf-sheet']);}
  }
  assert.deepEqual(errors,[]);await context.unrouteAll({behavior:'ignoreErrors'});await context.close();console.log('PASS Coup de feu lisible '+(reduced?'':'à chaque phase ')+name);
 })));
 await Promise.all(Array.from({length:3},async()=>{while(jobs.length)await jobs.shift()()}));
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}})().catch(error=>{console.error(error);process.exitCode=1});

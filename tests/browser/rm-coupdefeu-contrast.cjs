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
const contrast=page=>page.evaluate(async()=>(await window.axe.run('#rmExpress [data-reservation]',{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>v.id+' : '+v.nodes.map(n=>n.target+' '+(n.any[0]?.message||'')).join(' | ')));
(async()=>{let browser;const {server}=fixture;try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const jobs=[[1440,900],[834,1112],[390,844]].flatMap(([width,height])=>['light','dark'].flatMap(theme=>[false,true].map(reduced=>async()=>{
  const {page,view,context,errors}=await open(browser,origin,width,height,theme,reduced),name=`${width} px ${theme}${reduced?' mouvement réduit':''}`;
  await page.evaluate(axeSource);await choose(view,'214');
  if(reduced){
   assert.equal(await page.evaluate(()=>document.getAnimations().filter(a=>a.animationName==='cf-in').length),0,name+' : aucun déplacement');
   assert.deepEqual(await contrast(page),[],name);
  }else{
   await page.waitForFunction(()=>{const l=document.querySelectorAll('#rmExpress [data-booking] > .cf-in');return l.length>1});
   // Rejouer ces mêmes animations depuis leur début : la mesure ne dépend plus de la vitesse de la machine.
   const count=await page.evaluate(()=>{
    window.__in=[...document.querySelectorAll('#rmExpress .cf-in')].flatMap(e=>e.getAnimations({subtree:false})).filter(a=>a.animationName==='cf-in');
    for(const a of window.__in)a.pause();return window.__in.length});
   // Sur téléphone, le panneau entier a sa propre apparition (cf-sheet), distincte de celle des textes : elle est terminée
   // ici pour mesurer cf-in seule. Son fondu n'est donc pas couvert par ce test.
   await page.evaluate(()=>{for(const a of document.getAnimations())if(a.animationName==='cf-sheet')a.finish()});
   assert.ok(count>=3,name+' : animations trouvées '+count);const seen=[];
   for(const at of PHASES){
    const state=await page.evaluate(at=>window.__in.map(a=>{a.currentTime=at;const s=getComputedStyle(a.effect.target);return {opacity:Number(s.opacity),y:s.transform==='none'?0:new DOMMatrix(s.transform).m42,delay:a.effect.getTiming().delay}}),at);
    assert.ok(state.every(x=>x.opacity===1),name+' : opacité à '+at+' ms '+JSON.stringify(state.map(x=>x.opacity)));
    assert.deepEqual(await contrast(page),[],name+' à '+at+' ms');seen.push(state);
   }
   assert.ok(seen[0].every(x=>x.y===8),name+' : le déplacement est conservé');assert.ok(new Set(seen[0].map(x=>x.delay)).size>1,name+' : le décalage entre lignes est conservé');
   assert.ok(seen[2].some((x,i)=>i&&x.y>seen[2][0].y),name+' : les lignes arrivent l’une après l’autre');assert.ok(seen.at(-1).every(x=>Math.abs(x.y)<.5),name+' : position finale');
  }
  assert.deepEqual(errors,[]);await context.unrouteAll({behavior:'ignoreErrors'});await context.close();console.log('PASS Coup de feu lisible '+(reduced?'':'à chaque phase ')+name);
 })));
 await Promise.all(Array.from({length:3},async()=>{while(jobs.length)await jobs.shift()()}));
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}})().catch(error=>{console.error(error);process.exitCode=1});

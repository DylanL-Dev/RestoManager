'use strict';
// RM-PROMO-01 film 90 s — captures complémentaires du Live Floor en 4× (tablette 1280×800 → 5120×3200) :
// accéléré de la prévision (curseur réel de l'application), planning, alertes, mode sombre.
// Même harnais isolé que ../capture.cjs : Supabase simulé en mémoire, données fictives, aucun appel externe.
// Usage : node promo/rm-promo-01/film/capture.cjs [dossier]
const h=require('../harness.cjs'),path=require('node:path'),fs=require('node:fs');
const out=path.resolve(process.argv[2]||path.join(__dirname,'captures'));fs.mkdirSync(out,{recursive:true});
const SCALE=Number(process.env.FILM_SCALE||4),log=[],frames=[];
async function shot(p,name,wait=600){await p.waitForTimeout(wait);
 await p.evaluate(()=>{document.querySelectorAll('.rm-palette-hint').forEach(e=>e.remove());const s=document.querySelector('#rmLiveFloor')?.shadowRoot;s?.activeElement?.blur?.();document.activeElement?.blur?.();});
 await p.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});log.push(name);console.log('capture',name);}
const inFloor=(p,fn,arg)=>p.evaluate(([src,a])=>{const root=document.querySelector('#rmLiveFloor').shadowRoot;return new Function('root','a',src)(root,a);},[fn,arg]);
(async()=>{
 await h.start();let failed=false;
 try{
  h.reset();
  const ctx=await h.newContext({width:1280,height:800,touch:true,scale:SCALE});
  const p=await h.appPage(ctx);const f=p.locator('#rmLiveFloor');
  await f.locator('#srcBtn').filter({hasText:'synchronisé'}).waitFor({state:'attached'});
  await shot(p,'live-all',900);
  // Prévision : curseur réel #scrub (minutes depuis minuit), salle principale cadrée, de 19:50 à 21:20 par pas de 5 min.
  await f.locator('#rooms [data-room]').filter({hasText:'Salle principale'}).first().tap();await p.waitForTimeout(700);
  await shot(p,'live-sp',700);
  await f.locator('#mFore').tap();await f.locator('#timebar').waitFor();
  for(let t=1190;t<=1280;t+=5){
   await inFloor(p,"const s=root.querySelector('#scrub');s.value=a;s.dispatchEvent(new Event('input',{bubbles:true}));",t);
   const name='fc-'+String(Math.floor(t/60)).padStart(2,'0')+String(t%60).padStart(2,'0');
   await shot(p,name,450);
   frames.push({name,minutes:t,kpi:await inFloor(p,"return root.querySelector('#kpis')?.innerText.replace(/\\s+/g,' ').trim()",0)});
  }
  await inFloor(p,"root.querySelector('#mLive').click()",0);await p.waitForTimeout(400);
  await f.locator('#rooms [data-room]').filter({hasText:'Toutes'}).first().tap();await p.waitForTimeout(500);
  // Planning de la soirée.
  await inFloor(p,"root.querySelector('#vTl').click()",0);await shot(p,'planning',900);
  await inFloor(p,"root.querySelector('#vPlan').click()",0);await p.waitForTimeout(500);
  // Alertes du service (onglet du panneau).
  await inFloor(p,"root.querySelector('#drawerBtn').click()",0);await p.waitForTimeout(500);
  console.log('onglet',await inFloor(p,"const b=[...root.querySelectorAll('button')].find(x=>/^Alertes\\s*\\d/.test(x.textContent.trim())&&x.getClientRects().length);if(b)b.click();return b?b.textContent.trim():null",0));
  await shot(p,'alerts');
  await inFloor(p,"const b=[...root.querySelectorAll('button')].find(x=>x.textContent.trim()==='Masquer le panneau');b&&b.click()",0);await p.waitForTimeout(400);
  // Jour / nuit : même cadrage plein écran sur la salle principale.
  await f.locator('#zfull').tap();await f.locator('#fullExit').waitFor();
  await f.locator('select').first().selectOption({label:'Salle principale'});await shot(p,'light-full-sp',900);
  await f.locator('#fullExit').tap();await f.locator('#fullExit').waitFor({state:'hidden'});
  await f.locator('#themeBtn').tap();await shot(p,'dark-all',900);
  await f.locator('#zfull').tap();await f.locator('#fullExit').waitFor();
  await f.locator('select').first().selectOption({label:'Salle principale'});await shot(p,'dark-full-sp',900);
  await ctx.close();
 }catch(e){failed=true;console.error('ÉCHEC',e.message.split('\n')[0]);}
 finally{
  const report={captures:log,forecast:frames,erreursPage:h.errors,requetesExternesBloquees:h.external,ecrituresNonSimulees:h.state.writes};
  fs.writeFileSync(path.join(out,'film-capture-report.json'),JSON.stringify(report,null,1));
  console.log(JSON.stringify({captures:log.length,erreurs:h.errors,externes:h.external,ecritures:h.state.writes}));
  await h.stop();if(failed||h.errors.length||h.external.length||h.state.writes.length)process.exitCode=1;}
})();

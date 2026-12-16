'use strict';
// RM-PROMO-01 — captures fidèles à DEV, données fictives, Supabase simulé en mémoire.
// Usage : node promo/rm-promo-01/capture.cjs [dossier]   (défaut : promo/rm-promo-01/captures)
const h=require('./harness.cjs'),path=require('node:path'),fs=require('node:fs');
const out=path.resolve(process.argv[2]||path.join(__dirname,'captures'));fs.mkdirSync(out,{recursive:true});
const log=[];
// PROMO_SCALE agrandit la densité de pixels (ex. 1.667 pour le spot : tablette/PC ×2,5, téléphone ×3,3).
const K=Number(process.env.PROMO_SCALE||1);
async function clean(p){
 const later=p.getByRole('button',{name:'Plus tard',exact:true});
 for(const b of await later.all())if(await b.isVisible().catch(()=>false))await b.click({timeout:1500}).catch(()=>{});
 await p.evaluate(()=>{document.querySelectorAll('.rm-palette-hint').forEach(e=>e.remove());
 const host=document.querySelector('#rmLiveFloor');host?.shadowRoot?.activeElement?.blur?.();document.activeElement?.blur?.();});}
async function shot(p,name,{wait=650}={}){await p.waitForTimeout(wait);await clean(p);
 await p.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});log.push(name);console.log('capture',name);}
const T=(n)=>({name:new RegExp(n)});

async function publicBooking(){
 const ctx=await h.newContext({width:390,height:844,mobile:true,touch:true,scale:2*K});
 try{const p=await ctx.newPage();p.on('pageerror',e=>h.errors.push(e.message));
  await p.clock.setFixedTime(new Date(h.ops05.clock-3*3600e3));
  await p.goto(h.origin+'/reservation/?restaurant=le-jardin-demo');await p.locator('#party-4+label').waitFor();
  await p.locator('#party-4+label').tap();await shot(p,'pub-1-venue');
  await p.locator('input[name=time]:not(:disabled)').first().check();await p.locator('.rmPortalSelection').waitFor();
  await p.locator('.rmPortalSelection').scrollIntoViewIfNeeded();await shot(p,'pub-2-time');
  await p.getByRole('button',{name:'Continuer'}).click();
  for(const [label,value] of [[/Nom/i,'Garnier'],[/Prénom/i,'Claire']]){const f=p.getByLabel(label).first();if(await f.count()&&await f.isVisible())await f.fill(value);}
  await p.getByLabel('J’accepte les conditions').check();
  await p.getByRole('button',{name:'Vérifier mon exemple'}).click();
  await p.getByRole('button',{name:'Terminer la réservation fictive'}).click();
  await p.getByRole('heading',{name:'Votre exemple est prêt'}).waitFor();await p.evaluate(()=>scrollTo(0,0));await shot(p,'pub-3-done');
 }finally{await ctx.close();}
}

async function reception(){
 h.reset();
 const ctx=await h.newContext({width:1440,height:900,touch:false,scale:1.5*K});
 try{const p=await h.appPage(ctx,{role:'reception',hash:'#reservations'});
  await shot(p,'rec-1-list',{wait:1200});
  const search=p.getByPlaceholder('Client, chambre ou table').first();await search.fill('Garnier');await shot(p,'rec-2-found');
  const lf=await h.appPage(ctx,{role:'reception',hash:'#live-floor'});const f=lf.locator('#rmLiveFloor');
  await f.locator('#srcBtn').filter({hasText:'lecture seule'}).waitFor({state:'attached'});
  await f.getByRole('button',{name:/Consulter .*Mme Garnier/}).first().click();await shot(lf,'rec-3-readonly');
  if(await f.locator('[data-service],[data-service-booking]').count())throw Error('Réception ne doit pas placer');
 }finally{await ctx.close();}
}

async function tablet(){
 h.reset();
 const ctx=await h.newContext({width:1280,height:800,touch:true,scale:1.5*K});
 try{const p=await h.appPage(ctx);const f=p.locator('#rmLiveFloor'),x=p.locator('#rmExpress');
  await f.locator('#srcBtn').filter({hasText:'synchronisé'}).waitFor({state:'attached'});
  await shot(p,'tab-0-sync',{wait:900});
  await f.locator('#zfull').tap();await f.locator('#fullExit').waitFor();
  await f.locator('select').first().selectOption({index:0}).catch(()=>{});await shot(p,'tab-1-full',{wait:900});
  await f.locator('select').first().selectOption({label:'Salle principale'});await shot(p,'tab-2-room',{wait:900});
  await f.locator('#drawerBtn').tap();await shot(p,'tab-3-arrivals');
  await f.getByRole('button',{name:/Famille Arnaud/}).first().tap();await f.locator('[data-rec]').nth(1).waitFor();await shot(p,'tab-4-two');
  await f.locator('[data-rec]').nth(0).tap();await shot(p,'tab-5-pick1');
  // Changement d'avis avant installation : retour au plan, second choix.
  await x.getByRole('button',{name:'Retour au plan'}).tap();await f.locator('#fullExit').waitFor();
  if(!await f.locator('[data-rec]').count()){await f.locator('#drawerBtn').tap();await f.getByRole('button',{name:/Famille Arnaud/}).first().tap();}
  await f.locator('[data-rec]').nth(1).tap();await shot(p,'tab-6-pick2');
  await x.getByRole('button',{name:/^Installer Famille Arnaud en T8/}).tap();await x.getByText(/installation enregistrée en T8/).waitFor();await shot(p,'tab-7-installed',{wait:300});
  await x.getByRole('button',{name:'Retour au plan'}).tap();
  await f.locator('#drawerBtn').tap();await f.getByRole('button',{name:/6 pers.*T21 \+ T22/}).tap();
  await f.getByRole('button',{name:'Passage',exact:true}).last().tap();await x.getByRole('button',{name:'6 couverts',exact:true}).tap();
  await x.getByRole('button',{name:/^T21 \+ T22 *Fusion autorisée/}).first().tap();await shot(p,'tab-8-walkin');
  await x.getByRole('button',{name:'Installer 6 couverts en T21 + T22'}).tap();await x.getByText(/passage installé/).waitFor();await shot(p,'tab-9-walkdone',{wait:300});
  await x.getByRole('button',{name:'Retour au plan'}).tap();
  const hide=f.getByRole('button',{name:'Masquer le panneau',exact:true});if(await hide.isVisible())await hide.tap();
  await f.locator('select').first().selectOption({label:'Salle principale'});await p.waitForTimeout(500);
  await f.locator('select').first().selectOption({label:'Terrasse'});await shot(p,'tab-10-terrasse',{wait:900});
  await f.locator('select').first().selectOption({label:'Salle principale'});await p.waitForTimeout(700);
  await f.getByRole('button',{name:/^T4 · .*Départ à vérifier/}).press('Enter');await shot(p,'tab-11-t4');
  await f.getByRole('button',{name:'Gérer l’installation'}).tap();
  await x.getByRole('button',{name:'Libérer la table',exact:true}).tap();await shot(p,'tab-12-confirm');
  await p.getByRole('alertdialog',{name:'Libérer la table'}).getByRole('button',{name:'Libérer',exact:true}).tap();
  await x.getByText('T4 libérée.',{exact:true}).waitFor();
  await x.getByRole('button',{name:'Retour au plan'}).tap();await f.getByRole('button',{name:/^T4 · .*Libre/}).waitFor();await shot(p,'tab-13-free',{wait:900});
  if(!await p.evaluate(()=>!!document.fullscreenElement))throw Error('Le plein écran devait être conservé');
 }finally{await ctx.close();}
}

async function phone(){
 h.reset();
 const ctx=await h.newContext({width:390,height:844,mobile:true,touch:true,scale:2*K,fullscreen:false});
 try{const p=await h.appPage(ctx);const f=p.locator('#rmLiveFloor');
  await f.locator('#srcBtn').filter({hasText:'synchronisé'}).waitFor({state:'attached'});
  await f.locator('#zfull').tap();await f.locator('#fullExit').waitFor();await shot(p,'ph-1-full',{wait:900});
  if(await f.locator('#fullDisposition').isVisible())throw Error('Pas d’édition du plan sur mobile');
  await f.locator('#fullList').tap();await f.getByRole('button',{name:'Masquer le panneau',exact:true}).waitFor();await shot(p,'ph-2-arrivals');
  await f.getByRole('button',{name:'Masquer le panneau',exact:true}).tap();
  await f.getByRole('button',{name:/^T2 · /}).first().tap();await shot(p,'ph-3-table');
 }finally{await ctx.close();}
}

async function desktop(){
 h.reset();
 const ctx=await h.newContext({width:1440,height:900,touch:false,scale:1.5*K});
 try{const p=await h.appPage(ctx);const f=p.locator('#rmLiveFloor');
  p.on('dialog',d=>d.dismiss());
  await f.locator('#srcBtn').filter({hasText:'synchronisé'}).waitFor({state:'attached'});
  await f.locator('#zfull').click();await f.locator('#fullDisposition').click();await f.locator('#floorStatus').filter({hasText:/Brouillon/}).waitFor();
  await shot(p,'pc-1-edit',{wait:900});
  const w=f.locator('[data-rmw]').first();await w.fill('13');await w.press('Tab');
  await f.locator('#floorStatus').filter({hasText:/enregistré/}).waitFor({timeout:8000});
  await f.locator('#floorStatus').evaluate(e=>e.scrollIntoView({block:'center'}));await shot(p,'pc-2-draft');
  for(const n of ['Léa','Hugo','Inès']){await f.getByPlaceholder('Prénom du serveur').fill(n);await f.getByRole('button',{name:'Ajouter',exact:true}).click();}
  await f.getByRole('button',{name:/Répartir la salle entre les 3 rangs/}).click();await shot(p,'pc-3-team',{wait:900});
  await f.locator('[data-floor-action="publish"]').click();await f.getByRole('button',{name:'Confirmer la publication'}).waitFor();await shot(p,'pc-4-publish');
  await f.getByRole('button',{name:'Confirmer la publication'}).click();await f.locator('#floorStatus').filter({hasText:/Publié v1/}).waitFor({timeout:8000});
  await f.locator('#floorStatus').evaluate(e=>e.scrollIntoView({block:'center'}));await shot(p,'pc-5-published');
  await f.locator('#fullService').click();await f.locator('#fullExit').click();await f.locator('#fullExit').waitFor({state:'hidden'});
  await f.getByRole('button',{name:'Rangs',exact:true}).first().click().catch(()=>{});await shot(p,'pc-6-ranks',{wait:900});
  await f.locator('[data-nav="rush"]').click();await p.locator('#rmExpress').waitFor();await shot(p,'pc-7-coupdefeu',{wait:900});
  await p.goBack();await f.waitFor();await f.locator('[data-nav="quit"]').click();await f.waitFor({state:'hidden'});
  await p.locator('.sidebar a[href="#tables"]').first().click().catch(()=>{});await shot(p,'pc-8-complet',{wait:1200});
 }finally{await ctx.close();}
}

(async()=>{
 await h.start();let failed=false;
 try{for(const run of [publicBooking,reception,tablet,phone,desktop]){
   try{await run();}catch(e){failed=true;console.error('ÉCHEC',run.name,e.message.split('\n')[0]);}}
 }finally{
  const report={captures:log,erreursPage:h.errors,requetesExternesBloquees:h.external,ecrituresNonSimulees:h.state.writes};
  fs.writeFileSync(path.join(out,'capture-report.json'),JSON.stringify(report,null,1));console.log(JSON.stringify(report));
  await h.stop();if(failed||h.errors.length||h.external.length||h.state.writes.length)process.exitCode=1;}
})();

'use strict';
// #173 lot 2 — écran Gestion « Carte du jour » dans un vrai navigateur, sur la vraie chaîne GoTrue + PostgREST + PostgreSQL 17.
// RIEN n'est simulé côté service. Le banc peut seulement couper ou retenir une vraie réponse (perte de réseau).
// RM_MENU_UI_PART=i/n répartit les scénarios ; RM_MENU_UI_ONLY=texte en choisit ; RM_MENU_SHOTS=dossier garde des images ; CHROMIUM_PATH désigne le navigateur.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {start,dish,NOON,randomUUID,lit,rid,root}=require('./rm-daily-menu-bench.cjs');
const axe=fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const D={mon:'2027-01-11',wed:'2027-01-13',thu:'2027-01-14',fri:'2027-01-15',sat:'2027-01-16',sun:'2027-01-17'};
const MENU=()=>[dish('Velouté de potimarron',{kind:'starter',priceCents:850,allergens:['milk','nuts'],desc:'Éclats de noisette'}),dish('Lieu noir au beurre blanc',{priceCents:1850,allergens:['fish','milk'],desc:'Fenouil confit'}),dish('Volaille rôtie au thym',{priceCents:1700}),dish('Oranges à la cannelle',{kind:'dessert',priceCents:700,allergens:[]})];
const ALT=()=>[dish('Épaule d’agneau confite',{priceCents:2600}),dish('Moelleux au chocolat',{kind:'dessert',allergens:['eggs','gluten']})];
const scenarios=[],scenario=(name,run)=>scenarios.push({name,run});
let b,browser;const problems=[];
// Tout ce que la carte ne doit jamais toucher.
const OUTSIDE=['public.reservations','public.reservation_tables','public.restaurant_hours','public.service_closures','public.staff_profiles','public.restaurants','private.rm015_settings'];
const fingerprint=async()=>{const r={};for(const t of OUTSIDE)r[t]=await b.db.ok(`select count(*)||':'||coalesce(md5(string_agg(t::text,'|' order by t::text)),'-') from ${t} t`);return JSON.stringify(r)};
const MENU_TABLES=['plans','slots','overrides','generations','dish_states','operations','audit','dishes'];
const menuPrint=async()=>b.db.admin('select '+MENU_TABLES.map(t=>`(select count(*)||':'||coalesce(md5(string_agg(t::text,'|' order by t::text)),'-') from private.rm_menu_${t} t)`).join("||'/'||"));
const count=async t=>Number(await b.db.admin('select count(*) from private.rm_menu_'+t));
const sent=action=>b.calls.filter(c=>c.p_action===action);
const slot=async(who,date,service)=>(await b.good(who,'state',{from:date,to:date})).services.find(s=>s.service===service);

async function open(who='a',{width=1280,height=900,query='',context,theme='light',expect='.rmdm-title',...options}={}){
 const own=context??await browser.newContext({viewport:{width,height},locale:'fr-FR',timezoneId:'America/New_York',...options});   // appareil volontairement dans un autre fuseau
 const page=await own.newPage();page.on('pageerror',e=>problems.push(String(e)));page.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource|net::ERR/.test(m.text()))problems.push(m.text())});
 await page.goto(b.url+`?compte=${who}&theme=${theme}${query}`);await page.setDefaultTimeout(8000);await page.waitForFunction(()=>document.body.dataset.loaded==='oui');
 if(!await page.evaluate(()=>document.body.dataset.ready)){await page.fill('#benchPass',b.password);await page.click('#benchLogin button')}
 await page.waitForFunction(()=>document.body.dataset.ready==='oui');if(expect)await page.waitForSelector(expect);if(expect==='.rmdm-title')await page.waitForSelector('.rmdm-now,.rmdm-problem');
 return Object.assign(page,{own,done:()=>own.close(),btn:(name,scope='.rmdm')=>page.locator(scope).getByRole('button',{name,exact:typeof name==='string'}),dlg:page.locator('dialog.rmdm-dlg'),toast:page.locator('.rmdm-toast'),note:page.locator('.rmdm-notice'),cell:(d,s)=>page.locator(`[data-cell="${d}|${s}"]`)});
}
const text=l=>l.innerText().then(t=>t.replace(/\s+/g,' ').trim());
// Attend que le texte voulu soit affiché ; échoue avec le dernier texte vu.
const has=async(locator,re)=>{await locator.first().waitFor();const end=Date.now()+8000;let t='';for(;;){t=await text(locator.first()).catch(()=>t);if(re.test(t))return t;if(Date.now()>end)assert.match(t,re);await new Promise(r=>setTimeout(r,50))}};
const quick=async(page,kind,line)=>{await page.btn(kind,'.rmdm-quick').click();await page.fill('.rmdm-quick input',line);await page.keyboard.press('Enter');await page.locator('.rmdm-dish').last().waitFor()};
const settle=page=>page.waitForFunction(()=>!document.querySelector('.rmdm')?.hasAttribute('aria-busy'));
const shot=async(page,name)=>{if(process.env.RM_MENU_SHOTS)await page.screenshot({path:path.join(process.env.RM_MENU_SHOTS,name+'.png'),fullPage:false})};

scenario('saisie complète : trois plats, allergènes, période, aperçu puis publication',async()=>{
 const p=await open();await has(p.locator('.rmdm-plans-box'),/Aucune suggestion/);
 await p.btn('Nouvelle suggestion').click();await p.locator('.rmdm-title:focus').waitFor();
 await quick(p,'Entrée','Velouté de potimarron 8,50');await quick(p,'Plat','Lieu noir au beurre blanc 18,50');await quick(p,'Dessert','Oranges à la cannelle');
 assert.equal(await p.locator('.rmdm-dish').count(),3);await has(p.locator('.rmdm-missing'),/3 plats sans allergènes/);
 const lieu=p.locator('.rmdm-dish').nth(1);await lieu.getByRole('button',{name:'Renseigner les allergènes'}).click();
 await p.dlg.getByLabel('Poissons').check();await p.dlg.getByLabel('Lait').check();await p.dlg.getByRole('button',{name:'Enregistrer'}).click();await has(lieu,/Contient : poissons, lait/);
 await p.btn('Du… au…').click();await p.btn('Jusqu’à dimanche').click();assert.equal(await p.inputValue('#rmdm-to'),D.sun);
 await has(p.locator('.rmdm-when'),/Du jeudi 14 au dimanche 17 janvier inclus\..*8 services ouverts/);
 await p.btn('Publier').click();await has(p.dlg,/S’affichera à 8 services/);assert.equal(await count('slots'),0,'rien de publié avant la confirmation');await shot(p,'apercu-publication');
 await p.btn('Publier','dialog').click();await has(p.toast,/Publiée/);await has(p.locator('.rmdm-now'),/Ce midi, jeudi 14 janvier.*Velouté de potimarron/);
 const s=await slot('a',D.sun,'dinner');assert.deepEqual(s.items.map(i=>[i.kind,i.name,i.priceCents,i.allergens]),[['starter','Velouté de potimarron',850,null],['main','Lieu noir au beurre blanc',1850,['fish','milk']],['dessert','Oranges à la cannelle',null,null]]);
 assert.equal(sent('save_draft').length,1);assert.equal(sent('publish').length,1);
 await has(p.locator('.rmdm-plan').first(),/En ligne.*Du jeudi 14 au dimanche 17 janvier inclus.*Encore 8 services/);await shot(p,'accueil');await p.done();
});
scenario('aujourd’hui seul : bornes d’un jour, brouillon invisible, puis repris',async()=>{
 const p=await open();await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');
 await p.btn('Enregistrer en brouillon').click();await has(p.toast,/Brouillon enregistré, non visible/);assert.equal(await count('slots'),0);
 const card=p.locator('.rmdm-plan').first();await has(card,/Brouillon.*Jeudi 14 janvier.*Bavette/);assert.equal(await card.getByRole('button',{name:/Supprimer/}).count(),0,'aucune suppression sans action serveur');
 await card.getByRole('button',{name:/Modifier/}).click();assert.equal(await p.inputValue('.rmdm-dish [data-f=name]'),'Bavette');assert.equal(await p.inputValue('.rmdm-dish [data-f=price]'),'19');
 await p.btn('Publier').click();await has(p.dlg,/2 services/);await p.btn('Publier','dialog').click();await has(p.toast,/Publiée/);
 assert.equal(sent('save_draft').length,1,'brouillon inchangé : pas réenregistré');assert.equal((await slot('a',D.thu,'lunch')).items[0].name,'Bavette');assert.equal((await slot('a',D.fri,'lunch')).source,null);await p.done();
});
scenario('identité : prix seul garde plat et « épuisé » ; plat remplacé repart de zéro et sans allergènes',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const before=await slot('a',D.thu,'lunch'),lieu=before.items[1];
 const p=await open(),row=()=>p.locator(`.rmdm-now [data-dish="${lieu.id}"]`);await row().getByRole('button',{name:/Marquer épuisé/}).click();await has(row(),/Remettre/);
 await p.locator('.rmdm-plan').first().getByRole('button',{name:/Modifier/}).click();await p.locator('.rmdm-dish').first().waitFor();
 const d=n=>p.locator('.rmdm-dish').nth(n);await d(1).locator('[data-f=price]').fill('21');
 await p.btn('Publier').click();await has(p.dlg,/reste épuisé/i);await p.btn('Publier','dialog').click();await has(p.toast,/Publiée/);
 let s=await slot('a',D.thu,'lunch');assert.deepEqual([s.items[1].id,s.items[1].priceCents,s.items[1].state,s.items[1].allergens],[lieu.id,2100,'out',['fish','milk']]);
 await p.locator('.rmdm-plan').first().getByRole('button',{name:/Modifier/}).click();await p.locator('.rmdm-dish').first().waitFor();
 await d(1).locator('[data-f=name]').fill('Dorade grillée');await has(d(1),/Allergènes à reconfirmer/);await shot(p,'allergenes-a-reconfirmer');
 await d(1).getByRole('button',{name:/reconfirmer/}).click();assert.equal(await p.dlg.locator('input:checked').count(),0,'aucune case précochée');await has(p.dlg,/Avant la modification.*poissons/);await p.btn('Annuler','dialog').click();
 await p.btn('Publier').click();await has(p.dlg,/épuisé.*remis à zéro/i);await p.btn('Publier','dialog').click();await has(p.toast,/Publiée/);
 s=await slot('a',D.thu,'lunch');assert.equal(s.items[1].name,'Dorade grillée');assert.notEqual(s.items[1].id,lieu.id);assert.equal(s.items[1].allergens,null);assert.equal(s.items[1].state,'available');await p.done();
});
scenario('période déplacée : retrait, exception conservée et prolongation dans le même aperçu',async()=>{
 const plan=await b.plan('a','2027-01-18','2027-01-22',MENU()),g=await slot('a','2027-01-18','dinner');
 await b.good('a','set_override',{operation:randomUUID(),date:'2027-01-18',targets:[{service:'dinner',contentRev:g.contentRev}],mode:'menu',items:ALT()});
 const p=await open();await p.locator(`[data-plan-card="${plan.id}"]`).getByRole('button',{name:/Modifier/}).click();await p.locator('#rmdm-from').waitFor();
 await p.fill('#rmdm-from','2027-01-20');await p.fill('#rmdm-to','2027-01-25');await settle(p);await has(p.locator('.rmdm-when'),/Ne s’affichera plus : Lundi 18 janvier : midi ; Mardi 19 janvier : midi et soir/);
 await p.btn('Publier').click();const t=await has(p.dlg,/suggestion retirée, exception conservée/i);await shot(p,'exception-conservee');
 assert.match(t,/S’affichera à 12 services/);assert.match(t,/Lundi 18 janvier : midi/);assert.match(t,/Mardi 19 janvier : midi et soir/);assert.match(t,/lundi 18 janvier soir/i);
 await p.btn('Publier','dialog').click();await has(p.toast,/Publiée.*exception conservée.*lundi 18 janvier soir/i);
 const s=(await b.good('a','state',{from:'2027-01-18',to:'2027-01-25'})).services,at=(d,x)=>s.find(e=>e.date===d&&e.service===x);
 assert.equal(at('2027-01-18','dinner').source,'menu');assert.equal(at('2027-01-18','dinner').planId,null);assert.equal(at('2027-01-18','dinner').items[0].name,'Épaule d’agneau confite');
 for(const [d,x] of [['2027-01-18','lunch'],['2027-01-19','lunch'],['2027-01-19','dinner']])assert.equal(at(d,x).source,null);for(const d of ['2027-01-20','2027-01-23','2027-01-25'])assert.equal(at(d,'dinner').planId,plan.id);await p.done();
});
scenario('depuis l’aperçu : masquer ou ouvrir l’exception conservée, puis aperçu refait à la demande',async()=>{
 const plan=await b.plan('a','2027-01-18','2027-01-22',MENU());for(const [d,x] of [['2027-01-18','dinner'],['2027-01-19','lunch']]){const g=await slot('a',d,x);await b.good('a','set_override',{operation:randomUUID(),date:d,targets:[{service:x,contentRev:g.contentRev}],mode:'menu',items:ALT()})}
 const p=await open();await p.locator(`[data-plan-card="${plan.id}"]`).getByRole('button',{name:/Modifier/}).click();await p.fill('#rmdm-from','2027-01-20');await settle(p);await p.btn('Publier').click();
 await p.dlg.getByRole('button',{name:'Masquer : lundi 18 janvier soir'}).click();await has(p.dlg,/lundi 18 janvier soir est masqué/i);assert.equal((await slot('a','2027-01-18','dinner')).source,'hidden');assert.equal(sent('preview').length,1,'pas d’aperçu refait tout seul');assert.equal(sent('publish').length,0);
 await p.btn('Refaire l’aperçu','dialog').click();await has(p.dlg,/masquage conservé/i);await p.dlg.getByRole('button',{name:'Modifier : mardi 19 janvier midi'}).click();
 await has(p.locator('.rmdm-title'),/Menu différent, mardi 19 janvier midi/);await has(p.toast,/brouillon.*rien n’est publié/i);assert.equal(await p.inputValue('.rmdm-dish [data-f=name]'),'Épaule d’agneau confite');assert.equal(sent('publish').length,0);await p.done();
});
scenario('borne franchie pendant l’aperçu : refus, zéro écriture, aucun nouvel essai automatique',async()=>{
 await b.db.clock('2027-01-14T14:58:00Z');const p=await open();await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');
 await p.btn('Publier').click();await has(p.dlg,/2 services/);const print=await menuPrint();
 await b.db.clock('2027-01-14T15:01:00Z');await p.btn('Publier','dialog').click();await has(p.dlg,/a changé.*Rien n’a été écrit/i);await shot(p,'apercu-perime');
 assert.equal(await menuPrint(),print,'zéro écriture');const n=b.calls.length;await p.waitForTimeout(1500);assert.equal(b.calls.length,n,'aucun essai automatique');assert.equal(await p.btn('Publier','dialog').count(),0);
 await p.btn('Refaire l’aperçu','dialog').click();await has(p.dlg,/1 service/);await p.btn('Publier','dialog').click();await has(p.toast,/Publiée/);assert.equal(sent('publish').length,2);assert.equal((await slot('a',D.thu,'dinner')).items[0].name,'Bavette');await p.done();
});
scenario('aperçu de plus de dix minutes : refusé, à refaire',async()=>{
 const p=await open();await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');await p.btn('Publier').click();await p.dlg.waitFor();
 await b.db.clock('2027-01-14T11:21:00Z');await p.btn('Publier','dialog').click();await has(p.dlg,/aperçu n’est plus valable/i);assert.equal(await count('slots'),0);await p.keyboard.press('Escape');assert.equal(await p.inputValue('.rmdm-dish [data-f=name]'),'Bavette','la saisie reste');await p.done();
});
scenario('fermé, terminé et déjà prévu : trois motifs distincts, brouillon conservé',async()=>{
 const p=await open();
 const week=await b.db.ok(`select weekly_schedule from public.restaurant_hours where restaurant_id=${lit(rid(1))}`);
 try{
  await b.db.ok(`update public.restaurant_hours set weekly_schedule=jsonb_set(jsonb_set(weekly_schedule,'{sunday,lunch,enabled}','false'),'{sunday,dinner,enabled}','false') where restaurant_id=${lit(rid(1))}`);
  await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');await p.btn('Du… au…').click();await p.fill('#rmdm-from',D.sun);await p.fill('#rmdm-to',D.sun);await settle(p);await has(p.locator('.rmdm-when'),/Aucun service ouvert/);
  await p.btn('Publier').click();await has(p.locator('.rmdm-problem'),/fermé sur toute cette période.*brouillon est conservé/i);assert.equal(await count('plans'),1);assert.equal(await count('slots'),0);await shot(p,'ferme');
  await b.db.clock('2027-01-14T22:30:00Z');await p.fill('#rmdm-from',D.thu);await p.fill('#rmdm-to',D.thu);await settle(p);await p.btn('Publier').click();await has(p.locator('.rmdm-problem'),/déjà terminés/);
  await b.db.clock(NOON);await b.plan('a',D.thu,D.thu,MENU());await p.btn('Publier').click();await has(p.locator('.rmdm-problem'),/ont déjà une suggestion/);assert.equal(await count('plans'),2,'un seul brouillon, mis à jour');
  await p.locator('.rmdm-over').getByLabel(/Remplacer/).check();await p.btn('Publier').click();await has(p.dlg,/Remplace la suggestion déjà prévue.*Jeudi 14 janvier : midi et soir/);await p.btn('Publier','dialog').click();await has(p.toast,/Publiée/);assert.equal((await slot('a',D.thu,'lunch')).items[0].name,'Bavette');
 }finally{await b.db.ok(`update public.restaurant_hours set weekly_schedule=${lit(week)}::jsonb where restaurant_id=${lit(rid(1))}`)}
 await p.done();
});
scenario('exceptions : autre menu ce midi, masquer ce soir, toute la journée, retour au menu général',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open();await p.btn('Autre menu ce midi').click();await has(p.locator('.rmdm-title'),/Menu différent, jeudi 14 janvier midi/);assert.equal(await p.locator('.rmdm-dish').count(),4);
 await p.locator('.rmdm-dish').first().getByRole('button',{name:/Supprimer/}).click();await p.btn('Publier').click();await has(p.toast,/jeudi 14 janvier midi/);
 let s=await slot('a',D.thu,'lunch');assert.equal(s.source,'menu');assert.equal(s.items.length,3);assert.equal((await slot('a',D.thu,'dinner')).source,'plan');await has(p.cell(D.thu,'lunch'),/Autre menu/);
 await p.cell(D.thu,'dinner').click();await has(p.dlg,/Jeudi 14 janvier, soir/);await p.dlg.getByRole('button',{name:/^Masquer/}).click();await has(p.toast,/Masqué/);assert.equal((await slot('a',D.thu,'dinner')).source,'hidden');assert.equal((await slot('a',D.fri,'dinner')).source,'plan');
 await p.cell(D.thu,'lunch').click();await p.dlg.getByRole('button',{name:/Revenir au menu général/}).click();await has(p.dlg,/jeudi 14 janvier midi : le menu différent.*effacé/i);await p.btn('Revenir au menu général : jeudi 14 janvier midi','dialog').click();await has(p.toast,/retour au menu général/);assert.equal((await slot('a',D.thu,'lunch')).source,'plan');
 await p.cell(D.fri,'lunch').click();await p.btn('Tout vendredi 15 janvier','dialog').click();await p.dlg.getByRole('button',{name:/autre menu/}).click();await has(p.locator('.rmdm-title'),/Menu différent, vendredi 15 janvier/);while(await p.locator('.rmdm-dish').count()>1)await p.locator('.rmdm-dish').first().getByRole('button',{name:/Supprimer/}).click();
 await p.btn('Publier').click();await has(p.toast,/tout vendredi 15 janvier/);const f=(await b.good('a','state',{from:D.fri,to:D.fri})).services;assert.deepEqual(f.map(x=>[x.source,x.items.length]),[['menu',1],['menu',1]]);await p.done();
});
scenario('épuisé, retiré du service, remis, annulé ; tout épuisé n’affiche plus rien',async()=>{
 await b.plan('a',D.mon,D.sun,MENU().slice(0,2));const p=await open(),row=n=>p.locator('.rmdm-now .rmdm-row').nth(n);
 await row(0).getByRole('button',{name:/Marquer épuisé/}).click();await has(row(0),/épuisé/);await has(p.toast,/épuisé/);await p.btn('Annuler','.rmdm-toast').click();await has(row(0),/Marquer épuisé/);assert.equal((await slot('a',D.thu,'lunch')).items[0].state,'available');
 for(const n of [0,1]){await row(n).getByRole('button',{name:/Marquer épuisé/}).click();await row(n).getByRole('button',{name:/Remettre/}).waitFor()}
 await has(p.locator('.rmdm-now'),/Tout est épuisé/);await has(p.cell(D.thu,'lunch'),/Tout épuisé/);
 await row(1).getByRole('button',{name:/Le retirer/}).click();await has(row(1),/Retiré de ce service/);assert.deepEqual((await slot('a',D.thu,'lunch')).items.map(i=>i.state),['out','gone']);assert.deepEqual((await slot('a',D.thu,'dinner')).items.map(i=>i.state),['available','available']);
 await row(1).getByRole('button',{name:/Remettre/}).click();await has(row(1),/Marquer épuisé/);await p.done();
});
scenario('retrait : garder le menu différent, ou retirer seulement ce qui est attaché à cette suggestion',async()=>{
 const one=await b.plan('a',D.mon,D.sun,MENU()),two=await b.plan('a','2027-01-18','2027-01-20',MENU());
 const exception=async(d,x)=>{const g=await slot('a',d,x);await b.good('a','set_override',{operation:randomUUID(),date:d,targets:[{service:x,contentRev:g.contentRev}],mode:'menu',items:ALT()})};
 await exception(D.fri,'dinner');await exception('2027-01-19','dinner');await exception('2027-01-25','lunch');
 const p=await open(),retire=async id=>{await p.locator(`[data-plan-card="${id}"]`).getByRole('button',{name:/Retirer/}).click();await p.dlg.waitFor()};
 await retire(one.id);await has(p.dlg,/Retirer cette suggestion.*Vendredi 15 janvier : midi/);await p.dlg.getByLabel(/Garder le menu différent/).check();await has(p.dlg,/exception conservée/i);await shot(p,'retrait');await p.btn('Retirer','dialog').click();await has(p.toast,/retirée/i);
 assert.equal((await slot('a',D.fri,'dinner')).source,'menu');assert.equal((await slot('a',D.thu,'lunch')).source,null);
 await retire(two.id);assert.equal(await p.dlg.getByLabel(/Garder le menu différent/).isChecked(),false);await p.btn('Retirer','dialog').click();await p.locator(`[data-plan-card="${two.id}"]`).getByText('Retirée').waitFor();
 assert.equal((await slot('a','2027-01-19','dinner')).source,null);assert.equal((await slot('a','2027-01-25','lunch')).source,'menu','exception sans lien : intacte');assert.equal((await slot('a',D.fri,'dinner')).source,'menu');await p.done();
});
scenario('nuit : la veille encore ouverte passe seule ; close, le menu du jour prend dès minuit',async()=>{
 const week=await b.db.ok(`select weekly_schedule from public.restaurant_hours where restaurant_id=${lit(rid(1))}`);
 try{
  await b.db.ok(`update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,'{thursday,dinner,end}','"23:30"') where restaurant_id=${lit(rid(1))}`);await b.plan('a',D.fri,D.fri,MENU());await b.db.clock('2027-01-14T23:20:00Z');
  const p=await open();await has(p.locator('.rmdm-now'),/Ce soir, jeudi 14 janvier.*Rien à proposer/);assert.doesNotMatch(await text(p.locator('.rmdm-now')),/Velouté/);
  await b.db.ok(`update public.restaurant_hours set weekly_schedule=jsonb_set(weekly_schedule,'{thursday,dinner,enabled}','false') where restaurant_id=${lit(rid(1))}`);await p.reload();await p.waitForSelector('.rmdm-now');await has(p.locator('.rmdm-now'),/Ce midi, vendredi 15 janvier.*Velouté/);await p.done();
 }finally{await b.db.ok(`update public.restaurant_hours set weekly_schedule=${lit(week)}::jsonb where restaurant_id=${lit(rid(1))}`)}
});
scenario('réponse perdue après écriture : vérifiée après rechargement, une seule création',async()=>{
 const p=await open();await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');b.gate(c=>c.p_action==='save_draft'?'after':null);
 await p.btn('Enregistrer en brouillon').click();await has(p.note,/pas été confirmé/);assert.equal(await count('plans'),1);b.gate(null);
 const n=sent('save_draft').length;await p.reload();await has(p.note,/pas été confirmé/);await p.waitForTimeout(500);assert.equal(sent('save_draft').length,n,'rien de rejoué au chargement');await shot(p,'envoi-non-confirme');
 await p.btn('Vérifier maintenant').click();await has(p.toast,/Envoi confirmé/);assert.equal(await p.note.count(),0);assert.equal(await count('plans'),1);assert.equal(sent('save_draft').length,n,'vérifié sans rien renvoyer');
 // Chromium renvoie de lui-même une requête dont la connexion est coupée : l’opération reste la même partout.
 assert.equal(new Set(sent('save_draft').map(c=>c.p_payload.operation)).size,1);await p.done();
});
scenario('envoi de plus de 30 jours : jamais rejoué',async()=>{
 const p=await open();await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');b.gate(c=>c.p_action==='save_draft'?'after':null);await p.btn('Enregistrer en brouillon').click();await has(p.note,/pas été confirmé/);b.gate(null);
 await b.db.clock('2027-02-14T11:10:00Z');await b.plan('a','2027-02-14','2027-02-14',MENU());assert.equal(await count('plans'),2);assert.equal(Number(await b.db.admin(`select count(*) from private.rm_menu_operations where action='save_draft'`)),1,'le serveur a bien oublié l’ancienne opération');
 const n=sent('save_draft').length;await p.reload();await has(p.note,/trop ancien/i);assert.equal(await p.btn('Vérifier maintenant').count(),0);await p.waitForTimeout(500);assert.equal(sent('save_draft').length,n);assert.equal(await count('plans'),2);
 await p.btn('Compris').click();await p.note.waitFor({state:'detached'});assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('rm-daily-menu')).length),0);await p.done();
});
scenario('écriture réussie puis relecture impossible : dit enregistré, jamais « rien n’a été écrit »',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open();let cut=false;b.gate(c=>{if(c.p_action==='set_dish')cut=true;return cut&&['state','plans'].includes(c.p_action)?'before':null});
 await p.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}).click();await has(p.locator('.rmdm-problem'),/enregistré.*pas pu être relu/i);assert.equal((await slot('a',D.thu,'lunch')).items[0].state,'out');b.gate(null);
 await p.btn('Réessayer').click();await has(p.locator('.rmdm-now .rmdm-row').first(),/Remettre/);const n=sent('set_dish').length;assert.equal(n,1);
 await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette');b.gate(c=>['state','plans'].includes(c.p_action)?'before':null);await p.btn('Enregistrer en brouillon').click();await has(p.locator('.rmdm-problem'),/enregistré.*pas pu être relu/i);b.gate(null);await p.btn('Réessayer').click();await has(p.locator('.rmdm-plans-box'),/Bavette/);assert.equal(await count('plans'),2);await p.done();
});
scenario('dates incomplètes puis corrigées : l’écran ne reste jamais en attente',async()=>{
 const p=await open();await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette');await p.btn('Du… au…').click();await p.fill('#rmdm-to','');await has(p.locator('.rmdm-when'),/Choisissez les deux dates/);await settle(p);await p.btn('Publier').click();assert.equal(sent('save_draft').length,0);await p.fill('#rmdm-to',D.fri);await settle(p);await has(p.locator('.rmdm-when'),/4 services ouverts/);await p.done();
});
scenario('relecture de fond : ne bloque aucun bouton, ne revient pas en arrière, reprend après une fenêtre ouverte',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open();let go,held=0;const hold=new Promise(r=>go=r);let write,writing=false;const slow=new Promise(r=>write=r);b.gate(c=>c.p_action==='plans'&&held<1?(held++,hold):c.p_action==='set_dish'?(writing=true,slow):null);
 await p.evaluate(()=>window.dispatchEvent(new Event('online')));for(let i=0;i<80&&!held;i++)await p.waitForTimeout(50);assert.equal(held,1);
 await p.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}).click();for(let i=0;i<80&&!writing;i++)await p.waitForTimeout(50);assert.ok(writing,'l’appui part tout de suite');
 await p.evaluate(()=>{document.querySelector('.rmdm-now').dataset.old='1'});const before=b.calls.length;go();const calm=()=>b.calls.length>before&&b.calls.every(c=>c.status);for(let i=0,ok=0;i<160&&ok<16;i++){await p.waitForTimeout(50);ok=calm()?ok+1:0}assert.ok(calm(),'ancienne relecture allée au bout');assert.equal(await p.locator('[data-old]').count(),1,'relecture dépassée abandonnée');write();await has(p.locator('.rmdm-now .rmdm-row').first(),/Remettre/);assert.equal((await slot('a',D.thu,'lunch')).items[0].state,'out');
 await p.waitForTimeout(500);assert.match(await p.locator('.rmdm-now .rmdm-row').first().innerText(),/Remettre/,'réponse ancienne ignorée');b.gate(null);
 const n=sent('state').length;await p.cell(D.thu,'dinner').click();await p.dlg.waitFor();await p.evaluate(()=>window.dispatchEvent(new Event('online')));await p.waitForTimeout(300);assert.equal(sent('state').length,n,'pas de relecture sous une fenêtre');
 await p.keyboard.press('Escape');await p.evaluate(()=>window.dispatchEvent(new Event('online')));for(let i=0;i<80&&sent('state').length===n;i++)await p.waitForTimeout(50);assert.ok(sent('state').length>n,'relecture reprise');await p.done();
});
scenario('hors connexion : rien n’est envoyé, la saisie reste, pas de rafale au retour',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open();await p.btn('Autre menu ce midi').click();await p.own.setOffline(true);const n=b.calls.length;await p.btn('Publier').click();await has(p.locator('.rmdm-problem'),/Hors connexion.*Rien n’a été envoyé/);assert.equal(await p.locator('.rmdm-dish').count(),4);assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('rm-daily-menu')).length),0);
 await p.own.setOffline(false);await p.waitForTimeout(1200);assert.ok(b.calls.length-n<=2,'au plus une lecture au retour, vu '+(b.calls.length-n));assert.equal(sent('set_override').length,0);await p.btn('Publier').click();await has(p.toast,/publié/i);assert.equal(sent('set_override').length,1);await p.done();
});
scenario('coupure avant réception : pas d’autre écriture avant vérification, issue certaine, puis nouvel essai volontaire',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open();b.gate(c=>c.p_action==='set_dish'?'before':null);await p.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}).click();await has(p.note,/pas été confirmé/);
 const sentBefore=sent('set_dish').length;await p.locator('.rmdm-now .rmdm-row').nth(1).getByRole('button',{name:/Marquer épuisé/}).click();await has(p.toast,/Vérifiez d’abord/);assert.equal(sent('set_dish').length,sentBefore);b.gate(null);
 assert.equal(await p.btn('Ne pas renvoyer').count(),0,'plus rien à renvoyer, donc plus rien à abandonner');
 await p.btn('Vérifier maintenant').click();await has(p.toast,/n’était pas arrivé.*rien n’a été écrit/i);assert.equal(await p.note.count(),0);assert.equal(sent('set_dish').length,sentBefore,'aucun renvoi');assert.equal((await slot('a',D.thu,'lunch')).items[0].state,'available');
 await p.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}).click();await has(p.locator('.rmdm-now .rmdm-row').first(),/Remettre/);assert.equal((await slot('a',D.thu,'lunch')).items[0].state,'out');assert.equal(new Set(sent('set_dish').map(c=>c.p_payload.operation)).size,1,'même geste, même numéro : jamais deux effets');await p.done();
});
scenario('double clic : une seule opération',async()=>{
 const p=await open();await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');await p.btn('Enregistrer en brouillon').dblclick();await has(p.toast,/Brouillon/);assert.equal(sent('save_draft').length,1);
 await p.locator('.rmdm-plan').first().getByRole('button',{name:/Modifier/}).click();await p.locator('.rmdm-dish').waitFor();await p.btn('Publier').dblclick();await p.dlg.waitFor();assert.equal(sent('preview').length,1);
 await p.btn('Publier','dialog').evaluate(x=>{x.click();x.click();x.click()});await has(p.toast,/Publiée/);assert.equal(sent('publish').length,1);
 await p.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}).evaluate(x=>{x.click();x.click()});await has(p.toast,/épuisé/);assert.equal(sent('set_dish').length,1);await p.done();
});
scenario('deux sessions : brouillon, service et plat modifiés ailleurs, rien n’est écrasé',async()=>{
 const plan=await b.plan('a',D.mon,D.sun,MENU()),p=await open('a'),q=await open('a2');
 for(const x of [p,q]){await x.locator(`[data-plan-card="${plan.id}"]`).getByRole('button',{name:/Modifier/}).click();await x.locator('.rmdm-dish').first().waitFor()}
 await p.locator('[data-f=price]').first().fill('9');await p.btn('Enregistrer en brouillon').click();await has(p.toast,/Vos clients voient encore/);
 await q.locator('[data-f=price]').first().fill('10');await q.btn('Enregistrer en brouillon').click();await has(q.locator('.rmdm-problem'),/modifiée ailleurs.*Rien n’a été écrasé/i);await shot(q,'conflit');assert.equal(await q.inputValue('[data-f=price]'),'10','la saisie reste');
 assert.equal((await b.good('a','plan',{id:plan.id})).draft[0].priceCents,900);await q.btn('Enregistrer comme nouvelle suggestion').click();await has(q.toast,/Brouillon enregistré/);assert.equal(await count('plans'),2);assert.equal((await b.good('a','plan',{id:plan.id})).draft[0].priceCents,900);
 await q.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}).click();await has(q.toast,/épuisé/);await p.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}).click();await has(p.toast,/a changé/);await has(p.locator('.rmdm-now .rmdm-row').first(),/Remettre/);
 for(const x of [p,q])await x.btn('Autre menu ce midi').click();await p.btn('Publier').click();await has(p.toast,/publié/i);await q.locator('.rmdm-dish').first().getByRole('button',{name:/Supprimer/}).click();await q.btn('Publier').click();
 await has(q.locator('.rmdm-problem'),/a changé depuis l’ouverture/i);assert.equal((await slot('a',D.thu,'lunch')).items.length,4);assert.equal(await q.locator('.rmdm-dish').count(),3);await q.btn('Publier').click();await has(q.toast,/publié/i);assert.equal((await slot('a',D.thu,'lunch')).items.length,3);await p.done();await q.done();
});
scenario('modifications non publiées : visibles, puis abandonnées sans toucher la version en ligne',async()=>{
 const plan=await b.plan('a',D.mon,D.sun,MENU()),p=await open(),card=p.locator(`[data-plan-card="${plan.id}"]`);await card.getByRole('button',{name:/Modifier/}).click();await p.locator('[data-f=price]').first().fill('9');await p.btn('Enregistrer en brouillon').click();
 await has(card,/Modifications non publiées/);const rev=(await slot('a',D.thu,'lunch')).contentRev;await card.getByRole('button',{name:/Abandonner/}).click();await has(p.toast,/abandonnées/);await has(card,/En ligne/);const x=await b.good('a','plan',{id:plan.id});assert.deepEqual(x.draft,x.published);assert.equal((await slot('a',D.thu,'lunch')).contentRev,rev);await p.done();
});
scenario('historique de 121 suggestions : pages de 50, aucune répétée ni oubliée, réutilisation avec identifiants stables',async()=>{
 await b.db.clock('2027-01-11T11:10:00Z');const old=await b.plan('a',D.mon,D.wed,MENU());await b.db.clock(NOON);
 await b.db.admin(`insert into private.rm_menu_plans(restaurant_id,starts_on,ends_on,draft,draft_rev,created_at,updated_at) select ${lit(rid(1))},'2027-02-01','2027-02-02',(select draft from private.rm_menu_plans where id=${lit(old.id)}),1,timestamptz '2027-01-01T00:00Z'+n*interval '1 hour',now() from generate_series(1,120) n`);
 const p=await open('a',{width:390,height:844});assert.ok(await p.locator('.rmdm-plan').count()<=6);await p.btn('Toutes les suggestions').click();await has(p.locator('.rmdm-title'),/Toutes les suggestions/);assert.equal(await p.locator('.rmdm-plan').count(),50);
 await p.btn('Afficher la suite').click();await p.waitForFunction(()=>document.querySelectorAll('.rmdm-plan').length===100);await p.btn('Afficher la suite').click();await p.waitForFunction(()=>document.querySelectorAll('.rmdm-plan').length===121);assert.equal(await p.btn('Afficher la suite').count(),0);
 const ids=await p.locator('.rmdm-plan').evaluateAll(l=>l.map(x=>x.dataset.planCard));assert.equal(new Set(ids).size,121);assert.ok(ids.includes(old.id));
 await p.locator(`[data-plan-card="${old.id}"]`).getByRole('button',{name:/Réutiliser/}).click();await has(p.locator('.rmdm-title'),/Nouvelle suggestion/);assert.equal(await p.inputValue('#rmdm-from'),D.thu);await p.btn('Enregistrer en brouillon').click();await has(p.toast,/Brouillon/);
 const made=(await b.good('a','plans',{after:null})).plans[0];assert.notEqual(made.id,old.id);assert.deepEqual((await b.good('a','plan',{id:made.id})).draft,(await b.good('a','plan',{id:old.id})).draft,'mêmes plats, mêmes identifiants, allergènes inchangés');assert.equal(await count('plans'),122);await p.done();
});
scenario('droits : Réception sans écran, rôle falsifié et compte retiré refusés par le serveur, écran vidé',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());b.calls.length=0;let p=await open('reception',{expect:null});await p.waitForTimeout(400);assert.equal(await p.locator('#manageDailyMenu').count(),0);assert.equal(b.calls.length,0);await p.done();
 p=await open('reception',{query:'&role=fb_admin',expect:'.rmdm-problem'});await has(p.locator('.rmdm-problem'),/réservée au Responsable/);assert.doesNotMatch(await p.locator('body').innerText(),/Velouté|Lieu noir/);await p.done();
 p=await open('a',{query:'&actif=non',expect:null});assert.equal(await p.locator('#manageDailyMenu').count(),0);await p.done();
 p=await open('a');await p.btn('Autre menu ce midi').click();b.gate(c=>c.p_action==='set_override'?'before':null);await p.btn('Publier').click();await has(p.note,/pas été confirmé/);b.gate(null);
 try{await b.db.ok(`update public.staff_profiles set active=false where user_id=${lit(b.people.a.id)}`);await p.btn('Vérifier maintenant').click();await has(p.locator('.rmdm-problem'),/réservée au Responsable/);assert.doesNotMatch(await p.locator('#manageDailyMenu').innerText(),/Velouté|Lieu noir/);assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('rm-daily-menu')).length),1,'preuve opaque d’un envoi incertain gardée');assert.doesNotMatch(await p.evaluate(()=>Object.entries(sessionStorage).filter(([k])=>k.startsWith('rm-daily-menu')).join()),/Velouté|Lieu noir|items|payload/);assert.equal(await count('overrides'),0);assert.equal(await p.locator('.rmdm-body :is(input,.rmdm-bar,.rmdm-dish)').count(),0,'la saisie disparaît aussi')}
 finally{await b.db.ok(`update public.staff_profiles set active=true where user_id=${lit(b.people.a.id)}`)}
 await p.done();p=await open('a');await p.evaluate(()=>{window.RestoNotificationContext={...window.RestoNotificationContext,role:'reception'};window.dispatchEvent(new Event('restomanager:notification-context'))});await p.locator('#manageDailyMenu').waitFor({state:'detached'});await p.done();
});
scenario('deux établissements : aucun contenu, brouillon ni envoi en attente partagés sur le même poste',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const context=await browser.newContext({viewport:{width:1280,height:900}}),p=await open('a',{context});b.gate(c=>c.p_action==='set_dish'?'before':null);await p.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}).click();await has(p.note,/pas été confirmé/);b.gate(null);
 await p.evaluate(()=>window.benchClient.auth.signOut());await p.close();const q=await open('b',{context});await has(q.locator('.rmdm-plans-box'),/Aucune suggestion/);assert.equal(await q.note.count(),0);assert.doesNotMatch(await q.locator('body').innerText(),/Velouté/);
 await q.btn('Nouvelle suggestion').click();await quick(q,'Plat','Plat de B 12');await q.btn('Publier').click();await q.btn('Publier','dialog').click();await has(q.toast,/Publiée/);assert.equal((await slot('a',D.thu,'lunch')).items[0].name,'Velouté de potimarron');assert.equal((await slot('b',D.thu,'lunch')).items[0].name,'Plat de B');await context.close();
});
scenario('réponse tardive après retrait du droit : jamais affichée',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open('a',{query:'&replie=oui',expect:'#manageDailyMenu'});let free;const wait=new Promise(r=>free=r);b.gate(c=>c.p_action==='state'?wait:null);await p.evaluate(()=>{document.getElementById('manageDailyMenu').open=true});await p.waitForTimeout(400);
 await p.evaluate(()=>{window.RestoNotificationContext=null;window.dispatchEvent(new Event('restomanager:notification-context'))});free();await p.waitForTimeout(600);assert.doesNotMatch(await p.locator('body').innerText(),/Velouté/);assert.equal(await p.locator('.rmdm').count(),0);await p.done();
 // Même sans annonce de la page hôte : le module revérifie le droit au retour de la réponse.
 const q=await open('a',{query:'&replie=oui',expect:'#manageDailyMenu'});let go;const hold=new Promise(r=>go=r);let held=false;b.gate(c=>c.p_action==='plan'?(held=true,hold):null);await q.evaluate(()=>{document.getElementById('manageDailyMenu').open=true});for(let i=0;i<80&&!held;i++)await q.waitForTimeout(50);assert.ok(held,'dernière lecture retenue');
 await q.evaluate(()=>{window.RestoNotificationContext={...window.RestoNotificationContext,role:'reception'}});b.gate(null);go();await q.waitForTimeout(800);assert.doesNotMatch(await q.locator('body').innerText(),/Velouté/,'réponse tardive ignorée par le module');await q.done();
});
scenario('page client non raccordée : l’écran ne prétend jamais que le menu est en ligne',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open('a',{query:'&public=non'});await has(p.locator('.rmdm-private'),/page client n’affiche pas encore/i);assert.doesNotMatch(await p.locator('.rmdm').innerText(),/visible par vos clients|vos clients (lisent|voient)|En ligne/i);await p.done();
});
scenario('contenu hostile : affiché tel quel, jamais interprété',async()=>{
 const nasty='<img src=x onerror=alert(1)>"\'&';await b.plan('a',D.mon,D.sun,[dish(nasty,{desc:'<b>x</b>'})]);const p=await open();await has(p.locator('.rmdm-now .rmdm-row').first(),/<img src=x onerror/);assert.equal(await p.locator('.rmdm img').count(),0);await p.locator('.rmdm-plan').first().getByRole('button',{name:/Modifier/}).click();assert.equal(await p.inputValue('[data-f=name]'),nasty);await p.done();
});
for(const theme of ['light','dark'])scenario('affichage '+(theme==='light'?'clair':'sombre')+' : 320, 390, 834, 1440, accessibilité, cibles, débordement',async()=>{
 const items=MENU();await b.plan('a',D.mon,D.sun,items);const g=await slot('a',D.fri,'dinner');await b.good('a','set_override',{operation:randomUUID(),date:D.fri,targets:[{service:'dinner',contentRev:g.contentRev}],mode:'menu',items:ALT()});
 const audit=async(p,label)=>{
  const wide=await p.evaluate(()=>({page:document.documentElement.scrollWidth-innerWidth,out:[...document.querySelectorAll('.rmdm *')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+1&&!e.closest('.rmdm-sr')}).map(e=>e.className).slice(0,4)}));assert.ok(wide.page<=0&&!wide.out.length,label+' débordement '+JSON.stringify(wide));
  const cut=await p.evaluate(()=>[...document.querySelectorAll('.rmdm-sect,.rmdm-bar,.rmdm-btn,.rmdm-cell,.rmdm-dlg,.rmdm-seg button')].filter(e=>e.getBoundingClientRect().width&&(e.scrollWidth>e.clientWidth+1||(e.closest('.rmdm-body')&&e.getBoundingClientRect().right>e.closest('.rmdm-body').getBoundingClientRect().right+1))).map(e=>e.className+' '+e.textContent.slice(0,30)));assert.deepEqual(cut,[],label+' contenu coupé');
  const look=await p.evaluate(()=>{const c=(q,k)=>{const e=document.querySelector(q);return e&&getComputedStyle(e)[k]};return {main:c('.rmdm-btn.main','backgroundColor'),plan:c('.rmdm-cell.plan','backgroundColor'),dark:document.documentElement.dataset.theme==='dark'}});if(label.endsWith('accueil'))assert.equal(look.main,look.dark?'rgb(88, 207, 159)':'rgb(20, 108, 85)',label+' couleur principale');if(look.plan)assert.equal(look.plan,look.dark?'rgb(23, 57, 44)':'rgb(230, 246, 233)',label+' couleur Suggestion');
  const small=await p.evaluate(()=>[...document.querySelectorAll('.rmdm button,.rmdm input:not([type=checkbox]):not([type=radio])')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&(r.height<43.5||r.width<43.5)}).map(e=>e.outerHTML.slice(0,120)));assert.deepEqual(small,[],label+' cible trop petite');
  await p.evaluate(axe);const bad=await p.evaluate(()=>window.axe.run('.rmdm',{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice'],rules:{region:{enabled:false}}}).then(r=>r.violations.map(v=>v.id+' '+v.nodes.slice(0,2).map(n=>n.html.slice(0,140)+' '+(n.any[0]?.message??'')).join(' | '))));assert.deepEqual(bad,[],label);
 };
 for(const [width,height] of [[320,640],[390,844],[834,1112],[1440,900]]){
  const p=await open('a',{width,height,theme}),n=`${theme}-${width}`;await audit(p,n+' accueil');await shot(p,n+'-accueil');if(process.env.RM_MENU_SHOTS)await p.locator('.rmdm').screenshot({path:path.join(process.env.RM_MENU_SHOTS,n+'-accueil-entier.png')});
  await p.cell(D.fri,'dinner').click();await p.dlg.waitFor();await audit(p,n+' service');await shot(p,n+'-service');await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.dataset.cell),D.fri+'|dinner','focus rendu');
  await p.locator('.rmdm-plan').first().getByRole('button',{name:/Modifier/}).click();await p.locator('.rmdm-dish').first().waitFor();await settle(p);await audit(p,n+' saisie');await shot(p,n+'-saisie');if(process.env.RM_MENU_SHOTS)await p.locator('.rmdm').screenshot({path:path.join(process.env.RM_MENU_SHOTS,n+'-saisie-entier.png')});
  const bar=await p.evaluate(()=>{const r=document.querySelector('.rmdm-bar').getBoundingClientRect(),nav=document.querySelector('.mobileBottomNav'),v=nav&&getComputedStyle(nav).display!=='none'?nav.getBoundingClientRect().top:innerHeight;return {bottom:r.bottom,limit:v,top:r.top}});assert.ok(bar.bottom<=bar.limit+1&&bar.top>0,n+' barre visible '+JSON.stringify(bar));
  await p.locator('.rmdm-dish [data-act=alg]').first().click();await audit(p,n+' allergènes');await shot(p,n+'-allergenes');const box=await p.dlg.boundingBox();assert.ok(box.y>=0&&box.y+box.height<=height,n+' boîte dans l’écran');await p.btn('Enregistrer','dialog').scrollIntoViewIfNeeded();assert.ok(await p.btn('Enregistrer','dialog').isVisible());await p.keyboard.press('Escape');
  await p.btn(/^Aperçu/,'.rmdm-bar').click();await audit(p,n+' aperçu');await p.keyboard.press('Escape');
  await p.btn('Publier').click();await p.btn('Publier','dialog').waitFor();await audit(p,n+' confirmation');await shot(p,n+'-confirmation');await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.dataset.act),'publish');await p.done();
 }
});
scenario('clavier et quarante plats : tout reste atteignable, le défilement ne bloque pas',async()=>{
 await b.plan('a',D.mon,D.sun,Array.from({length:40},(_,i)=>dish('Plat fictif numéro '+(i+1),{desc:'Une précision assez longue pour passer à la ligne',priceCents:1000+i})));const p=await open('a',{width:390,height:700});await p.cell(D.thu,'lunch').scrollIntoViewIfNeeded();await p.cell(D.thu,'lunch').focus();await p.keyboard.press('Enter');await p.dlg.waitFor();
 const d=await p.dlg.evaluate(e=>({h:e.getBoundingClientRect().height,scroll:e.scrollHeight>e.clientHeight}));assert.ok(d.h<=700&&d.scroll);await p.btn('Fermer','dialog').scrollIntoViewIfNeeded();
 for(let i=0;i<6;i++)await p.keyboard.press('Tab');assert.ok(await p.evaluate(()=>!!document.activeElement.closest('dialog')||document.activeElement===document.body),'focus gardé');await p.keyboard.press('Escape');assert.equal(await p.evaluate(()=>document.activeElement.dataset.cell),D.thu+'|lunch');
 // Une relecture lancée avant l'ouverture redessine l'écran sous la fenêtre : le focus revient quand même au même service.
 let go,held=false;const hold=new Promise(r=>go=r);b.gate(c=>c.p_action==='plan'?(held=true,hold):null);await p.evaluate(()=>{document.querySelector('.rmdm-now').dataset.old='1';window.dispatchEvent(new Event('online'))});for(let i=0;i<80&&!held;i++)await p.waitForTimeout(50);assert.ok(held);
 await p.keyboard.press('Enter');await p.dlg.waitFor();b.gate(null);go();await p.waitForFunction(()=>!document.querySelector('[data-old]'));assert.ok(await p.dlg.isVisible(),'fenêtre gardée');await p.keyboard.press('Escape');await p.waitForTimeout(100);assert.equal(await p.evaluate(()=>document.activeElement.dataset.cell),D.thu+'|lunch','focus rendu après relecture');
 await p.locator('.rmdm-plan').first().getByRole('button',{name:/Modifier/}).click();await p.locator('.rmdm-dish').nth(39).waitFor();const wheat=p.locator('.rmdm-dish').nth(1).locator('[data-act=alg]');await wheat.focus();await p.keyboard.press('Enter');await p.dlg.waitFor();await p.dlg.getByText('Lait',{exact:true}).click();await p.btn('Enregistrer','dialog').click();await p.dlg.waitFor({state:'hidden'});await p.waitForTimeout(150);
 assert.deepEqual(await p.evaluate(()=>{const a=document.activeElement;return [a.dataset.act,[...document.querySelectorAll('.rmdm-dish')].indexOf(a.closest('.rmdm-dish'))]}),['alg',1],'focus rendu au bouton du plat');
 const last=p.locator('.rmdm-dish').nth(39).locator('[data-f=price]');await last.focus();const r=await p.evaluate(()=>{const a=document.activeElement.getBoundingClientRect(),z=document.querySelector('.rmdm-bar').getBoundingClientRect();return a.bottom<=z.top+1&&a.top>=0});assert.ok(r,'champ focalisé non caché par la barre');
 await p.fill('.rmdm-quick input','Un de trop');await p.keyboard.press('Enter');await p.btn('Publier').click();await has(p.locator('.rmdm'),/40 plats au plus/);assert.equal(sent('save_draft').length,0,'rien envoyé');await p.done();
});

// ---------- Correction 1 : dates explicites ----------
const LATER='2027-01-29',MON1='2027-01-18',MON2='2027-01-25';
const twoMondays=async()=>{const plan=await b.plan('a',MON1,LATER,MENU());for(const d of [MON1,MON2]){const g=await slot('a',d,'dinner');await b.good('a','set_override',{operation:randomUUID(),date:d,targets:[{service:'dinner',contentRev:g.contentRev}],mode:'menu',items:ALT()})}return plan};
const aria=l=>l.evaluateAll(x=>x.map(e=>e.getAttribute('aria-label')||e.textContent.trim()));
scenario('deux lundis soir : exceptions datées, actions distinctes, masquer l’un n’écrit rien ailleurs',async()=>{
 const plan=await twoMondays(),p=await open();await p.locator(`[data-plan-card="${plan.id}"]`).getByRole('button',{name:/Modifier/}).click();await p.locator('#rmdm-from').waitFor();await p.fill('#rmdm-from','2027-01-26');await settle(p);
 await has(p.locator('.rmdm-when'),/exception conservée : lundi 18 janvier soir, lundi 25 janvier soir/i);await p.btn('Publier').click();await p.dlg.waitFor();
 const rows=await p.dlg.locator('.rmdm-kept > div > span').allInnerTexts();assert.deepEqual(rows,['Lundi 18 janvier soir','Lundi 25 janvier soir']);
 const names=await aria(p.dlg.locator('.rmdm-kept button'));assert.equal(new Set(names).size,4,names.join(' / '));assert.deepEqual(names,['Modifier : lundi 18 janvier soir','Masquer : lundi 18 janvier soir','Modifier : lundi 25 janvier soir','Masquer : lundi 25 janvier soir']);
 await has(p.dlg,/Aperçu valable jusqu’à 10 minutes ; peut expirer avant si un service se termine/);await shot(p,'deux-lundis-apercu');
 const all=async()=>(await b.good('a','state',{from:'2027-01-14',to:'2027-02-14'})).services,before=await all();
 await p.dlg.getByRole('button',{name:'Masquer : lundi 25 janvier soir'}).click();await has(p.dlg,/lundi 25 janvier soir est masqué/i);
 const after=await all(),changed=after.filter((x,i)=>JSON.stringify(x)!==JSON.stringify(before[i]));assert.deepEqual(changed.map(x=>[x.date,x.service,x.source]),[[MON2,'dinner','hidden']],'une seule date écrite');assert.equal(sent('publish').length+sent('preview').length,1);
 await p.btn('Refaire l’aperçu','dialog').click();await has(p.dlg,/masquage conservé : lundi 25 janvier soir/i);await p.btn('Publier','dialog').click();await has(p.toast,/Exception conservée : lundi 18 janvier soir, lundi 25 janvier soir/i);await p.done();
});
scenario('deux lundis soir : masquer, modifier, revenir et retirer nomment toujours la date',async()=>{
 const plan=await twoMondays(),p=await open();await p.btn('Semaine suivante').click();await p.cell(MON1,'dinner').click();await p.dlg.waitFor();
 const names=await aria(p.dlg.locator('[data-do]'));for(const n of names)assert.match(n,/lundi 18 janvier soir/,n);
 await p.dlg.getByRole('button',{name:/^Masquer, lundi 18 janvier soir/}).click();await has(p.dlg,/Masquer lundi 18 janvier soir \?/);assert.match((await aria(p.dlg.locator('[data-do=yes]')))[0],/lundi 18 janvier soir/);await p.keyboard.press('Escape');
 await p.cell(MON1,'dinner').click();await p.dlg.getByRole('button',{name:/^Revenir au menu général, lundi 18 janvier soir/}).click();await has(p.dlg,/Lundi 18 janvier soir : le menu différent/);assert.match((await aria(p.dlg.locator('[data-do=yes]')))[0],/lundi 18 janvier soir/);await p.keyboard.press('Escape');
 await p.cell(MON1,'dinner').click();await p.dlg.getByRole('button',{name:/^Modifier ce menu, lundi 18 janvier soir/}).click();await has(p.locator('.rmdm-title'),/Menu différent, lundi 18 janvier soir/);await has(p.locator('.rmdm-seg').last(),/Lundi 18 janvier soir seulement.*Tout lundi 18 janvier/);await p.btn('Annuler').click();await p.locator('.rmdm-now').waitFor();await settle(p);
 await p.locator(`[data-plan-card="${plan.id}"]`).getByRole('button',{name:/Retirer/}).click();await has(p.dlg,/Garder le menu différent.*Lundi 18 janvier soir, lundi 25 janvier soir/);await has(p.dlg,/Lundi 18 janvier : midi et soir/);await has(p.dlg,/Aperçu valable jusqu’à 10 minutes/);await shot(p,'deux-lundis-retrait');
 assert.equal(sent('set_override').length+sent('clear_override').length,0,'rien d’écrit avant confirmation');await p.done();
});
scenario('navigateur en anglais : dates lisibles en français, champ natif intact',async()=>{
 const own=await browser.newContext({viewport:{width:390,height:844},locale:'en-US',timezoneId:'America/New_York'}),p=await open('a',{context:own});await p.btn('Nouvelle suggestion').click();await p.btn('Du… au…').click();
 await p.fill('#rmdm-from',MON1);await p.fill('#rmdm-to',MON2);const near=id=>p.locator('#'+id).evaluate(e=>[e.type,e.value,(e.getAttribute('aria-describedby')||'').split(' ').map(x=>document.getElementById(x)?.textContent).join('')]);
 assert.deepEqual(await near('rmdm-from'),['date',MON1,'Lundi 18 janvier 2027']);assert.deepEqual(await near('rmdm-to'),['date',MON2,'Lundi 25 janvier 2027']);
 await settle(p);await has(p.locator('.rmdm-when'),/Du lundi 18 au lundi 25 janvier inclus/);await shot(p,'navigateur-anglais');await p.btn('7 jours').click();assert.deepEqual(await near('rmdm-to'),['date','2027-01-24','Dimanche 24 janvier 2027']);
 await p.fill('#rmdm-to','');assert.deepEqual(await near('rmdm-to'),['date','','']);await p.done();
});

// ---------- Correction 2 : même personne réaffectée, contexte de page inchangé ----------
const SECRET='Plat réservé à B',secretB=()=>b.plan('b',D.mon,'2027-01-24',[dish(SECRET)]);
const venueOf=p=>p.evaluate(()=>window.RestoNotificationContext?.restaurantId);
const stored=p=>p.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage).filter(([k])=>k.startsWith('rm-daily-menu'))));
const wiped=async p=>{await has(p.locator('.rmdm-problem'),/établissement a changé.*Rechargez la page/i);const t=await p.locator('#manageDailyMenu').innerText();assert.doesNotMatch(t,/Velouté|Lieu noir|Plat réservé/,'écran vidé');assert.equal(await p.locator('.rmdm :is(input,.rmdm-bar,.rmdm-dish,.rmdm-row,.rmdm-cell,.rmdm-plan,.rmdm-toast)').count(),0);assert.equal(await p.dlg.isVisible(),false);assert.equal(await p.dlg.innerHTML(),'')};
const noB=()=>assert.ok(!b.calls.some(c=>c.reply?.includes(SECRET)),'aucune réponse ne contient B');
const moved=async(run)=>{try{await b.reassign('a',1);await run()}finally{await b.reassign('a',1)}};
scenario('réaffectation avant lecture : rien de B sous l’écran de A, écran vidé, aucun nouvel essai',()=>moved(async()=>{
 await b.plan('a',D.mon,'2027-01-24',MENU());await secretB();b.calls.length=0;const p=await open(),venue=await venueOf(p);await b.reassign('a',2);
 await p.btn('Semaine suivante').click();await p.waitForTimeout(600);await p.evaluate(()=>window.dispatchEvent(new Event('online')));await p.waitForTimeout(600);
 assert.equal(await venueOf(p),venue,'le contexte de page est resté celui de A');noB();assert.doesNotMatch(await p.locator('body').innerText(),/Plat réservé/);await wiped(p);
 const n=b.calls.length;await p.evaluate(()=>{window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'))});await p.waitForTimeout(1200);assert.equal(b.calls.length,n,'aucun nouvel essai');await shot(p,'contexte-change');await p.done();
}));
scenario('réaffectation avant écriture : masquer, épuisé et brouillon n’écrivent ni chez B ni chez A',()=>moved(async()=>{
 await b.plan('a',D.mon,D.sun,MENU());await secretB();const print=await menuPrint();
 for(const act of ['hide','dish','draft']){
  await b.reassign('a',1);const p=await open();if(act==='draft'){await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');await settle(p)}
  await b.reassign('a',2);const n=b.calls.length;await (act==='hide'?p.btn('Masquer ce midi'):act==='dish'?p.locator('.rmdm-now .rmdm-row').first().getByRole('button',{name:/Marquer épuisé/}):p.btn('Enregistrer en brouillon')).click();await p.waitForTimeout(500);
  assert.equal(await menuPrint(),print,act+' : aucune écriture');noB();await wiped(p);assert.equal(b.calls.filter((c,i)=>i>=n&&!['state','plan','plans'].includes(c.p_action)).length,1,'une seule tentative');assert.deepEqual(await stored(p),{},'refus certain : rien à vérifier');await p.done();
 }
}));
scenario('réaffectation entre l’aperçu et la confirmation : zéro écriture, écran vidé',()=>moved(async()=>{
 await secretB();const p=await open();await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');await p.btn('Publier').click();await p.dlg.waitFor();const print=await menuPrint();
 await b.reassign('a',2);await p.btn('Publier','dialog').click();await wiped(p);assert.equal(await menuPrint(),print);noB();assert.equal(sent('publish').length,1);assert.equal(sent('preview').length,1);await p.done();
}));
scenario('réaffectation pendant l’attente du verrou de A : refus, A et B intacts, écran vidé',()=>moved(async()=>{
 await b.plan('a',D.mon,D.sun,MENU());await secretB();const p=await open(),print=await menuPrint(),s=b.db.session();await s.run(`begin;select pg_advisory_xact_lock(hashtextextended('rm-menu-v1:${rid(1)}',0));`);
 try{await p.btn('Masquer ce midi').click();for(let i=0;i<40&&Number(await b.db.ok("select count(*) from pg_stat_activity where wait_event_type='Lock'",'supabase_admin'))<1;i++)await p.waitForTimeout(25);await b.reassign('a',2);await s.run('commit;')}finally{await s.close()}
 await p.waitForTimeout(500);assert.equal(await menuPrint(),print,'aucune écriture');noB();await wiped(p);await p.done();
}));
scenario('réaffectation avec un envoi non confirmé : jamais renvoyé chez B, preuve opaque gardée pour A',()=>moved(async()=>{
 await b.plan('a',D.mon,D.sun,MENU());await secretB();const p=await open(),print=await menuPrint();b.gate(c=>c.p_action==='set_override'?'before':null);await p.btn('Masquer ce midi').click();await has(p.note,/pas été confirmé/);b.gate(null);await b.reassign('a',2);
 await p.btn('Vérifier maintenant').click();await p.waitForTimeout(1500);assert.equal(await menuPrint(),print,'rien d’écrit chez B');noB();await wiped(p);const kept=await stored(p);assert.equal(Object.keys(kept).length,1,'la preuve de l’envoi incertain reste');
 await p.reload();await p.waitForSelector('.rmdm-now');assert.equal(await venueOf(p),rid(2));await has(p.locator('.rmdm-now'),/Plat réservé/);assert.equal(await p.note.count(),0,'B ne voit pas l’envoi de A');assert.deepEqual(await stored(p),kept);
 await b.reassign('a',1);await p.reload();await has(p.note,/pas été confirmé/);await p.btn('Vérifier maintenant').click();await has(p.toast,/n’était pas arrivé.*rien n’a été écrit/i);assert.deepEqual(await stored(p),{});assert.equal(await menuPrint().then(x=>x.split('||')[0].split('/')[2]),print.split('/')[2],'aucune exception créée');await p.done();
}));
scenario('jeton renouvelé après réaffectation : contexte de page inchangé, écran quand même vidé',()=>moved(async()=>{
 await b.plan('a',D.mon,D.sun,MENU());await secretB();const p=await open(),venue=await venueOf(p);await p.btn('Autre menu ce midi').click();await p.locator('.rmdm-dish').first().waitFor();await b.reassign('a',2);
 const r=await p.evaluate(async()=>{const old=(await window.benchClient.auth.getSession()).data.session,n=await window.benchClient.auth.refreshSession();return {same:n.data.session.user.id===old.user.id,ok:!n.error,renewed:n.data.session.refresh_token!==old.refresh_token}});assert.deepEqual(r,{same:true,ok:true,renewed:true});
 assert.equal(await venueOf(p),venue);await wiped(p);noB();await p.done();
}));
scenario('session d’une autre personne du même établissement : la page de A ne s’en sert jamais',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open(),print=await menuPrint();
 // Le jeton change avant l'annonce : la réponse est donc jugée par le serveur, pas par la page.
 await p.evaluate(async({token,refresh})=>{window.benchClient.auth.onAuthStateChange=()=>{};const k='banc-session',s=JSON.parse(localStorage.getItem(k));localStorage.setItem(k,JSON.stringify({...s,access_token:token}))},{token:b.people.a2.token});
 await p.btn('Masquer ce midi').click();await wiped(p);assert.equal(await menuPrint(),print);await p.done();
});

// ---------- Correction 2 : ce qui reste sur l'appareil ----------
const OPAQUE=/Velouté|Lieu noir|Bavette|Sauce|payload|token|items|label|name|desc/i;
scenario('stockage : ni plat, ni texte, ni jeton d’aperçu, onglet seulement, même après rechargement',async()=>{
 const context=await browser.newContext({viewport:{width:1280,height:900}}),p=await open('a',{context});await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');b.gate(c=>c.p_action==='publish'?'after':null);await p.btn('Publier').click();await p.btn('Publier','dialog').click();await has(p.note,/pas été confirmé/);b.gate(null);
 const token=sent('publish')[0].p_payload.token,raw=async x=>JSON.stringify(await x.evaluate(()=>[{...localStorage},{...sessionStorage}]).then(l=>l.map(o=>Object.fromEntries(Object.entries(o).filter(([k])=>k!=='banc-session')))));
 const clean=async x=>{const t=await raw(x);assert.ok(!t.includes(token),'jeton d’aperçu');assert.doesNotMatch(t,OPAQUE);assert.equal(Object.keys(await stored(x)).length,1)};assert.ok(!(await p.evaluate(()=>Object.keys(localStorage))).some(k=>k.startsWith('rm-daily-menu')),'rien de durable');
 await p.reload();await has(p.note,/pas été confirmé/);await clean(p);const n=sent('publish').length;await p.btn('Vérifier maintenant').click();await has(p.toast,/Envoi confirmé/);assert.equal(sent('publish').length,n,'jamais renvoyé');assert.deepEqual(await stored(p),{});assert.equal((await slot('a',D.thu,'lunch')).items[0].name,'Bavette');await context.close();
});
scenario('envoi en attente falsifié, futur ou abîmé : jamais envoyé, écarté à la demande',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open(),print=await menuPrint(),id=b.people.a.id,mk=(o={})=>({v:2,actor:id,restaurant:rid(1),action:'set_dish',at:'2027-01-14T11:00:00.000Z',...o});
 const bad=[mk({at:'2027-03-01T00:00:00.000Z'}),mk({at:'x'}),mk({action:'drop_all'}),mk({restaurant:rid(2)}),mk({actor:b.people.a2.id}),mk({payload:{items:[]}}),'{abîmé'];
 await p.evaluate(({prefix,bad})=>bad.forEach((e,i)=>sessionStorage.setItem(prefix+'00000000-0000-4000-8000-00000000000'+i,typeof e==='string'?e:JSON.stringify(e))),{prefix:`rm-daily-menu:v2:${id}:${rid(1)}:`,bad});
 b.calls.length=0;await p.reload();await has(p.note,/ne peut plus être vérifié/i);assert.equal(await p.btn('Vérifier maintenant').count(),0);assert.ok(b.calls.every(c=>['state','plan','plans'].includes(c.p_action)));assert.equal(await menuPrint(),print);
 await p.btn('Compris').click();await p.note.waitFor({state:'detached'});assert.deepEqual(await stored(p),{});await p.btn('Masquer ce midi').click();await has(p.toast,/Masqué/);await p.done();
});
scenario('déconnexion ou autre personne : traces effacées de l’onglet',async()=>{
 const context=await browser.newContext({viewport:{width:1280,height:900}});let p=await open('a',{context});await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');b.gate(c=>c.p_action==='save_draft'?'after':null);await p.btn('Enregistrer en brouillon').click();await has(p.note,/pas été confirmé/);b.gate(null);assert.equal(Object.keys(await stored(p)).length,1);
 await p.evaluate(()=>window.benchClient.auth.signOut());await p.locator('#manageDailyMenu').waitFor({state:'detached'});assert.deepEqual(await stored(p),{},'effacées à la déconnexion');await context.close();
 p=await open('a');const other=`rm-daily-menu:v2:${b.people.a2.id}:${rid(1)}:00000000-0000-4000-8000-000000000001`;await p.evaluate(k=>sessionStorage.setItem(k,'{}'),other);await p.reload();await p.waitForSelector('.rmdm-now');assert.deepEqual(await stored(p),{},'trace d’une autre personne effacée à l’ouverture');await p.done();
});
scenario('réponse d’un autre établissement : enveloppe refusée avant affichage, écran vidé',async()=>{
 await b.plan('a',D.mon,'2027-01-24',MENU());await secretB();const p=await open();b.gate(c=>c.p_action==='state'?{as:'b'}:null);await p.evaluate(()=>window.dispatchEvent(new Event('online')));await wiped(p);assert.ok(b.calls.some(c=>c.reply?.includes(SECRET)),'la réponse de B est bien arrivée');assert.doesNotMatch(await p.locator('body').innerHTML(),/Plat réservé/);b.gate(null);await p.done();
});
// Requête retenue avant le serveur : la page la croit perdue, elle arrive bien plus tard.
const shorten=p=>p.evaluate(()=>{const f=window.setTimeout;window.setTimeout=(a,t,...r)=>{if(t!==15000)return f(a,t,...r);window.setTimeout=f;return f(a,400,...r)}});
const holdFirst=action=>{let go;const hold=new Promise(r=>go=r),seen=[];b.gate(c=>c.p_action===action?(seen.push(c),seen.length===1?{hold}:null):null);return {seen,async release(p){go();for(let i=0;i<100&&!seen[0].status;i++)await p.waitForTimeout(50);return seen[0]}}};
const MAY_ARRIVE=/L’envoi peut encore arriver\. Actualisez et vérifiez vos suggestions avant de recréer\./;
const drafts=()=>b.db.json(`select coalesce(jsonb_agg(jsonb_build_array(status,published is null)),'[]') from private.rm_menu_plans`,'supabase_admin');
async function lostDraft(){const p=await open(),h=holdFirst('save_draft');await shorten(p);await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');await p.btn('Enregistrer en brouillon').click();await has(p.note,/pas été confirmé/);await p.reload();await has(p.note,/pas été confirmé/);assert.doesNotMatch(JSON.stringify(await stored(p)),/Bavette|items|payload/);
 await p.btn('Vérifier maintenant').click();await p.btn('Vérifier maintenant').waitFor({state:'detached'});await has(p.note,MAY_ARRIVE);assert.deepEqual(await stored(p),{});assert.equal(await count('plans'),0);await p.waitForTimeout(500);assert.equal(h.seen.length,1,'aucun renvoi automatique');await has(p.note,MAY_ARRIVE);return {p,h}}
scenario('brouillon en retard, page rechargée, saisi de nouveau : double possible, annoncé et visible, jamais publié',async()=>{
 const {p,h}=await lostDraft();await shot(p,'envoi-peut-arriver');await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');await p.btn('Enregistrer en brouillon').click();await has(p.toast,/Brouillon/);assert.equal(h.seen.length,2);assert.notEqual(h.seen[0].p_payload.operation,h.seen[1].p_payload.operation);
 assert.equal((await h.release(p)).status,200);await p.btn('Actualiser').click();await p.locator('.rmdm-plan').nth(1).waitFor();assert.equal(await p.locator('.rmdm-plan').count(),2,'les deux brouillons sont visibles');assert.equal(await p.note.count(),0);
 assert.deepEqual(await drafts(),[['draft',true],['draft',true]]);assert.equal(sent('publish').length+sent('preview').length,0,'aucune publication automatique');assert.equal((await slot('a',D.thu,'lunch')).source,null);await p.done();
});
scenario('brouillon en retard, page rechargée, actualisée avant de recréer : un seul brouillon',async()=>{
 const {p,h}=await lostDraft();assert.equal((await h.release(p)).status,200);await p.btn('Actualiser').click();await p.locator('.rmdm-plan').first().waitFor();await has(p.locator('.rmdm-plan').first(),/Bavette/);assert.equal(await p.locator('.rmdm-plan').count(),1);assert.equal(await p.note.count(),0);assert.deepEqual(await drafts(),[['draft',true]]);await p.done();
});
scenario('publication en retard, page rechargée, publiée de nouveau : une seule publication',async()=>{
 const p=await open(),h=holdFirst('publish');await p.btn('Nouvelle suggestion').click();await quick(p,'Plat','Bavette 19');await p.btn('Publier').click();await p.dlg.waitFor();await shorten(p);await p.btn('Publier','dialog').click();await has(p.note,/pas été confirmé/);await p.reload();await p.btn('Vérifier maintenant').click();await p.btn('Vérifier maintenant').waitFor({state:'detached'});await has(p.note,MAY_ARRIVE);
 await p.locator('.rmdm-plan').first().getByRole('button',{name:/Modifier/}).click();await p.btn('Publier').click();await p.btn('Publier','dialog').click();await has(p.toast,/Publiée/);const print=await menuPrint(),x=await h.release(p);assert.equal(x.status,409,x.reply);assert.equal(await menuPrint(),print);assert.equal(await count('plans'),1);assert.equal(Number(await b.db.admin(`select count(*) from private.rm_menu_audit where action='publish'`)),1);await p.done();
});
scenario('requête en retard après vérification et nouvel essai : un seul effet',async()=>{
 await b.plan('a',D.mon,D.sun,MENU());const p=await open();let go,held=0;const hold=new Promise(r=>go=r),late=[];b.gate(c=>c.p_action==='set_override'?(held++,late.push(c),held===1?{hold}:null):null);
 await p.evaluate(()=>{const f=window.setTimeout;window.setTimeout=(a,t,...r)=>{if(t!==15000)return f(a,t,...r);window.setTimeout=f;return f(a,400,...r)}});   // délai court pour ce seul envoi
 await p.btn('Masquer ce midi').click();await has(p.note,/pas été confirmé/);assert.equal(held,1);await p.btn('Vérifier maintenant').click();await has(p.toast,/n’était pas arrivé.*rien n’a été écrit/i);assert.equal(held,1,'jamais renvoyé sans la personne');
 await p.btn('Masquer ce midi').click();await has(p.toast,/Masqué/);const print=await menuPrint();go();for(let i=0;i<80&&!late[0].status;i++)await p.waitForTimeout(50);assert.equal(late[0].status,200,late[0].reply);assert.equal(late[0].p_payload.operation,late[1].p_payload.operation);assert.equal(await menuPrint(),print,'l’envoi en retard ne change plus rien');assert.equal(await count('overrides'),1);await p.done();
});

(async()=>{
 const [i,n]=(process.env.RM_MENU_UI_PART||'1/1').split('/').map(Number),only=process.env.RM_MENU_UI_ONLY;
 const list=scenarios.filter((s,k)=>only?only.split('|').some(o=>s.name.includes(o)):k%n===i-1);assert.ok(list.length,'aucun scénario choisi');
 browser=await chromium.launch({args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});let failed=0;try{b=await start()}catch(e){await browser.close();throw e}
 const roles=async()=>b.db.ok(`select (select count(*) from pg_auth_members m where m.member::regrole::text like 'rm\\_menu%')||'/'||(select count(*) from pg_auth_members m where m.roleid::regrole::text like 'rm\\_menu%' and m.member='postgres'::regrole and m.admin_option and not m.inherit_option and not m.set_option)||'/'||(select count(*) from pg_auth_members m where m.roleid::regrole::text like 'rm\\_menu%')||'/'||(select count(*) from pg_roles r cross join pg_roles x where r.rolname in ('anon','authenticated','service_role','authenticator') and x.rolname like 'rm\\_menu%' and (pg_has_role(r.oid,x.oid,'usage') or pg_has_role(r.oid,x.oid,'set')))||'/'||(select rolcanlogin from pg_roles where rolname='authenticator')||'/'||(select rolcreaterole from pg_roles where rolname='authenticator')||'/'||has_function_privilege('anon','public.rm_menu_public_v1(text)','execute')||'/'||has_function_privilege('authenticated','public.rm_menu_public_v1(text)','execute')||'/'||has_function_privilege('service_role','public.rm_menu_rate_v1(text,integer)','execute')`);
 try{
  const outside=await fingerprint(),h0=await roles();assert.equal(h0,'0/5/5/0/true/false/false/false/false','H0 avant : '+h0);
  for(const s of list){await b.wipe();problems.length=0;const at=Date.now();
   try{await s.run();assert.deepEqual(problems,[],'erreur de page');assert.equal(await fingerprint(),outside,'une donnée hors menu a changé');console.log(`PASS ${s.name} (${Date.now()-at} ms)`)}
   catch(e){failed++;console.log(`FAIL ${s.name}\n     ${String(e.message).replace(/\s*\n\s*/g,' ').slice(0,700)}\n     ${(e.stack||'').split('\n').filter(l=>l.includes('rm-daily-menu.cjs')).slice(0,2).join(' ').trim()}`);for(const c of browser.contexts())await c.close()}}
  assert.equal(await roles(),h0,'H0 après');console.log(`H0 avant = après : ${h0}\nRM-DAILY-MENU-UI ${i}/${n} : ${list.length-failed} réussis, ${failed} en échec`);if(failed)process.exitCode=1;
 }finally{await browser.close();await b.stop()}
})().catch(e=>{console.error(String(e.stack||e).slice(0,2500));process.exitCode=1});

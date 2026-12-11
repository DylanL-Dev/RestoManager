'use strict';
// RM-DESIGN-02 lot 2 — Réception sur tablette, sur fixture en mémoire (aucune base, réseau externe bloqué).
// Vérifie focus visible, contrastes clair/sombre, cibles tactiles et parcours inchangés (recherche, Confirmer, raccourci).
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
const fixture=require('./rm013a-management.cjs');
const out=path.resolve(process.env.BROWSER_ARTIFACTS||'test-results/rm-design-02-lot2');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const configure=s=>{
 s.reservations=[
  {id:id(900),guest_name:'Client fictif A',hotel_room:'204',party_size:2,starts_at:'2032-11-08T11:30:00Z',ends_at:'2032-11-08T12:30:00Z',status:'reserved',notes:'Note fictive',edit_version:id(901)},
  {id:id(902),guest_name:'Client fictif B',hotel_room:null,party_size:4,starts_at:'2032-11-08T12:00:00Z',ends_at:'2032-11-08T13:00:00Z',status:'confirmed',notes:'',edit_version:id(903)}];
 s.assignments=[{reservation_id:id(900),table_id:id(100)},{reservation_id:id(902),table_id:id(102)}];
};
const rgb=s=>{const m=s.match(/\d+(\.\d+)?/g).map(Number);return m.slice(0,3)};
const lum=c=>{const v=c.map(x=>x/255).map(x=>x<=.03928?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2]};
const ratio=(a,b)=>{const[x,y]=[lum(rgb(a)),lum(rgb(b))].sort((p,q)=>q-p);return(x+.05)/(y+.05)};
const styleOf=(page,sel)=>page.locator(sel).first().evaluate(e=>{const c=getComputedStyle(e),r=e.getBoundingClientRect();return {w:r.width,h:r.height,bg:c.backgroundColor,fg:c.color,bd:c.borderTopColor,outline:c.outlineStyle+' '+c.outlineWidth,outlineColor:c.outlineColor,ph:e.tagName==='INPUT'?getComputedStyle(e,'::placeholder').color:null}});

(async()=>{let browser;const results=[];try{
 fs.mkdirSync(out,{recursive:true});await new Promise(r=>fixture.server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+fixture.server.address().port;browser=await chromium.launch({args:['--no-sandbox']});
 for(const width of [768,1024])for(const theme of ['light','dark']){
  const v=await fixture.open(browser,origin,width,'reception',{configure});const page=v.page;
  await page.evaluate(t=>{document.documentElement.dataset.theme=t},theme);
  assert.ok(await page.evaluate(()=>document.documentElement.classList.contains('reception')));
  await page.evaluate(()=>window.RestoScreens.show('reservations'));await page.clock.runFor(400);
  // Recherche : contour ≥ 3:1, texte et indication ≥ 4,5:1, focus clavier 3 px.
  const q=await styleOf(page,'#reservationQuery');
  assert.ok(q.h>=44,'hauteur recherche '+q.h);
  assert.ok(ratio(q.bd,q.bg)>=3,'contour recherche '+ratio(q.bd,q.bg).toFixed(2));
  assert.ok(ratio(q.fg,q.bg)>=4.5&&ratio(q.ph,q.bg)>=4.5,'texte/indication recherche');
  const all=await styleOf(page,'#reservationShowAll');
  assert.ok(all.h>=44&&ratio(all.fg,all.bg)>=4.5,'Toutes les dates');
  await page.locator('#reservationDate').focus();await page.keyboard.press('Tab');
  let focused=await page.evaluate(()=>document.activeElement.id);
  if(focused!=='reservationQuery'){await page.locator('#reservationQuery').focus();await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');focused=await page.evaluate(()=>document.activeElement.id)}
  assert.equal(focused,'reservationQuery');
  const qf=await styleOf(page,'#reservationQuery');
  assert.equal(qf.outline,'solid 3px');assert.ok(ratio(qf.outlineColor,q.bg)>=3,'anneau de focus');
  await page.screenshot({path:path.join(out,`focus-recherche-${width}-${theme}.png`)});
  // Parcours de recherche inchangé.
  await page.keyboard.type('fictif B');await page.clock.runFor(400);
  assert.deepEqual(await page.locator('#reservationList .rmBookingCard').evaluateAll(n=>n.map(e=>/fictif B/.test(e.textContent))),[true]);
  await page.locator('#reservationQuery').fill('');await page.clock.runFor(400);
  assert.equal(await page.locator('#reservationList .rmBookingCard').count(),2);
  // Confirmation d'arrivée : cibles 44 × 44, contraste, aucun débordement de grille.
  const buttons=await page.locator('#reservationList .reservationActionsModern button').evaluateAll(n=>n.filter(e=>e.offsetParent).map(e=>{const r=e.getBoundingClientRect();return [e.className,r.width,r.height]}));
  assert.ok(buttons.length>=3);for(const [c,w,h] of buttons)assert.ok(w>=44&&h>=44,c+' '+w+'×'+h);
  const confirm=page.locator('#reservationList .reservationActionConfirm');assert.equal(await confirm.count(),1);
  const cs=await styleOf(page,'#reservationList .reservationActionConfirm');assert.ok(ratio(cs.fg,cs.bg)>=4.5,'Confirmer '+ratio(cs.fg,cs.bg).toFixed(2));
  const sec=await styleOf(page,'#reservationList .reservationActionSecondary');assert.ok(ratio(sec.fg,sec.bg)>=4.5&&ratio(sec.bd,sec.bg)>=3,'Modifier');
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('#reservationList .rmBookingCard')].every(c=>{const a=c.querySelector('.reservationActionsModern').getBoundingClientRect(),r=c.getBoundingClientRect();return a.right<=r.right+0.5&&c.scrollWidth<=c.clientWidth+1})),'actions contenues dans la carte');
  await confirm.focus();const cf=await styleOf(page,'#reservationList .reservationActionConfirm');assert.equal(cf.outline,'solid 3px');
  await page.screenshot({path:path.join(out,`confirmer-${width}-${theme}.png`)});
  await page.evaluate(()=>{window.__statusCalls=[];window.RestoChangeSharedStatus=async(r,s)=>{window.__statusCalls.push([r.client,s])}});
  await page.keyboard.press('Enter');await page.clock.runFor(400);
  assert.deepEqual(await page.evaluate(()=>window.__statusCalls),[['Client fictif A','confirmed']],'Confirmer garde son action');
  // Raccourci des arrivées attendues (écran Tables).
  await page.evaluate(()=>window.RestoScreens.show('tables'));await page.clock.runFor(400);
  const sc=await styleOf(page,'#upcoming .rmArrivalShortcut');
  assert.ok(sc.w>=44&&sc.h>=44&&ratio(sc.fg,sc.bg)>=4.5&&ratio(sc.bd,sc.bg)>=3,'raccourci arrivée '+JSON.stringify(sc));
  await page.locator('#upcoming .rmArrivalShortcut').first().focus();assert.equal((await styleOf(page,'#upcoming .rmArrivalShortcut')).outline,'solid 3px');
  assert.deepEqual(v.errors,[]);await v.context.close();
  results.push({width,theme,status:'passed',search:{border:+ratio(q.bd,q.bg).toFixed(2),text:+ratio(q.fg,q.bg).toFixed(2)},confirm:+ratio(cs.fg,cs.bg).toFixed(2),targets:buttons.map(b=>b[1]+'×'+b[2])});
  console.log(`PASS Réception tablette ${width} ${theme}`);
 }
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({passed:results.length,failed:0,backend:'fixture en mémoire ; HTTP/WebSocket externes bloqués',results},null,2));
}finally{await browser?.close();fixture.server.closeAllConnections();await new Promise(r=>fixture.server.close(r))}})().catch(e=>{console.error(e);process.exitCode=1});

// RM-RELEASE-05-UX-MOCKUP — preuve de parcours du prototype (hors suite de tests partagée). Usage : node docs/design/rm-release-05-ux/parcours-playwright.cjs
const { chromium } = require('playwright');
const path = require('path');
const FILE = 'file://' + path.join(__dirname, 'live-floor-arrivees-prototype.html');
const OUT = path.join(__dirname, 'captures') + '/';
require('fs').mkdirSync(OUT, {recursive:true});
const errors = [];
const ok = (c, m) => { if (!c) { errors.push(m); console.log('FAIL', m); } else console.log('ok  ', m); };
(async () => {
  const b = await chromium.launch();
  async function open(q, vw = 1240, vh = 1000) {
    const p = await b.newPage({viewport:{width:vw, height:vh}, deviceScaleFactor:1});
    p.on('pageerror', e => errors.push('pageerror ' + e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push('console ' + m.text()); });
    await p.goto(FILE + q); return p;
  }
  const shot = (p, n) => p.locator('#device').screenshot({path: OUT + n + '.png'});
  const T = p => p.locator('#proto');

  // 1. Tablette paysage, serveur, parcours normal
  let p = await open('?device=tablet&theme=light&role=server&scenario=normal');
  ok(await T(p).getByRole('button', {name:'Mon rang'}).getAttribute('aria-pressed') === 'true', 'Mon rang par défaut pour serveur');
  ok(await T(p).locator('.arr').count() === 4, 'Mon rang : 4 arrivées visibles');
  ok(await T(p).getByText('1 autre arrivée hors de votre rang').count() === 1, 'lien hors rang');
  await shot(p, '01-tablette-mon-rang');
  await T(p).getByRole('button', {name:'Tout', exact:true}).click();
  ok(await T(p).locator('.arr').count() === 5, 'Tout : 5 arrivées');
  ok(await T(p).getByText('Hugo l’accompagne').count() === 1, 'client accompagné par autre poste verrouillé');
  await shot(p, '02-tablette-tout');
  await T(p).locator('[data-go=a1]').click();
  ok(await T(p).locator('.recs .rec').count() === 2, 'deux propositions');
  ok((await T(p).locator('[data-install]').innerText()).includes('T9'), 'Installer à T9 par défaut');
  await shot(p, '03-tablette-je-laccompagne');
  await T(p).locator('[data-choose=T14]').click();
  ok((await T(p).locator('[data-install]').innerText()).includes('T14'), 'changement vers proposition 2');
  await T(p).locator('[data-table=T7]').click();
  ok((await T(p).locator('[data-install]').innerText()).includes('T7'), 'autre table choisie sur le plan');
  await T(p).locator('[data-table=T1]').click();
  ok((await T(p).locator('[data-install]').innerText()).includes('T7'), 'table occupée refusée');
  await shot(p, '04-tablette-changer-avant-installer');
  await T(p).locator('[data-choose=T14]').click();
  await T(p).locator('[data-install]').click();
  ok(await T(p).locator('.toast').count() === 1, 'toast après installation');
  ok(await T(p).locator('[data-table=T14].seated').count() === 1, 'T14 installée');
  ok(await T(p).locator('[data-arr=a1]').count() === 0, 'arrivée retirée');
  await shot(p, '05-tablette-retour-plan');
  await T(p).locator('[data-undo]').click();
  ok(await T(p).locator('[data-arr=a1]').count() === 1 && await T(p).locator('[data-table=T14].free').count() === 1, 'annuler restaure');
  await p.close();

  // 2. Conflit
  p = await open('?device=tablet&theme=dark&role=host&scenario=taken');
  await T(p).locator('[data-go=a1]').click();
  await T(p).locator('[data-install]').click();
  ok(await T(p).getByRole('alert').count() === 1, 'alerte table prise');
  ok((await T(p).locator('[data-install]').innerText()).includes('T14'), 'nouvelle proposition T14');
  ok(await T(p).locator('[data-arr]').count() === 0 && await T(p).locator('[data-table=T9].seated').count() === 1, 'rien installé pour client, T9 prise');
  await shot(p, '06-tablette-sombre-table-prise');
  await p.close();

  // 3. Aucun choix
  p = await open('?device=tablet&theme=light&role=host');
  await p.locator('[data-ctl=scenario] [data-v=none]').click();
  ok(await T(p).getByText('Aucune table compatible libre').count() === 1, 'aucun choix affiché');
  ok(await T(p).locator('[data-install]').count() === 0, 'pas de bouton Installer');
  await shot(p, '07-tablette-aucun-choix');
  await p.close();

  // 4. Réception lecture seule
  p = await open('?device=tablet&theme=light&role=reception');
  ok(await T(p).locator('[data-go]').count() === 0 && await T(p).getByText('Consultation · Réception hôtel').count() === 1, 'Réception sans action');
  await T(p).locator('[data-table=T9]').click();
  ok(await T(p).locator('[data-install]').count() === 0, 'Réception : toucher une table ne déclenche rien');
  await shot(p, '08-tablette-reception-hotel-lecture-seule');
  await p.close();

  // 5. Téléphone
  p = await open('?device=phone&theme=light&role=server', 430, 900);
  await shot(p, '09-telephone-plan');
  await T(p).locator('[data-sheet]').last().click();
  await T(p).locator('[data-go=a2]').click();
  await shot(p, '10-telephone-je-laccompagne');
  await p.close();
  p = await open('?device=phone&theme=dark&role=reception', 430, 900);
  await T(p).locator('[data-sheet]').last().click();
  await shot(p, '11-telephone-sombre-reception');
  await p.close();

  // 6. PC
  p = await open('?device=pc&theme=light&role=manager', 1500, 1000);
  ok(await T(p).getByRole('button', {name:'Mon rang'}).count() === 0, 'responsable : Tout uniquement');
  await T(p).locator('[data-go=a4]').click();
  await shot(p, '12-ordinateur-responsable');
  await p.close();

  // 7. Clavier seul
  p = await open('?device=tablet&theme=light&role=server');
  await p.locator('#proto').focus();
  await p.keyboard.press('a');
  ok(await p.evaluate(() => document.activeElement.dataset.k) === 'go-a1', 'A → première arrivée');
  await p.keyboard.press('ArrowDown');
  ok(await p.evaluate(() => document.activeElement.dataset.k) === 'go-a2', '↓ arrivée suivante');
  await p.keyboard.press('ArrowUp'); await p.keyboard.press('Enter');
  ok(await T(p).locator('.recs .rec').count() === 2, 'Entrée → Je l’accompagne');
  await p.keyboard.press('2');
  ok((await T(p).locator('[data-install]').innerText()).includes('T14'), 'touche 2 → T14');
  await p.keyboard.press('Escape');
  ok(await p.evaluate(() => document.activeElement.dataset.k) === 'go-a1' && await T(p).locator('.recs .rec').count() === 0, 'Échap → retour, focus restauré');
  await p.keyboard.press('Enter'); await p.keyboard.press('1');
  await p.locator('#proto [data-install]').focus(); await p.keyboard.press('Enter');
  ok(await T(p).locator('[data-table=T9].seated').count() === 1, 'installation au clavier');
  ok(await p.evaluate(() => document.activeElement.dataset.k) === 't-T9', 'focus sur la table installée (retour au plan)');
  await p.close();

  // 7b. Passage sans réservation
  p = await open('?device=tablet&theme=light&role=host');
  await T(p).locator('[data-walkin]').click();
  ok(await T(p).locator('.pax [aria-checked=true]').innerText() === '2', 'passage : 2 pers. par défaut');
  await T(p).locator('[data-pax="4"]').click();
  await T(p).locator('[data-origin=hotel]').click();
  await T(p).locator('[data-wf=room]').fill('204');
  ok(await T(p).getByText('3 tables libres maintenant').count() === 1, 'passage 4 pers. : tables libres annoncées');
  await shot(p, '13-tablette-passage-formulaire');
  await T(p).locator('[data-walkgo]').click();
  ok(await T(p).locator('.recs .rec').count() === 2, 'passage : deux propositions');
  ok(await T(p).getByText('Passage · sans réservation').count() >= 1 && await T(p).getByText('Ch. 204').count() === 1, 'passage : origine hôtel et chambre');
  await shot(p, '14-tablette-passage-je-laccompagne');
  await T(p).locator('[data-cancel]').click();
  ok(await T(p).locator('[data-pax="4"][aria-checked=true]').count() === 1 && await T(p).locator('[data-arr^=w]').count() === 0, 'retour : formulaire conservé, rien enregistré');
  await T(p).locator('[data-walkgo]').click();
  const pick = (await T(p).locator('[data-install]').innerText()).match(/T\d+/)[0];
  await T(p).locator('[data-install]').click();
  ok(await T(p).locator(`[data-table=${pick}].seated`).count() === 1 && await T(p).locator('.toast').count() === 1, 'passage installé, retour au plan');
  await T(p).locator('[data-walkin]').click();
  await T(p).locator('[data-pax="8"]').click();
  ok(await T(p).getByText('Aucune table maintenant pour 8+ pers.').count() === 1, 'passage 8+ : aucune table annoncée');
  await T(p).locator('[data-walkgo]').click();
  ok(await T(p).locator('[data-install]').count() === 0, 'passage 8+ : pas d’Installer');
  await T(p).locator('[data-wait]').click();
  ok(await T(p).getByText('En attente · pas de table').count() === 1, 'passage 8+ ajouté en attente');
  await shot(p, '15-tablette-passage-en-attente');
  await p.close();
  p = await open('?device=tablet&theme=light&role=server');
  await p.locator('#proto').focus(); await p.keyboard.press('p');
  ok(await p.evaluate(() => document.activeElement.dataset.k) === 'pax-2', 'P → passage, focus sur 2 pers.');
  await p.keyboard.press('ArrowRight');
  ok(await p.evaluate(() => document.activeElement.dataset.k) === 'pax-3', '→ 3 pers. au clavier');
  await p.keyboard.press('Escape');
  ok(await p.evaluate(() => document.activeElement.dataset.k) === 'walkin-open', 'Échap → retour, focus sur Passage');
  await p.close();
  p = await open('?device=phone&theme=dark&role=server', 430, 900);
  await T(p).locator('[data-sheet]').last().click();
  await T(p).locator('[data-walkin]').click();
  await shot(p, '16-telephone-sombre-passage');
  await p.close();
  p = await open('?device=tablet&role=reception');
  ok(await T(p).locator('[data-walkin]').count() === 0, 'Réception : pas de passage');
  await p.close();

  // 8. Page sans défilement horizontal à 390 px
  p = await open('?device=phone', 390, 844);
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390), 'pas de défilement horizontal à 390 px');
  await p.close();
  await b.close();
  console.log(errors.length ? 'ERREURS: ' + errors.join(' | ') : 'TOUT OK');
})();

// RM-COUPDEFEU-UX-01 — preuve de parcours de la maquette (hors suite de tests partagée).
// Usage : node docs/design/rm-coup-de-feu-ux/parcours-playwright.cjs
const { chromium } = require('playwright');
const path = require('path');
const FILE = 'file://' + path.join(__dirname, 'coup-de-feu-harmonisation-prototype.html');
const OUT = path.join(__dirname, 'captures') + '/';
require('fs').mkdirSync(OUT, { recursive: true });
const errors = [];
const ok = (c, m) => { if (!c) { errors.push(m); console.log('FAIL', m); } else console.log('ok  ', m); };
const VIEW = { phone: [520, 1040], tablet: [1180, 920], desktop: [1520, 1060] };

(async () => {
  const b = await chromium.launch();
  async function open(q) {
    const dev = new URLSearchParams(q).get('device') || 'phone';
    const [w, h] = VIEW[dev];
    const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dev === 'phone' ? 2 : 1 });
    p.on('pageerror', e => errors.push('pageerror ' + e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push('console ' + m.text()); });
    await p.goto(FILE + q);
    return p;
  }
  const shot = (p, n) => p.locator('#device').screenshot({ path: OUT + n + '.png', animations: 'disabled' });
  const P = p => p.locator('#proto');
  const active = p => p.evaluate(() => document.activeElement?.textContent.trim() || document.activeElement?.getAttribute('aria-label'));
  const noHScroll = async (p, m) => ok(await P(p).evaluate(el => [...el.querySelectorAll('.body,.pk-body,.dlg')].every(n => n.scrollWidth <= n.clientWidth + 1)), m);

  // —— Écran 2 : hiérarchie des actions (téléphone) ——
  let p = await open('?device=phone&theme=light&screen=sheet&state=meal');
  ok(await P(p).locator('.acts .btn.main').count() === 1, 'repas en cours : une seule action principale');
  ok((await P(p).locator('.acts .btn.main').innerText()).includes('Modifier'), 'repas en cours : Modifier principale');
  ok(await P(p).locator('[data-act=release].quiet-danger').count() === 1, 'repas en cours : Libérer secondaire, texte rouge');
  await noHScroll(p, 'téléphone : pas de défilement horizontal');
  await shot(p, '01-telephone-fiche-repas-clair');
  for (const [st, label, n] of [['over', 'Libérer T6', 3], ['norights', 'Libérer T6', 1]]) {
    await p.goto(FILE + `?device=phone&theme=light&screen=sheet&state=${st}`);
    ok(await P(p).locator('.acts .btn.main').count() === 1 && (await P(p).locator('.acts .btn.main').innerText()).includes(label), `${st} : ${label} principale`);
    ok(await P(p).locator('.acts .btn').count() === n, `${st} : ${n} bouton(s)`);
  }
  await shot(p, '03-telephone-fiche-modification-indisponible');
  await p.goto(FILE + '?device=phone&theme=light&screen=sheet&state=readonly');
  ok(await P(p).locator('.acts').count() === 0, 'consultation : aucune action');
  await p.goto(FILE + '?device=phone&theme=dark&screen=sheet&state=over');
  await shot(p, '02-telephone-fiche-depart-sombre');

  // —— Écran 1 : dialogue de libération ——
  await P(p).getByRole('button', { name: 'Libérer T6' }).click();
  const dlg = P(p).getByRole('alertdialog', { name: 'Libérer T6 ?' });
  ok(await dlg.count() === 1, 'dialogue intégré alertdialog nommé');
  ok(await active(p) === 'Annuler', 'focus initial sur Annuler');
  await p.keyboard.press('Shift+Tab');
  ok(await active(p) === 'Libérer T6', 'Maj+Tab boucle dans le dialogue');
  await p.keyboard.press('Tab');
  ok(await active(p) === 'Annuler', 'Tab reste dans le dialogue');
  await shot(p, '04-telephone-liberation-sombre');
  await p.keyboard.press('Escape');
  ok(await P(p).getByRole('alertdialog').count() === 0, 'Échap annule');
  ok(await active(p) === 'Libérer T6', 'focus rendu au bouton Libérer');
  await P(p).getByRole('button', { name: 'Libérer T6' }).click();
  await P(p).locator('.scrim').click({ position: { x: 20, y: 20 } });
  ok(await P(p).getByRole('alertdialog').count() === 0, 'voile = Annuler');
  // glissement vers le bas sur la poignée
  await P(p).getByRole('button', { name: 'Libérer T6' }).click();
  await p.waitForTimeout(300);
  const g = await P(p).locator('[data-grip]').boundingBox();
  await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await p.mouse.down();
  await p.mouse.move(g.x + g.width / 2, g.y + 140, { steps: 6 }); await p.mouse.up();
  ok(await P(p).getByRole('alertdialog').count() === 0, 'glisser vers le bas = Annuler');
  await P(p).getByRole('button', { name: 'Libérer T6' }).click();
  await P(p).getByRole('alertdialog').getByRole('button', { name: 'Libérer T6' }).click();
  ok(await P(p).locator('[aria-busy=true]').count() === 1, 'envoi : aria-busy');
  ok(await P(p).locator('.dlg button:disabled').count() === 2, 'envoi : boutons verrouillés');
  await p.keyboard.press('Escape');
  ok(await P(p).getByRole('alertdialog').count() === 1, 'envoi : Échap sans effet');
  await p.waitForSelector('#proto .toast');
  ok((await P(p).locator('.toast').innerText()).includes('T6 libérée'), 'toast T6 libérée + Annuler');
  ok(await active(p) === 'Famille Morel', 'focus rendu au titre de la fiche');
  await p.close();

  p = await open('?device=phone&theme=light&screen=release&dlg=ready');
  await shot(p, '05-telephone-liberation-clair');
  await p.goto(FILE + '?device=phone&theme=light&screen=release&dlg=error');
  ok(await P(p).getByRole('alert').count() === 1, 'service changé : role=alert');
  ok(await P(p).locator('.dlg .btn').count() === 1, 'service changé : seul Fermer');
  await shot(p, '06-telephone-liberation-service-change');
  await p.goto(FILE + '?device=phone&theme=light&screen=release&dlg=before');
  await shot(p, '00-avant-alerte-navigateur');
  await p.close();

  // —— Écran 3 : table de destination ——
  p = await open('?device=phone&theme=light&screen=sheet&state=meal');
  await P(p).getByRole('button', { name: 'Changer de table' }).click();
  const rg = P(p).getByRole('radiogroup');
  ok(await rg.getByRole('radio', { checked: true }).getAttribute('data-choice') === '', 'Conserver T6 sélectionné par défaut');
  ok(await active(p) === 'T6Conserver la table actuelleSalle · 4 places', 'focus sur la table actuelle');
  await noHScroll(p, 'sélecteur téléphone : pas de défilement horizontal');
  const fs = await P(p).locator('.tile b').first().evaluate(e => parseFloat(getComputedStyle(e).fontSize));
  const ss = await P(p).locator('.tile span').first().evaluate(e => parseFloat(getComputedStyle(e).fontSize));
  ok(fs >= 2 * ss, `numéro dominant (${fs}px) vs secondaire (${ss}px)`);
  const tb = await P(p).locator('.tile').first().boundingBox();
  ok(tb.height >= 44 && tb.width >= 44, 'cible tactile ≥ 44 px');
  await shot(p, '07-telephone-destination-clair');
  await p.keyboard.press('ArrowDown');
  ok(await rg.getByRole('radio', { checked: true }).getAttribute('data-choice') === 'T2', 'flèche : T2');
  await P(p).getByRole('radio', { name: 'T12, Véranda, 6 places' }).click();
  ok(await P(p).getByText('Changement de salle · Salle → Véranda').count() === 1, 'changement de salle signalé');
  await P(p).getByRole('button', { name: 'Déplacer vers T12' }).click();
  ok(await P(p).getByRole('button', { name: 'Confirmer T6 → T12' }).count() === 1, 'validation en deux temps');
  ok(await active(p) === 'Retour', 'focus sur Retour (choix sûr)');
  await shot(p, '08-telephone-destination-confirmation');
  await P(p).getByRole('button', { name: 'Confirmer T6 → T12' }).click();
  ok((await P(p).locator('.toast').innerText()).includes('T12'), 'déplacement demandé');
  await P(p).getByRole('button', { name: 'Changer de table' }).click();
  await P(p).getByRole('button', { name: 'Terrasse', exact: true }).click();
  ok(await P(p).locator('.tile').count() === 2, 'filtre Terrasse : 2 tables');
  await p.keyboard.press('Escape');
  ok(await P(p).getByRole('dialog').count() === 0 && await active(p) === 'Changer de table', 'Échap ferme, focus rendu');
  await p.goto(FILE + '?device=phone&theme=dark&screen=move&choice=T9');
  await shot(p, '09-telephone-destination-sombre');
  await p.close();

  // —— Tablette et ordinateur ——
  for (const [q, n] of [
    ['?device=tablet&theme=light&screen=sheet&state=over', '10-tablette-fiche-depart-clair'],
    ['?device=tablet&theme=dark&screen=release', '11-tablette-liberation-sombre'],
    ['?device=tablet&theme=light&screen=move&choice=T11', '12-tablette-destination-clair'],
    ['?device=desktop&theme=light&screen=release', '13-ordinateur-liberation-clair'],
    ['?device=desktop&theme=dark&screen=sheet&state=meal', '14-ordinateur-fiche-sombre'],
    ['?device=desktop&theme=dark&screen=move&choice=T3%20%2B%20T4', '15-ordinateur-destination-sombre'],
  ]) {
    p = await open(q);
    await noHScroll(p, n + ' : pas de défilement horizontal');
    if (q.includes('screen=sheet')) ok(await P(p).locator('.acts .btn.main').count() === 1, n + ' : une action principale');
    await shot(p, n);
    await p.close();
  }

  // —— Mouvement réduit ——
  p = await b.newPage({ viewport: { width: 520, height: 1040 }, reducedMotion: 'reduce' });
  await p.goto(FILE + '?device=phone&theme=light&screen=release');
  ok(await P(p).evaluate(el => getComputedStyle(el).getPropertyValue('--dur').trim() === '0ms'), 'mouvement réduit : durées à 0');
  await p.close();

  await b.close();
  console.log(errors.length ? `\n${errors.length} échec(s)` : '\nTous les contrôles passent.');
  process.exit(errors.length ? 1 : 0);
})();

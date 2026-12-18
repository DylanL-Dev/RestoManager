'use strict';
/* RM-RECEPTION-UX — preuves de parcours de la maquette Réception (Chromium/Playwright).
 * Lancement depuis la racine du dépôt : node docs/design/rm-reception-ux/preuves-parcours.cjs
 * (après npm ci pour axe-core ; environnement cloud : PW_CHROMIUM=/opt/pw-browsers/chromium).
 * Sert le dépôt en local (lecture seule), joue les parcours sur PC / tablette / téléphone en clair
 * et sombre, enregistre des captures dans ./captures et écrit preuves-resultats.json.
 * Aucun réseau externe : toute requête hors du serveur local fait échouer la preuve. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../../..');
const OUT = path.join(__dirname, 'captures');
const PAGE = '/docs/design/rm-reception-ux/index.html';
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
if (!fs.existsSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'))) throw new Error('npm ci requis (axe-core)');

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail: detail === undefined ? null : detail });
  if (!ok) { failed += 1; console.error('ÉCHEC', name, detail === undefined ? '' : JSON.stringify(detail)); }
  else console.log('ok  ', name);
}
function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const VIEWPORTS = [
  { key: 'pc', viewport: { width: 1440, height: 900 }, hasTouch: false, frame: 1280 },
  { key: 'tablette', viewport: { width: 834, height: 1112 }, hasTouch: true, frame: 834 },
  { key: 'telephone', viewport: { width: 390, height: 844 }, hasTouch: true, frame: 390 }
];
// Vocabulaire interdit dans l'espace Réception (#360) : ni tables, ni rangs, ni fusions, ni Live Floor, ni Coup de feu.
const FORBIDDEN = /\b(tables?|rangs?|fusions?|live floor|coup de feu|plan de salle)\b/i;

async function shot(page, name, full) {
  await page.waitForTimeout(280);
  if (full) await page.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 76 });
  else await page.locator('#stage').screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 76 });
}
async function axe(page, label) {
  await page.waitForTimeout(300);
  await page.addScriptTag({ url: '/node_modules/axe-core/axe.min.js' }); // même origine : respecte la CSP
  const r = await page.evaluate(async () => {
    const ctx = document.querySelector('#dlg[open]') || document.querySelector('#stage');
    const out = await window.axe.run(ctx, { resultTypes: ['violations'] });
    return out.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => ({ id: v.id, n: v.nodes.length, t: v.nodes[0] && v.nodes[0].target }));
  });
  check(`axe sans violation grave · ${label}`, r.length === 0, r);
}
async function layout(page, label, touch) {
  const m = await page.evaluate((isTouch) => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const stage = document.querySelector('#stage');
    const inner = stage.scrollWidth - stage.clientWidth;
    const navUl = document.querySelector('.rmrx-nav ul');
    const navGap = navUl ? Math.round(stage.getBoundingClientRect().width - navUl.getBoundingClientRect().width) : 0;
    const small = [];
    if (isTouch) {
      document.querySelectorAll('#app button, #app input:not([type="radio"]), #app [role="tab"], #app label.rmrx-slot, #app label.rmrx-pill span, #dlg[open] button').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width && r.height && (r.height < 43.5 || r.width < 43.5)) small.push((el.textContent || el.name || el.getAttribute('aria-label') || '').trim().slice(0, 30));
      });
    }
    return { overflow, inner, small, navGap, phone: stage.getBoundingClientRect().width < 600 };
  }, touch);
  check(`pas de défilement horizontal · ${label}`, m.overflow <= 0 && m.inner <= 0, m);
  if (m.phone) check(`navigation pleine largeur (téléphone) · ${label}`, m.navGap <= 2, m.navGap);
  if (touch) check(`cibles ≥ 44 px · ${label}`, m.small.length === 0, m.small);
}
async function noForbidden(page, label) {
  const txt = await page.locator('#app').innerText();
  const hit = txt.match(FORBIDDEN);
  check(`aucune table / rang / fusion / Live Floor / Coup de feu · ${label}`, !hit, hit && hit[0]);
}
const st = (page) => page.evaluate(() => window.__rmrxDemo.state());
async function typePin(page, pin) { for (const d of pin) await page.keyboard.press(d); }
const NAVV = { 'Réservations': 'suivi', 'Nouvelle': 'new', 'Disponibilités': 'dispo', 'Notifications': 'notifs' };
const nav = (page, label) => page.locator(`.rmrx-nav-b[data-v="${NAVV[label]}"]`).click();

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const external = [];

  for (const vp of VIEWPORTS) {
    for (const theme of ['light', 'dark']) {
      const label = `${vp.key}/${theme === 'light' ? 'clair' : 'sombre'}`;
      const tag = `${vp.key}-${theme === 'light' ? 'clair' : 'sombre'}`;
      const ctx = await browser.newContext({ viewport: vp.viewport, hasTouch: vp.hasTouch, colorScheme: theme, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.on('request', (r) => { if (!r.url().startsWith(base) && !r.url().startsWith('data:')) external.push(r.url()); });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(base + PAGE);
      await page.waitForSelector('#h1');
      const frame = { pc: 'pc', tablette: 'tablet', telephone: 'phone' }[vp.key];
      await page.selectOption('#labFrame', frame);
      await page.selectOption('#labTheme', theme);
      await page.waitForTimeout(450); // fin de la transition de largeur du gabarit
      const w = await page.evaluate(() => document.querySelector('#stage').getBoundingClientRect().width);
      check(`gabarit ${vp.frame} px appliqué · ${label}`, Math.abs(w - Math.min(vp.frame, vp.viewport.width - (vp.key === 'telephone' ? 16 : 32))) <= 2, w);

      // 1. Ouverture du poste (#359) : onglet Réception, profils Réception
      const tabs = (await page.locator('[role="tab"]').allTextContents()).map((t) => t.trim()).join('|');
      check(`trois espaces (#359) · ${label}`, tabs === 'Restaurant|Réception|Administration', tabs);
      check(`Réception sélectionnée · ${label}`, await page.locator('#tab-reception').getAttribute('aria-selected') === 'true');
      check(`icônes Lucide rendues · ${label}`, await page.locator('#app svg.rmemp-i').count() > 5);
      await page.focus('#tab-reception');
      await page.keyboard.press('ArrowLeft');
      check(`onglets aux flèches · ${label}`, await page.evaluate(() => document.activeElement.id) === 'tab-restaurant');
      await page.keyboard.press('ArrowRight');
      await layout(page, `ouverture ${label}`, vp.hasTouch);
      await axe(page, `ouverture ${label}`);
      await shot(page, `${tag}-01-ouverture-reception`);

      // 2. PIN : erreur puis succès au clavier
      await page.locator('[data-act="pick"][data-id="sarah"]').click();
      await typePin(page, '1111');
      check(`PIN erroné annoncé · ${label}`, /Encore 2 essais/.test(await page.locator('#pinMsg').innerText()));
      await typePin(page, '2580');
      let s = await st(page);
      check(`session Réception ouverte · ${label}`, s.screen === 'app' && s.session && s.session.id === 'sarah' && s.view === 'suivi', s);
      check(`focus sur le titre · ${label}`, await page.evaluate(() => document.activeElement.id) === 'h1');

      // 3. Suivi
      check(`réservations du jour listées · ${label}`, await page.locator('.rmrx-res').count() === 5);
      await noForbidden(page, `suivi ${label}`);
      await layout(page, `suivi ${label}`, vp.hasTouch);
      await axe(page, `suivi ${label}`);
      await shot(page, `${tag}-02-suivi`);
      await page.fill('#q', '214');
      check(`recherche par chambre · ${label}`, await page.locator('.rmrx-res').count() === 1 && await page.evaluate(() => document.activeElement.id) === 'q');
      await page.fill('#q', '');

      // 4. Nouvelle réservation (Alt+N) → créneau complet → alternatives
      await page.keyboard.press('Alt+n');
      check(`Alt+N ouvre la création · ${label}`, (await st(page)).view === 'new' && await page.evaluate(() => document.activeElement.id) === 'f-name');
      await page.keyboard.type('Mme Fontaine');
      await page.fill('#f-room', '209');
      await page.locator('[data-act="pax"][data-d="1"]').click();
      check(`couverts ajustés · ${label}`, (await page.locator('#paxOut').innerText()).trim() === '3 couverts');
      await page.locator('.rmrx-slot:has(input[value="20:15"])').click();
      check(`créneau complet → alternatives · ${label}`, await page.locator('.rmrx-alt').isVisible() && await page.locator('[data-act="alt"]').count() >= 2);
      await noForbidden(page, `création ${label}`);
      await layout(page, `alternatives ${label}`, vp.hasTouch);
      await axe(page, `alternatives ${label}`);
      await shot(page, `${tag}-03-alternatives-complet`);
      // Clavier : les flèches parcourent les créneaux (groupe radio natif)
      await page.focus('input[name="time"][value="20:15"]');
      await page.keyboard.press('ArrowLeft');
      check(`créneaux aux flèches · ${label}`, await page.evaluate(() => document.activeElement.name === 'time' && document.activeElement.value === '20:00' && document.activeElement.checked));

      // 5. Créneau affiché disponible, complété ailleurs avant confirmation → alternatives proposées
      await page.locator('button[type="submit"]').click();
      await page.waitForSelector('#altH');
      check(`course : créneau complété ailleurs · ${label}`, /vient d’être complété/.test(await page.locator('#altH').innerText()));
      await shot(page, `${tag}-04-alternatives-apres-verification`);
      const altTime = await page.locator('[data-act="alt"]').first().getAttribute('data-v');
      await page.locator('[data-act="alt"]').first().click();
      await page.locator('button[type="submit"]').click();
      await page.waitForSelector('.rmrx-res.is-new');
      s = await st(page);
      const created = s.reservations.find((r) => r.name === 'Mme Fontaine');
      check(`réservation créée sur l’alternative · ${label}`, created && created.time === altTime && created.pax === 3 && s.view === 'suivi', created);
      check(`notification de confirmation · ${label}`, s.unread >= 3, s.unread);
      await layout(page, `confirmation ${label}`, vp.hasTouch);
      await shot(page, `${tag}-05-creation-confirmee`);

      // 6. Conflit de chambre
      await nav(page, 'Nouvelle');
      await page.fill('#f-name', 'M. Haddad');
      await page.fill('#f-room', '214');
      await page.locator('.rmrx-slot:has(input[value="21:00"])').click();
      await page.locator('button[type="submit"]').click();
      check(`conflit de chambre signalé · ${label}`, /chambre 214 a déjà une réservation/.test(await page.locator('#formErr').innerText()) && await page.evaluate(() => document.activeElement.id) === 'f-room');
      await axe(page, `conflit ${label}`);

      // 7. Disponibilités
      await nav(page, 'Disponibilités');
      check(`disponibilités en couverts · ${label}`, await page.locator('.rmrx-av-row').count() >= 10);
      await noForbidden(page, `disponibilités ${label}`);
      await layout(page, `disponibilités ${label}`, vp.hasTouch);
      await axe(page, `disponibilités ${label}`);
      await shot(page, `${tag}-06-disponibilites`);
      await page.locator('[data-act="aday"][data-v="1"]').click();
      await page.locator('[data-act="book"]').first().click();
      s = await st(page);
      check(`« Réserver » pré-remplit le créneau · ${label}`, s.view === 'new' && await page.locator('input[name="time"]:checked').count() === 1);

      // 8. Notification du restaurant (changement d'heure)
      await page.click('#labNotif');
      s = await st(page);
      const okafor = s.reservations.find((r) => r.id === 'r4');
      check(`heure modifiée par le restaurant · ${label}`, okafor.time === '20:45' && okafor.status === 'moved', okafor);
      check(`badge de notifications · ${label}`, (await page.locator('.rmrx-count').innerText()).trim() === String(s.unread));
      await nav(page, 'Notifications');
      check(`ouvrir la liste efface le badge · ${label}`, await page.locator('.rmrx-count').count() === 0 && await page.locator('.rmrx-notifs li[data-unread="true"]').count() === s.unread);
      await noForbidden(page, `notifications ${label}`);
      await layout(page, `notifications ${label}`, vp.hasTouch);
      await axe(page, `notifications ${label}`);
      await shot(page, `${tag}-07-notifications`);

      // 9. Annulation (dialogue, Échap puis confirmation)
      await nav(page, 'Réservations');
      await page.locator('[data-act="cancel"][data-id="r3"]').click();
      check(`dialogue d’annulation modal · ${label}`, await page.locator('#dlg[open]').count() === 1 && await page.evaluate(() => document.activeElement.textContent.trim()) === 'Garder');
      await layout(page, `annulation ${label}`, vp.hasTouch);
      await axe(page, `annulation ${label}`);
      await shot(page, `${tag}-08-annulation`, true);
      await page.keyboard.press('Escape');
      check(`Échap ferme et rend le focus · ${label}`, await page.locator('#dlg[open]').count() === 0 && await page.evaluate(() => document.activeElement.dataset.act === 'cancel'));
      await page.locator('[data-act="cancel"][data-id="r3"]').click();
      await page.locator('#dlg button[value="ok"]').click();
      s = await st(page);
      check(`réservation annulée · ${label}`, s.reservations.find((r) => r.id === 'r3').status === 'cancelled');

      // 10. Hors connexion
      await page.click('#labNet');
      check(`bandeau hors connexion · ${label}`, await page.locator('.rmrx-offline').isVisible());
      check(`actions d’écriture coupées · ${label}`, await page.locator('[data-act="edit"]:not([disabled]), [data-act="cancel"]:not([disabled]), .rmrx-pane-h [data-v="new"]:not([disabled])').count() === 0);
      await nav(page, 'Disponibilités');
      check(`disponibilités à revérifier · ${label}`, await page.locator('.rmrx-av-row[data-st="stale"]').count() >= 10 && await page.locator('[data-act="book"]').count() === 0);
      await layout(page, `hors connexion ${label}`, vp.hasTouch);
      await axe(page, `hors connexion ${label}`);
      await shot(page, `${tag}-09-hors-connexion`);
      await page.click('#labNet');

      // 11. Verrouillage Alt+V puis reprise par PIN
      await page.focus('#h1');
      await page.keyboard.press('Alt+v');
      check(`Alt+V verrouille · ${label}`, (await st(page)).screen === 'locked');
      await typePin(page, '2580');
      check(`reprise par PIN · ${label}`, (await st(page)).screen === 'app');

      // 12. Refus d'accès (serveur simulé)
      await page.selectOption('#labDeny', 'tables');
      await page.click('#labDenyGo');
      s = await st(page);
      check(`refus action de table · ${label}`, s.screen === 'denied' && s.deny === 'tables' && s.session);
      await layout(page, `refus ${label}`, vp.hasTouch);
      await axe(page, `refus ${label}`);
      await shot(page, `${tag}-10-refus-action-table`);
      await page.locator('[data-act="back-app"]').click();
      await page.selectOption('#labDeny', 'est');
      await page.click('#labDenyGo');
      check(`refus autre établissement · ${label}`, (await st(page)).deny === 'est' && !/Brasserie/.test(await page.locator('#app').innerText()));
      await page.locator('[data-act="back-app"]').click();
      await page.selectOption('#labDeny', 'revoked');
      await page.click('#labDenyGo');
      await nav(page, 'Réservations');
      await page.locator('[data-act="edit"]').first().click();
      s = await st(page);
      check(`droits retirés : action refusée, session fermée · ${label}`, s.screen === 'denied' && s.deny === 'revoked' && !s.session, s.screen);
      await shot(page, `${tag}-11-refus-droits-retires`);
      await page.locator('[data-act="switch"]').click();
      await page.selectOption('#labDeny', 'role');
      await page.click('#labDenyGo');
      s = await st(page);
      check(`profil Serveur refusé en lien direct · ${label}`, s.screen === 'denied' && s.deny === 'role' && !s.session);
      await shot(page, `${tag}-12-refus-profil-serveur`);

      // Hygiène
      const storage = await page.evaluate(() => localStorage.length + sessionStorage.length);
      check(`aucun stockage navigateur · ${label}`, storage === 0, storage);
      check(`aucune erreur JavaScript · ${label}`, errors.length === 0, errors);
      await ctx.close();
    }
  }
  check('aucune requête hors serveur local', external.length === 0, external);
  await browser.close(); srv.close();
  const ok = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(__dirname, 'preuves-resultats.json'), JSON.stringify({
    mission: 'RM-RECEPTION-UX', navigateur: 'Chromium (Playwright)', total: results.length, reussies: ok, echecs: failed, verifications: results
  }, null, 2) + '\n');
  console.log(`\n${ok}/${results.length} vérifications réussies`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

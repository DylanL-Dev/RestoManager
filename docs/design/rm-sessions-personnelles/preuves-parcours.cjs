'use strict';
/* RM-RELEASE-05-SESSIONS-UX — preuves de parcours de la maquette (Chromium/Playwright).
 * Lancement depuis la racine du dépôt : node docs/design/rm-sessions-personnelles/preuves-parcours.cjs
 * Sert le dépôt en local (lecture seule), joue les parcours sur PC / tablette / téléphone en clair
 * et sombre, enregistre des captures dans ./captures et écrit preuves-resultats.json.
 * Aucun réseau externe : toute requête hors du serveur local fait échouer la preuve. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../../..');
const OUT = path.join(__dirname, 'captures');
const PAGE = '/docs/design/rm-sessions-personnelles/index.html';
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
  { key: 'pc', viewport: { width: 1440, height: 900 }, hasTouch: false },
  { key: 'tablette', viewport: { width: 834, height: 1112 }, hasTouch: true },
  { key: 'telephone', viewport: { width: 390, height: 844 }, hasTouch: true }
];

async function shot(page, name) {
  await page.waitForTimeout(260);
  await page.locator('#stage').screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 78 });
}
async function axe(page, label) {
  await page.waitForTimeout(320); // laisse finir l'apparition du message éphémère
  await page.addScriptTag({ url: '/node_modules/axe-core/axe.min.js' }); // même origine : respecte la CSP de la maquette
  const r = await page.evaluate(async () => {
    const out = await window.axe.run(document.querySelector('#stage'), { resultTypes: ['violations'] });
    return out.violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => ({ id: v.id, n: v.nodes.length, t: v.nodes[0] && v.nodes[0].target }));
  });
  check(`axe sans violation grave · ${label}`, r.length === 0, r);
}
async function layoutChecks(page, label, touch) {
  const m = await page.evaluate((isTouch) => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const small = [];
    if (isTouch) {
      document.querySelectorAll('#app button, #app input, #app [role="tab"]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width && r.height && (r.height < 43.5 || r.width < 43.5) && el.type !== 'radio' && el.type !== 'checkbox') small.push((el.textContent || el.name || '').trim().slice(0, 30));
      });
    }
    return { overflow, small };
  }, touch);
  check(`pas de défilement horizontal · ${label}`, m.overflow <= 0, m.overflow);
  if (touch) check(`cibles ≥ 44 px · ${label}`, m.small.length === 0, m.small);
}
const state = (page) => page.evaluate(() => window.__rmssDemo.state());
async function typePin(page, pin) { for (const d of pin) await page.keyboard.press(d); }

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  // Dans l'environnement cloud, le Chromium préinstallé : PW_CHROMIUM=/opt/pw-browsers/chromium
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const external = [];

  for (const vp of VIEWPORTS) {
    for (const theme of ['light', 'dark']) {
      const label = `${vp.key}/${theme === 'light' ? 'clair' : 'sombre'}`;
      const ctx = await browser.newContext({ viewport: vp.viewport, hasTouch: vp.hasTouch, colorScheme: theme, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.on('request', (r) => { if (!r.url().startsWith(base) && !r.url().startsWith('data:')) external.push(r.url()); });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(base + PAGE);
      await page.waitForSelector('#h1');
      const tag = `${vp.key}-${theme === 'light' ? 'clair' : 'sombre'}`;

      // 1. Écran commun : Restaurant / Réception / Administration
      const tabs = await page.locator('[role="tab"]').allTextContents();
      check(`trois espaces proposés · ${label}`, tabs.map((t) => t.trim()).join('|') === 'Restaurant|Réception|Administration', tabs);
      check(`icônes Lucide rendues · ${label}`, await page.locator('#app svg.rmemp-i').count() > 5);
      await layoutChecks(page, `accueil ${label}`, vp.hasTouch);
      await axe(page, `accueil ${label}`);
      await shot(page, `${tag}-01-choix-restaurant`);

      // 2. Clavier : flèches sur les onglets
      await page.focus('#tab-restaurant');
      await page.keyboard.press('ArrowRight');
      check(`flèche droite → Réception · ${label}`, await page.locator('#tab-reception').getAttribute('aria-selected') === 'true');
      check(`focus suit l’onglet · ${label}`, await page.evaluate(() => document.activeElement.id) === 'tab-reception');
      await page.keyboard.press('ArrowLeft');

      // 3. PIN serveur : erreur puis succès au clavier
      await page.click('[data-act="pick"][data-id="lea"]');
      check(`PIN : focus sur le clavier · ${label}`, await page.evaluate(() => document.activeElement.classList.contains('rmemp-key')));
      check(`PIN : aucun champ de saisie · ${label}`, await page.locator('#app input').count() === 0);
      await typePin(page, '1111');
      check(`PIN erroné annoncé · ${label}`, /Encore 2 essais/.test(await page.locator('#pinMsg').textContent()));
      check(`PIN : chiffres absents du DOM · ${label}`, !(await page.locator('#app').innerHTML()).includes('1111'));
      await layoutChecks(page, `PIN ${label}`, vp.hasTouch);
      await axe(page, `PIN erreur ${label}`);
      await shot(page, `${tag}-02-pin-erreur`);
      await typePin(page, '2580');
      let s = await state(page);
      check(`session serveur ouverte · ${label}`, s.screen === 'session' && s.session.id === 'lea');
      const ids = await page.locator('.rmss-table-id').allTextContents();
      check(`serveur limité à son rang (T1–T4) · ${label}`, ids.join(',') === 'T1,T2,T3,T4', ids);
      await layoutChecks(page, `session serveur ${label}`, vp.hasTouch);
      await axe(page, `session serveur ${label}`);
      await shot(page, `${tag}-03-session-serveur`);

      // 4. Verrouillage (Alt+V) puis reprise par PIN
      await page.keyboard.press('Alt+v');
      s = await state(page);
      check(`verrouillage clavier Alt+V · ${label}`, s.screen === 'locked');
      await axe(page, `verrouillé ${label}`);
      await shot(page, `${tag}-04-verrouille`);
      await typePin(page, '2580');
      check(`reprise après PIN · ${label}`, (await state(page)).screen === 'session');

      // 5. Perte de connexion
      await page.click('#labNet');
      check(`bandeau hors ligne · ${label}`, await page.locator('.rmss-offline').count() === 1);
      check(`actions suspendues hors ligne · ${label}`, await page.locator('.rmss-table .rmemp-btn:not([disabled])').count() === 0);
      await layoutChecks(page, `hors ligne ${label}`, vp.hasTouch);
      await axe(page, `hors ligne ${label}`);
      await shot(page, `${tag}-05-perte-connexion`);
      await page.click('#labNet');

      // 6. Changer d'utilisateur → retour au choix
      await page.click('[data-act="switch"]');
      check(`retour au choix · ${label}`, (await state(page)).screen === 'home' && (await state(page)).session === null);

      if (vp.key === 'pc' || theme === 'dark') {
        // 7. Accueil Restaurant : tout l'établissement
        await page.click('[data-act="pick"][data-id="ines"]');
        await typePin(page, '2580');
        check(`accueil Restaurant voit les 10 tables · ${label}`, await page.locator('.rmss-table').count() === 10);
        await shot(page, `${tag}-06-session-accueil-restaurant`);
        await page.click('[data-act="switch"]');

        // 8. Réception : droits distincts, aucune action de table
        await page.click('#tab-reception');
        await page.click('[data-act="pick"][data-id="sarah"]');
        await typePin(page, '2580');
        const btns = await page.locator('#app .rmss-pane button').allTextContents();
        check(`Réception sans action sur les tables · ${label}`, await page.locator('.rmss-table').count() === 0 && !btns.some((b) => /Installer|Libérer|Placer/.test(b)), btns);
        await axe(page, `session Réception ${label}`);
        await shot(page, `${tag}-07-session-reception`);
        await page.click('[data-act="switch"]');

        // 9. Administration : accès protégé, PIN refusé
        await page.click('#tab-admin');
        await shot(page, `${tag}-08-administration-protegee`);
        await page.click('[data-act="admin"]');
        await page.fill('input[name="id"]', 'responsable@exemple.test');
        await page.fill('input[name="pw"]', '2580');
        await page.click('.rmss-form button[type="submit"]');
        check(`PIN refusé pour l’administration · ${label}`, /ne donne pas accès/.test(await page.locator('#adminErr').textContent()) && (await state(page)).screen === 'admin-login');
        await axe(page, `admin PIN refusé ${label}`);
        await shot(page, `${tag}-09-admin-pin-refuse`);
        await page.fill('input[name="pw"]', 'mot-de-passe-fictif');
        await page.click('.rmss-form button[type="submit"]');
        check(`administration ouverte par l’accès protégé · ${label}`, (await state(page)).session && (await state(page)).session.admin === true);
        await layoutChecks(page, `admin ${label}`, vp.hasTouch);
        await axe(page, `admin ${label}`);
        await shot(page, `${tag}-10-gestion-profils`);
        await page.keyboard.press('Alt+v');
        s = await state(page);
        check(`verrouiller l’admin ferme la session (pas de reprise par PIN) · ${label}`, s.screen === 'home' && s.session === null);

        // 10. Trois erreurs → profil verrouillé
        await page.click('#tab-restaurant');
        await page.click('[data-act="pick"][data-id="hugo"]');
        await typePin(page, '0000'); await typePin(page, '0001'); await typePin(page, '0002');
        check(`3 erreurs → clavier bloqué · ${label}`, await page.locator('.rmemp-key[data-act="digit"]:not([disabled])').count() === 0 && /Trop d’essais/.test(await page.locator('#pinMsg').textContent()));
        await shot(page, `${tag}-11-profil-verrouille`);
        await page.keyboard.press('Escape');
        check(`Échap → retour au choix, profil marqué verrouillé · ${label}`, (await state(page)).screen === 'home' && await page.locator('[data-id="hugo"][aria-disabled="true"]').count() === 1);

        // 11. Association du poste
        await page.selectOption('#labStation', 'unpaired');
        check(`poste non associé : aucun profil · ${label}`, await page.locator('.rmss-profile').count() === 0);
        await axe(page, `non associé ${label}`);
        await shot(page, `${tag}-12-poste-non-associe`);
        await page.click('[data-act="admin"]');
        await page.fill('input[name="id"]', 'responsable@exemple.test');
        await page.fill('input[name="pw"]', 'mot-de-passe-fictif');
        await page.click('.rmss-form button[type="submit"]');
        await shot(page, `${tag}-13-association-poste`);
        await page.click('.rmss-form button[type="submit"]');
        s = await state(page);
        check(`association → profils de l’établissement · ${label}`, s.station === 'A' && await page.locator('.rmss-profile').count() === 4);

        // 12. Isolation : poste d'un autre établissement
        await page.selectOption('#labStation', 'B');
        const names = await page.locator('.rmss-profile b').allTextContents();
        check(`poste Brasserie : aucun profil des Tilleuls · ${label}`, names.length === 2 && !names.some((n) => /Léa|Inès|Hugo|Nora/.test(n)), names);
        await page.selectOption('#labStation', 'revoked');
        check(`association révoquée : aucun profil · ${label}`, await page.locator('.rmss-profile').count() === 0);
      }

      const storage = await page.evaluate(() => ({ l: localStorage.length, s: sessionStorage.length }));
      check(`aucun stockage navigateur · ${label}`, storage.l === 0 && storage.s === 0, storage);
      check(`aucune erreur JavaScript · ${label}`, errors.length === 0, errors);
      await ctx.close();
    }
  }

  // Gabarits simulés dans une fenêtre PC (sélecteur « Gabarit »)
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(base + PAGE);
    await page.waitForSelector('#h1');
    for (const f of ['phone', 'tablet', 'pc']) {
      await page.selectOption('#labFrame', f);
      await page.waitForTimeout(400);
      const w = await page.locator('#stage').evaluate((el) => Math.round(el.getBoundingClientRect().width));
      check(`gabarit ${f} appliqué (${w}px)`, { phone: 390, tablet: 834, pc: 1280 }[f] === w, w);
    }
    await ctx.close();
  }

  check('aucune requête réseau externe', external.length === 0, external.slice(0, 5));
  await browser.close();
  srv.close();
  fs.writeFileSync(path.join(__dirname, 'preuves-resultats.json'), JSON.stringify({ total: results.length, echecs: failed, resultats: results }, null, 2) + '\n');
  console.log(`\n${results.length - failed}/${results.length} vérifications réussies`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });

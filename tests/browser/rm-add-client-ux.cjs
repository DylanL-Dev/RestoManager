'use strict';
// RM-ADD-CLIENT-UX — montage réel de ui/add-client/ dans Chromium avec un adaptateur fictif.
// Lancer : node tests/browser/rm-add-client-ux.cjs   (captures si BROWSER_ARTIFACTS est défini)
const fs = require('node:fs'); const path = require('node:path'); const http = require('node:http');
const assert = require('node:assert/strict'); const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'); const out = process.env.BROWSER_ARTIFACTS;

const HOST = `<!doctype html><html lang="fr" data-theme="__THEME__"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/add-client/add-client.css">
<style>body{margin:0;background:var(--rmds-canvas)}main{max-width:1180px;margin:0 auto;padding:16px}</style></head>
<body><main id="host"></main><script type="module">
import { mountAddClient } from '/ui/add-client/add-client-view.mjs';
// Données fictives : places et affluence inventées pour le test uniquement.
const FREE = { '19:00': 30, '19:15': 22, '19:30': 9, '19:45': 0, '20:00': 14, '20:15': 7, '20:30': 18, '20:45': 24, '21:00': 26, '21:15': 28, '21:30': 30, '21:45': 12 };
window.__calls = { evaluate: 0, submit: [] };
const adapter = {
  services: () => [{ key: 'lunch', label: 'Déjeuner', enabled: true }, { key: 'dinner', label: 'Dîner', enabled: true }],
  slotTimes: (date, service) => service === 'dinner' ? Object.keys(FREE) : ['12:00', '12:15', '12:30', '12:45', '13:00'],
  async evaluateSlots({ guests, times }) {
    window.__calls.evaluate++;
    await new Promise(r => setTimeout(r, 30));
    return times.map(time => { const free = FREE[time] ?? 20; return { time, state: free < guests ? 'full' : 'available', limited: free >= guests && free < guests + 4, rush: time === '20:30' || time === '12:30' }; });
  },
  async holdTable({ guests }) { window.__held = true; return { label: guests <= 2 ? 'Table 4 · 2 places' : guests <= 4 ? 'Table 6 · 4 places' : 'Table 9 · 6 places' }; },
  isHeld: () => window.__held === true,
  async releaseTable() { window.__held = false; window.__calls.released = (window.__calls.released ?? 0) + 1; },
  async chooseTable() { return null; },
  mentions: { available: false, reason: 'Mentions client (VIP, habitué, occasion) non enregistrables : contrat serveur en attente d’activation.' },
  async submit(request) { window.__calls.submit.push(request); return { ok: true }; },
};
window.__view = mountAddClient(document.getElementById('host'), { adapter, today: '2026-12-23', initial: { guests: 4 }, onBack() {}, onCancel() {}, onDone() { window.__done = true; } });
</script></body></html>`;

const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/host.html') { res.setHeader('Content-Type', 'text/html'); res.end(HOST.replace('__THEME__', url.searchParams.get('theme') === 'dark' ? 'dark' : 'light')); return; }
  const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(root + path.sep) || file.includes(path.sep + '.git')) { res.writeHead(404); res.end(); return; }
  fs.readFile(file, (err, data) => { if (err) { res.writeHead(404); res.end(); return; } res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); res.end(data); });
});

// Portrait, paysage et plein écran (fenêtre PC sans barre du navigateur : 1920 × 1080).
const VIEWS = [['telephone', { width: 390, height: 844 }, true], ['telephone-paysage', { width: 844, height: 390 }, true], ['tablette', { width: 820, height: 1180 }, true],
  ['tablette-paysage', { width: 1180, height: 820 }, true], ['pc', { width: 1440, height: 900 }, false], ['pc-plein-ecran', { width: 1920, height: 1080 }, false]];

/** Réponses pilotées à la main : tardives, en erreur, malformées, double envoi. */
async function races(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '/host.html');
  await page.evaluate(async () => {
    window.__view.destroy();
    const { mountAddClient } = await import('/ui/add-client/add-client-view.mjs');
    const gate = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
    const log = window.log = { slots: [], tables: [], submits: [], released: 0 };
    window.held = false;
    const adapter = {
      services: () => [{ key: 'dinner', label: 'Dîner', enabled: true }], slotTimes: () => ['20:00', '20:15'],
      evaluateSlots: (q, { signal }) => { const g = gate(); log.slots.push({ q, signal, ...g }); return g.promise; },
      holdTable: (q, { signal }) => { const g = gate(); log.tables.push({ q, signal, ...g }); return g.promise; },
      isHeld: () => window.held, releaseTable: async () => { log.released++; },
      submit: q => { const g = gate(); log.submits.push({ q, ...g }); return g.promise; },
    };
    window.answer = (i, state = 'available') => log.slots.at(i).resolve(['20:00', '20:15'].map(time => ({ time, state })));
    window.again = () => mountAddClient(document.getElementById('host'), { adapter, today: '2026-12-23', roomDelay: 0, initial: { room: '225' }, onDone: () => { window.done = (window.done ?? 0) + 1; } });
    window.view = window.again();
  });
  const run = fn => page.evaluate(fn), tick = () => page.evaluate(() => new Promise(r => setTimeout(r, 30)));
  const slot = page.locator('.rmac-slot[data-value="20:00"]'), submit = page.locator('.rmac-submit');
  // Une réponse périmée (2 couverts) arrive après la demande suivante (4) : ignorée.
  await page.getByRole('button', { name: '4 couverts' }).click();
  assert.deepEqual(await run(() => [log.slots.length, log.slots[0].signal.aborted, log.slots[1].q.guests]), [2, true, 4]);
  await run(() => answer(1, 'full')); await tick(); await run(() => answer(0)); await tick();
  assert.match(await slot.innerText(), /Complet/);
  // Erreur puis réponse malformée : rien de réservable, relance possible.
  for (const act of [() => log.slots.at(-1).reject(new Error('x')), () => log.slots.at(-1).resolve({ nope: true })]) {
    await run(() => view.refresh()); await run(act); await tick();
    assert.equal(await page.locator('.rmac-slot').count(), 0);
    await submit.click(); assert.equal(await run(() => log.submits.length), 0);
    await page.getByRole('button', { name: 'Réessayer' }).waitFor();
  }
  await page.getByRole('button', { name: 'Réessayer' }).click(); await run(() => answer(-1)); await tick();
  // Table : la réponse d'une heure abandonnée ne revient pas dans le récapitulatif.
  await slot.click(); await page.locator('.rmac-slot[data-value="20:15"]').click();
  await run(() => { log.tables[1].resolve({ label: 'Table 9' }); }); await tick();
  await run(() => { log.tables[0].resolve({ label: 'Table 1' }); }); await tick();
  assert.match(await page.locator('.rmac-table').innerText(), /Table 9/);
  assert.match(await page.locator('.rmac-table').innerText(), /proposée/i, 'pas de maintien annoncé sans preuve');
  // Chambre modifiée, réponse en attente : le clic attend le verdict de CETTE saisie. Refusé : motif, rien d'envoyé.
  const triple = () => run(() => { const b = document.querySelector('.rmac-submit'); b.click(); b.click(); document.querySelector('.rmac-form').requestSubmit?.(); });
  await page.locator('input[name="room"]').fill('226'); await tick();
  await triple(); assert.deepEqual([await run(() => log.submits.length), await submit.innerText(), await submit.isDisabled()], [0, 'Vérification…', true]);
  await run(() => answer(-1, 'room_conflict')); await tick();
  assert.equal(await run(() => log.submits.length), 0); assert.match(await page.locator('.rmac-alert').innerText(), /Réservation non enregistrée : 20:15 n’est plus disponible \(.+\)\. Choisissez un autre créneau/);
  assert.equal(await page.locator('input[name="room"]').inputValue(), '226');
  await run(() => view.refresh()); await run(() => answer(-1)); await tick(); await page.locator('.rmac-slot[data-value="20:15"]').click(); await run(() => log.tables.at(-1).resolve({ label: 'Table 9' })); await tick();
  // Lecture en erreur puis « à revérifier » : l'attente continue ; la mise à jour favorable suffit, sans second clic, et le refus du serveur reste visible.
  await run(() => view.refresh()); await triple(); await run(() => log.slots.at(-1).reject(new Error('x'))); await tick(); assert.equal(await submit.innerText(), 'Vérification…');
  await run(() => view.refresh()); await run(() => answer(-1, 'stale')); await tick(); assert.equal(await run(() => log.submits.length), 0);
  await run(() => view.refresh()); await run(() => answer(-1)); await tick();
  assert.deepEqual(await run(() => [log.submits.length, log.submits[0].q.room, log.submits[0].q.time]), [1, '226', '20:15'], 'un seul envoi, pour la saisie vérifiée');
  // Seuil redevenu inconnu juste avant la création : rien n'est parti, l'attente reprend, puis un refus ordinaire s'arrête là.
  await run(() => log.submits[0].resolve({ ok: false, pending: true, message: 'Seuil' })); await tick(); assert.equal(await submit.innerText(), 'Vérification…');
  await run(() => answer(-1)); await tick(); assert.equal(await run(() => log.submits.length), 2);
  await run(() => log.submits[1].resolve({ ok: false, message: 'Refus fictif' })); await tick(); assert.match(await page.locator('.rmac-alert').innerText(), /Refus fictif/);
  await run(() => answer(-1)); await tick(); assert.equal(await run(() => log.submits.splice(0).length), 2, 'aucune relance après un vrai refus');
  // Allergie trop longue : refus visible, texte intact.
  await page.locator('textarea[name="allergies"]').fill('x'.repeat(501)); await submit.click();
  assert.equal(await run(() => log.submits.length), 0);
  assert.match(await page.locator('.rmac-info').innerText(), /501 caractères pour 500/);
  assert.equal((await page.locator('textarea[name="allergies"]').inputValue()).length, 501);
  await page.locator('textarea[name="allergies"]').fill('Noix');
  // Double envoi, puis échec : la saisie reste, puis succès unique.
  await run(() => { const b = document.querySelector('.rmac-submit'); b.click(); b.click(); document.querySelector('.rmac-form').requestSubmit?.(); });
  assert.equal(await run(() => log.submits.length), 1);
  await run(() => log.submits[0].resolve({ ok: false, message: 'Refus fictif' })); await tick();
  assert.match(await page.locator('.rmac-alert').innerText(), /Refus fictif/);
  assert.equal(await page.locator('input[name="room"]').inputValue(), '226');
  await run(() => answer(-1)); await tick();
  await submit.click(); await run(() => log.submits[1].resolve({ ok: true })); await tick();
  assert.equal(await run(() => window.done), 1);
  await run(() => { view.destroy(); view.destroy(); });
  assert.equal(await page.locator('#host > *').count(), 0);
  // Écran fermé pendant l'attente (compte changé, départ) : la réponse favorable tardive n'envoie rien.
  await run(() => { log.submits.splice(0); window.view = again(); }); await run(() => answer(-1)); await tick(); await slot.click(); await run(() => view.refresh()); await submit.click();
  await run(() => view.destroy()); await run(() => answer(-1)); await page.waitForTimeout(500); assert.equal(await run(() => log.submits.length), 0);
  assert.deepEqual(errors, []);
  await context.close();
}
let passed = 0;
(async () => {
  let browser;
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    for (const [name, viewport, touch] of VIEWS) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: name.startsWith('telephone'), colorScheme: theme, reducedMotion: theme === 'dark' ? 'reduce' : 'no-preference' });
      await context.route('**/*', route => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
      const page = await context.newPage(); const errors = [];
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(base + '/host.html?theme=' + theme);
      await page.locator('.rmac-slot[data-tone]').first().waitFor();
      await page.waitForFunction(() => !document.querySelector('.rmac-slots[aria-busy="true"]'));

      // Ordre de saisie et états des créneaux (4 couverts).
      const steps = await page.locator('h2.rmac-step, .rmac-info-toggle .rmac-step').evaluateAll(n => n.map(e => e.firstChild.textContent.trim()));
      assert.deepEqual(steps.filter(t => /^\d ·|Combien/.test(t)), ['1 · Qui', '2 · Quand', 'Combien', '3 · Créneau', '4 · Pour le service']);
      const full = page.locator('.rmac-slot[data-value="19:45"]');
      if (name !== 'telephone' || await full.count()) { assert.equal(await full.isDisabled(), true); assert.match(await full.innerText(), /Complet/); }
      assert.match(await page.locator('.rmac-slot[data-value="20:15"]').innerText(), /Limité/);

      // Créneau en affluence : une seule alerte avant le bouton, résolue en un geste.
      await page.locator('.rmac-slot[data-value="20:30"]').click();
      const alert = page.locator('.rmac-alert');
      await alert.waitFor();
      assert.equal(await page.locator('.rmac-alert').count(), 1);
      assert.match(await alert.innerText(), /Beaucoup d’arrivées vers 20:30/);
      const alertBox = await alert.boundingBox(), submitBox = await page.locator('.rmac-submit').boundingBox();
      assert.ok(alertBox.y < submitBox.y, 'alert above the submit button');
      await alert.getByRole('button', { name: 'Proposer 20:45 au client' }).click();
      await page.waitForFunction(() => !document.querySelector('.rmac-alert'));
      assert.equal(await page.locator('.rmac-slot[data-value="20:45"]').getAttribute('aria-pressed'), 'true');
      await page.locator('.rmac-table').getByText('Table 6 · 4 places').waitFor();
      // « Maintenue » suit la preuve : maintien expiré, la table redevient une proposition.
      assert.match(await page.locator('.rmac-table').innerText(), /maintenue pour vous/i);
      await page.evaluate(() => { window.__held = false; });
      await page.locator('.rmac-table').getByText('Table proposée').waitFor();
      assert.doesNotMatch(await page.locator('.rmac-recap').innerText(), /maintenue/);

      // Couverts : recalcul et heure remise à zéro.
      const evaluations = await page.evaluate(() => window.__calls.evaluate);
      await page.getByRole('button', { name: '6 couverts' }).click();
      await page.waitForFunction(n => window.__calls.evaluate > n && !document.querySelector('.rmac-slots[aria-busy="true"]'), evaluations);
      assert.equal(await page.locator('.rmac-slot[aria-pressed="true"]').count(), 0);
      assert.ok(await page.evaluate(() => window.__calls.released) >= 1, 'maintien libéré au changement de couverts');
      assert.match(await page.locator('.rmac-compact strong, .rmac-rows').first().innerText(), /6 couverts/);

      // Téléphone : 9 créneaux puis « Voir 3 autres horaires ».
      if (name === 'telephone') {
        assert.equal(await page.locator('.rmac-slot').count(), 9);
        await page.getByRole('button', { name: 'Voir 3 autres horaires' }).click();
        assert.equal(await page.locator('.rmac-slot').count(), 12);
      } else assert.equal(await page.locator('.rmac-slot').count(), 12);

      // Pour le service : replié sauf sur PC ; mentions affichées mais non enregistrables ici.
      const toggle = page.locator('.rmac-info-toggle');
      if (viewport.width >= 1024) assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      else { assert.equal(await toggle.getAttribute('aria-expanded'), 'false'); await toggle.click(); }
      await page.locator('textarea[name="allergies"]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('.lfx-mentions [data-mention-flag="vip"]').isDisabled(), true);
      assert.match(await page.locator('.lfx-hint--warn').innerText(), /en attente d’activation/);

      // Validation : la chambre manque → message et focus ; puis envoi sans table ni mention.
      await page.locator('.rmac-slot[data-value="21:00"]').click();
      await page.locator('textarea[name="allergies"]').fill('Arachides');
      await page.locator('.rmac-submit').click();
      assert.equal(await page.evaluate(() => document.activeElement?.name), 'room');
      assert.equal(await page.locator('input[name="room"]').getAttribute('aria-invalid'), 'true');
      const reads = await page.evaluate(() => window.__calls.evaluate);
      await page.locator('input[name="room"]').fill('225');
      // Nouvelle chambre : le verdict précédent ne vaut plus, il est relu avant l'envoi.
      await page.waitForFunction(n => window.__calls.evaluate > n && !document.querySelector('.rmac-slots[aria-busy="true"]'), reads);
      assert.equal(await page.locator('.rmac-slot[data-value="21:00"]').getAttribute('aria-pressed'), 'true');
      await page.locator('.rmac-submit').dblclick();
      await page.waitForFunction(() => window.__done === true);
      assert.equal(await page.evaluate(() => window.__calls.submit.length), 1);
      const sent = await page.evaluate(() => window.__calls.submit.at(-1));
      assert.deepEqual(sent, { kind: 'hotel', name: '', guests: 6, date: '2026-12-23', service: 'dinner', time: '21:00', notes: '', room: '225', allergies: 'Arachides' });

      // Mise en page : aucun débordement, cibles tactiles ≥ 44 px, thème appliqué.
      const layout = await page.evaluate(() => {
        const small = [...document.querySelectorAll('.rmac button:not([hidden]), .rmac input:not([type="radio"]), .rmac .lfx-occ')]
          .filter(e => e.offsetParent && !e.closest('.rmac-cal'))
          .map(e => [e.getBoundingClientRect().height, e.className || e.name || e.textContent.trim()])
          .filter(([h]) => h < 43.5);
        return { overflow: document.documentElement.scrollWidth - innerWidth, small, bg: getComputedStyle(document.querySelector('.rmac-card')).backgroundColor };
      });
      assert.equal(layout.overflow, 0, 'no horizontal overflow');
      assert.deepEqual(layout.small, [], 'touch targets');
      assert.equal(layout.bg, theme === 'dark' ? 'rgb(18, 38, 31)' : 'rgb(255, 255, 255)');
      assert.deepEqual(errors, []);
      if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, `rmac-${name}-${theme}.png`), fullPage: true }); }
      await context.close(); passed++;
      console.log(`PASS ${name} ${theme}`);
    }
    await races(browser, base);
    console.log('PASS réponses tardives, verdict absent, double envoi');
    await require('./rm-add-client-mobile.cjs').run(browser); // cadrage et stabilité sur petit écran, page réelle
    console.log(`rm-add-client-ux browser: ${passed}/${VIEWS.length * 2} passed`);
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { await browser?.close(); server.close(); }
})();

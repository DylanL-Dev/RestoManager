'use strict';
/* LF-ONBOARDING-01 — parcours réels au doigt et au clavier, quatre formats, clair et sombre, axe, zéro réseau. */
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path'), {chromium} = require('playwright');
const root = path.resolve(__dirname, '../..'), types = {'.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml'};
const server = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); return r.end(); } r.writeHead(200, {'content-type': (types[path.extname(f)] || 'application/octet-stream') + '; charset=utf-8'}); r.end(fs.readFileSync(f)); });
const SIZES = {telephone: [390, 844], 'tablette-portrait': [834, 1112], 'tablette-paysage': [1112, 834], ordinateur: [1440, 900]};
const PATHS = {
  server: [['pin', ['profile', 'key:2', 'key:5', 'key:8', 'key:0', '>']], ['lock', ['lock', '>']], ['escort-server', ['accompany', '>', 'choose:2', 'install']], ['release', ['table:1', 'release', 'release-yes', '>']], ['rooms-station', ['table:8', '>', 'back', 'stale', '>', 'stale']], ['+walkin', ['>', 'open-walkin', 'walk-table:3', 'walkin-install', '>']], ['+walkin-limits', ['open-walkin', '>', 'case:couple:self', 'case:hotel:manager', 'case:group:manager', 'case:second:manager', '>']]],
  host: [['escort-host', ['accompany:r1', '>', 'choose:2', 'install']], ['rooms-station', ['table:8', '>', 'back', 'stale', '>', 'stale']]],
  reception: [['book', ['pax:+', 'pax:+', 'slot:19:30', '=204', 'book', '>']], ['alternatives', ['slot:19:15', '>', 'slot:19:30']]],
  manager: [['team', ['open', '=draft', 'team-save', '>']], ['device', ['pair', '>', 'pair-done', '>']], ['rooms', ['room:veranda', 'room-apply:reserve', '>']], ['+passages', ['>', '>', '>']]]
};
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + server.address().port, axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); let checks = 0, browser;
  try {
    browser = await chromium.launch({args: ['--no-sandbox'], executablePath: process.env.LF_CHROMIUM || undefined});
    for (const [name, [width, height]] of Object.entries(SIZES)) for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({viewport: {width, height}, colorScheme, hasTouch: name !== 'ordinateur', reducedMotion: 'reduce', bypassCSP: true}), page = await context.newPage(), errors = [], out = []; page.setDefaultTimeout(8000);
      page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && errors.push(m.text())); page.on('request', q => { if (!q.url().startsWith(base) || q.method() !== 'GET') out.push(q.url()); });
      await page.goto(base + '/ui/learning/index.html'); await page.waitForSelector('.lfl-main'); await page.addScriptTag({content: axe});
      const audit = async label => {
        const bad = await page.evaluate(async () => { const r = await window.axe.run('.lfl', {runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa']}); const o = r.violations.map(v => v.id + ' ' + v.nodes[0].target + ' ' + (v.nodes[0].any[0]?.message || '')); if (document.documentElement.scrollWidth > innerWidth) o.push('débordement'); for (const b of document.querySelectorAll('.lfl button')) { const q = b.getBoundingClientRect(); if (q.width && q.height < 43.5) o.push('petit bouton ' + b.textContent); } return o; });
        assert.deepEqual(bad, [], `${name} ${colorScheme} ${label}`); checks++;
      };
      await audit('métiers');
      for (const [role, lessons] of Object.entries(PATHS)) {
        await page.click(`[data-go=role][data-v=${role}]`); await audit(role);
        for (const [key, moves] of lessons) {
          const id = key.replace('+', ''); if (key !== id) await page.click('[data-go=mode][data-v=full]');
          await page.click(`.lfl-lesson[data-v=${id}]`);
          for (const m of moves) {
            if (m === '>') await page.click('[data-go=next]'); else if (m === '=204') await page.fill('[data-in=room-number]', '204'); else if (m === '=draft') { await page.fill('[data-in=draft-name]', 'Sacha'); await page.fill('[data-in=draft-pin]', '1111'); }
            else { const i = m.indexOf(':'); await page.locator(i < 0 ? `[data-sim=${m}]` : `[data-sim=${m.slice(0, i)}][data-v="${m.slice(i + 1)}"]`).first().click(); }
            if (name === 'telephone') await audit(id + ' ' + m);
          }
          assert.equal(await page.locator('.lfl-main').getAttribute('data-page'), 'done', `${name} ${id}`); await audit(id + ' terminé'); await page.locator('[data-go=home]').last().click();
        }
        assert.equal(await page.locator('.lfl-up button').count(), 0); await page.click('[data-go=roles]');
      }
      assert.ok(await page.evaluate(() => document.querySelector('.lfl-logo').naturalWidth > 0), 'logo officiel chargé');
      await page.click('[data-go=demo]'); for (let i = 1; i <= 5; i++) { await page.click(`[data-go=demo-go][data-v="${i}"]`); assert.equal(await page.locator('.lfl-tabs:visible').count(), 0, 'visite : aucun Passage'); await audit('démo ' + i); } await page.keyboard.press('Escape');
      assert.equal(await page.locator('.rm-confetti').count(), 0, 'mouvement réduit : aucun confetti'); assert.deepEqual(errors, []); assert.deepEqual(out, []); assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage).filter(k => !k.startsWith('livefloor:learning:v1:')), sessionStorage.length, document.cookie]), [[], 0, ''], 'aucun stockage du service'); assert.doesNotMatch(await page.evaluate(() => JSON.stringify({...localStorage})), /Martin|Durand|Sacha|204|2580/); await context.close();
    }
    const page = await (await browser.newContext({viewport: {width: 1200, height: 800}})).newPage(); page.setDefaultTimeout(8000); await page.goto(base + '/ui/learning/index.html?metier=server'); await page.click('.lfl-lesson[data-v=pin]');
    await page.focus('[data-sim=profile]'); await page.keyboard.press('Enter'); await page.keyboard.type('2580'); await page.click('[data-go=next]'); assert.equal(await page.locator('.rm-confetti').count(), 1, 'premier exercice fêté'); await page.waitForTimeout(2300); assert.equal(await page.locator('.rm-confetti').count(), 0);
    await page.reload(); await page.waitForSelector('.lfl-lesson[data-v=pin] .ok'); assert.equal(await page.evaluate(() => fetch('/README.md').then(() => 'ouvert', () => 'bloqué')), 'bloqué', 'CSP sans réseau');
    console.log(JSON.stringify({formats: Object.keys(SIZES).length, themes: 2, controles: checks, resultat: 'PASS'}));
  } finally { await browser?.close(); server.close(); server.closeAllConnections(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

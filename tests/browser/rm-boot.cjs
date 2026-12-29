'use strict';
// RM-DESIGN-01 : écran de démarrage LiveFloor sur la vraie page connectée. Données fictives, aucun accès extérieur.
// L'attente est retenue côté test (réponse du pont ou de la lecture), jamais dans l'application.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright'), fixture = require('./rm013a-management.cjs');
const out = path.resolve(process.env.BROWSER_ARTIFACTS || 'test-results/rm-boot'), pass = t => console.log('PASS ' + t);
const gate = () => { let open; const wait = new Promise(r => { open = r; }); return { wait, open }; };
const L = '#integrationLoading', status = page => page.locator(L + ' > p').first();

/** Ouvre la page avec ses deux attentes sous contrôle : session (pont), puis établissement (première lecture). */
async function start(browser, origin, { width = 390, height = 844, theme = 'light', role = 'fb_admin', motion = 'no-preference', bridge, block, prepare } = {}) {
  const session = gate(), data = gate(), ready = gate(); let page, context;
  const hooked = { newContext: async options => { context = await browser.newContext({ ...options, reducedMotion: motion }); const create = context.newPage.bind(context);
    context.newPage = async () => { page = await create();
      await page.route('**/supabase-service-bridge.js*', async route => { await session.wait; return bridge ? route.fulfill({ contentType: 'text/javascript', body: bridge }) : route.fallback(); });
      if (block) await page.route(block.url, route => block.on ? route.abort() : route.fallback());
      await prepare?.(page); ready.open(); return page; };
    return context; } };
  const opened = fixture.open(hooked, origin, width, role, { height, colorScheme: theme, query: async (spec, query) => { await data.wait; return query(spec); } });
  opened.catch(() => {}); await ready.wait; page.setDefaultTimeout(15000); await page.locator(L + '[data-rm-boot]').waitFor({ state: 'attached' });
  return { page, context, session, data, opened, finish: async () => { session.open(); data.open(); const v = await opened; assert.deepEqual(v.errors, []); return v; } };
}
/** Tout est visible, entier et lisible ; rien du service n'apparaît dessous. */
async function check(page, name) {
  const r = await page.evaluate(sel => {
    const root = document.querySelector(sel), shown = [...root.querySelectorAll('strong, p, button, .rm-boot-mark, .rm-boot-bar')].filter(n => n.getClientRects().length && getComputedStyle(n).visibility === 'visible' && getComputedStyle(n.parentElement).opacity !== '0');
    const lum = c => c.match(/[\d.]+/g).slice(0, 3).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0), bg = lum(document.documentElement.dataset.theme === 'dark' || matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light' ? '16, 40, 33' : '16, 63, 53') + .012;
    return { out: shown.filter(n => { const b = n.getBoundingClientRect(); return b.left < 0 || b.top < 0 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1 || (!n.matches('.rm-boot-bar') && n.scrollWidth > n.clientWidth + 1); }).map(n => n.className || n.textContent), low: shown.filter(n => n.childElementCount === 0 && n.textContent).filter(n => (lum(getComputedStyle(n).color) + .05) / (bg + .05) < 4.5).map(n => n.textContent), old: /RestoManager/.test(root.textContent), service: getComputedStyle(document.querySelector('header.top')).visibility };
  }, L);
  // Le thème, appliqué après coup, ne doit pas effacer le fond.
  for (const theme of [null, 'light', 'dark']) assert.match(await page.evaluate(([sel, t]) => { const h = document.documentElement, old = h.dataset.theme; if (t) h.dataset.theme = t; const v = getComputedStyle(document.querySelector(sel)).backgroundImage; if (old === undefined) delete h.dataset.theme; else h.dataset.theme = old; return v; }, [L, theme]), /gradient/, name + ' fond ' + theme);
  assert.deepEqual(r, { out: [], low: [], old: false, service: 'hidden' }, name);
}
// Capture directe : page.screenshot attend document.fonts.ready, qui ne se résout pas sous Chromium 141 tant que la page est retenue.
async function shot(page, name) { const cdp = await page.context().newCDPSession(page); const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, name + '.png'), data, 'base64'); await cdp.detach(); }
const help = page => page.locator('.rm-boot-help').evaluate(n => getComputedStyle(n).visibility);

async function normal(browser, origin, format, slowToo) {
  const [name, width, height, theme, role] = format, s = await start(browser, origin, { width, height, theme, role }), { page } = s, t0 = Date.now(), id = `${name}-${theme}`;
  assert.equal(await page.locator(L + ' strong').textContent(), 'LiveFloor'); assert.equal(await status(page).textContent(), 'Vérification de la session…'); assert.equal(await page.locator(L).getAttribute('role'), 'status');
  assert.equal(await help(page), 'hidden', 'Aide absente pour tous, lecteurs d’écran compris'); await page.waitForTimeout(1000); await check(page, id); await shot(page, 'normal-' + id);
  if (slowToo) {
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.rm-boot-help')).visibility === 'visible', null, { timeout: 12000 }); assert.ok(Date.now() - t0 > 6500, 'Pas avant une vraie attente');
    await check(page, id + ' long'); assert.ok((await page.locator('.rm-boot-retry').boundingBox()).height >= 44); await shot(page, 'longue-' + id); await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.className), 'rm-boot-retry', 'Action atteinte au clavier');
  }
  s.session.open(); await page.waitForFunction(() => /^Session vérifiée/.test(document.querySelector('#integrationLoading > p').textContent)); assert.match(await status(page).textContent(), role === 'reception' ? /espace Réception/ : /espace Restaurant/);
  await check(page, id + ' session'); await shot(page, 'session-' + id);
  await s.finish(); assert.equal(await page.locator(L).count(), 0); await page.locator('.rm-boot-exit').waitFor({ state: 'detached', timeout: 2000 }); assert.equal(await page.locator('header.top').isVisible(), true);
  await s.context.close(); pass(`${id} (${role}) : session, espace${slowToo ? ', attente longue' : ''}, ouverture`);
}

async function offline(browser, origin) {
  const s = await start(browser, origin, { prepare: page => page.addInitScript(() => { let on = true; Object.defineProperty(navigator, 'onLine', { get: () => on }); window.__net = v => { on = v; window.dispatchEvent(new Event(v ? 'online' : 'offline')); }; }) }), { page } = s;
  await page.evaluate(() => window.__net(false)); assert.match(await status(page).textContent(), /hors ligne/); assert.equal(await help(page), 'visible'); assert.equal(await page.locator('.rm-boot-slow').isVisible(), false); await check(page, 'hors ligne'); await shot(page, 'hors-ligne');
  await page.evaluate(() => window.__net(true)); assert.equal(await status(page).textContent(), 'Vérification de la session…'); await s.finish(); await s.context.close(); pass('Hors ligne : dit clairement, puis reprise de l’état réel');
}
async function failure(browser, origin, url, name) {
  const block = { url, on: true }, s = await start(browser, origin, { theme: 'dark', width: 834, height: 1112, block }), { page } = s; s.session.open(); s.data.open();
  await page.locator(L + '[data-state="error"]').waitFor(); assert.match(await status(page).textContent(), /n’a pas pu se charger/); assert.equal(await page.locator('.rm-boot-bar').isVisible(), false); await check(page, name); await shot(page, 'erreur-tablette-dark');
  assert.equal(await page.locator('header.top').isVisible(), false, 'Aucun contournement'); block.on = false; await page.locator('.rm-boot-retry').click(); await s.opened; assert.equal(await page.locator(L).count(), 0); await s.context.close(); pass(name + ' : erreur visible, Actualiser rouvre normalement');
}
async function refused(browser, origin) {
  const s = await start(browser, origin, { bridge: 'export const requireStaff=async()=>{throw Error("Session refusée")};export const supabase={auth:{}},subscribeSharedService=0,loadSharedService=0;' }), { page } = s; await page.evaluate(() => { new MutationObserver(() => { if (!document.getElementById('integrationLoading')) sessionStorage.setItem('leak', '1'); }).observe(document.body, { childList: true }); });
  s.session.open(); await page.waitForURL('**/login.html*'); assert.equal(await page.evaluate(() => sessionStorage.getItem('leak')), null, 'L’écran tient jusqu’à la redirection'); await s.context.close(); pass('Session refusée : retour à la connexion, service jamais montré');
}
async function reduced(browser, origin) {
  const s = await start(browser, origin, { motion: 'reduce' }), { page } = s, names = () => page.evaluate(() => [...new Set(document.getAnimations().filter(a => a.effect.target.closest('#integrationLoading, .rm-boot-exit')).map(a => a.animationName))]);
  assert.deepEqual(await names(), ['rm-boot-show'], 'Seule l’apparition différée de l’aide, sans mouvement'); await shot(page, 'mouvement-reduit'); await s.finish(); await page.locator('.rm-boot-exit').waitFor({ state: 'detached', timeout: 2000 }); await s.context.close(); pass('Mouvement réduit : écran fixe');
}

(async () => {
  let browser; fs.mkdirSync(out, { recursive: true }); await new Promise(r => fixture.server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + fixture.server.address().port;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    for (const [format, slow] of [[['telephone', 390, 844, 'light', 'fb_admin'], true], [['telephone', 360, 740, 'dark', 'reception'], false], [['paysage', 844, 390, 'dark', 'fb_admin'], true], [['tablette', 834, 1112, 'light', 'reception'], false], [['pc', 1440, 900, 'light', 'fb_admin'], false], [['pc', 1440, 900, 'dark', 'fb_admin'], true]]) await normal(browser, origin, format, slow);
    await offline(browser, origin); await failure(browser, origin, '**/v3-connected-auth.js*', 'Module absent'); await failure(browser, origin, '**/service-snapshot.js*', 'Dépendance absente'); await refused(browser, origin); await reduced(browser, origin);
  } finally { await browser?.close(); fixture.server.closeAllConnections(); await new Promise(r => fixture.server.close(r)); }
})().catch(error => { console.error(error); process.exitCode = 1; });

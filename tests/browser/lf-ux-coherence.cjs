'use strict';
// LF-UX-COHERENCE-01 (#454) — Tables, Live Floor, Coup de feu et Gestion : une navigation, une commande par fonction,
// retour à la vue quittée. Données fictives ; aucune écriture ; aucun appel externe abouti.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const { serve, openPage } = require('./fixtures/lf-ux-page.cjs'), { deskService } = require('./fixtures/rm-desk-service.cjs');
const out = process.env.BROWSER_ARTIFACTS;
const SIZES = [[320, 640], [390, 844], [844, 390], [768, 1024], [834, 1112], [1024, 768], [1024, 1366], [1280, 800], [1440, 900]];

// Dans la page : commande visible, entière, réellement cliquable en son centre, d'au moins 44 px.
const probe = (host, list) => {
  const root = host.shadowRoot || host.ownerDocument, bad = [];
  for (const [selector, count] of list) {
    const shown = [...root.querySelectorAll(selector)].filter(node => node.checkVisibility({ visibilityProperty: true }) && node.getClientRects().length);
    if (shown.length !== count) { bad.push(`${selector} : ${shown.length} visible(s) au lieu de ${count}`); continue; }
    for (const node of shown) {
      const b = node.getBoundingClientRect(), hit = root.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      if (b.width < 43.5 || b.height < 43.5) bad.push(`${selector} : ${b.width.toFixed(1)}×${b.height.toFixed(1)}`);
      if (b.left < -0.5 || b.right > innerWidth + 0.5 || b.top < -0.5 || b.bottom > innerHeight + 0.5) bad.push(`${selector} : hors écran`);
      if (hit !== node && !node.contains(hit)) bad.push(`${selector} : recouverte par ${hit?.id || hit?.className || hit?.tagName}`);
      if (node.scrollWidth > node.clientWidth + 1 && node.tagName === 'BUTTON' && !/bell/i.test(node.id)) bad.push(`${selector} : libellé coupé`);
    }
  }
  return bad;
};
const check = async (host, list, label) => assert.deepEqual(await host.evaluate(probe, list), [], label);
const MODES = ['quit', 'floor', 'rush'].map(id => [`[data-nav=${id}]`, 1]);
const FULL = [...MODES, ['#fullExit', 1], ['#fullRoom', 1], ['[data-lfx-view=plan]', 1], ['[data-lfx-view=planning]', 1], ['#meBtn', 1], ['#drawerBtn', 1], ['#fullWelcome', 1], ['#toolsBtn', 1], ['#zin', 1], ['#zout', 1], ['#zfit', 1]];
// Police de repli plus large que celle du poste (cas de la CI) : aucun libellé ne sort de son bouton ni de l'écran.
const wideFont = async (page, floor, label) => {
  const bad = await floor.evaluate(async host => {
    const style = document.createElement('style'); style.textContent = '*{font-family:"DejaVu Sans",Verdana,sans-serif!important}'; host.shadowRoot.append(style); await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const bad = [...host.shadowRoot.querySelectorAll('.lfs-side button,#modes button,.foot button')].filter(n => n.getClientRects().length).flatMap(node => {
      const range = document.createRange(); range.selectNodeContents(node); const text = range.getBoundingClientRect(), box = node.getBoundingClientRect();
      const split = [...node.querySelectorAll('span')].some(n => !/\s/.test(n.textContent.trim()) && n.offsetHeight > parseFloat(getComputedStyle(n).fontSize) * 1.8);
      return split || text.left < box.left - 0.5 || text.right > box.right + 0.5 ? [node.textContent.trim()] : [];
    });
    style.remove(); return bad;
  });
  assert.deepEqual(bad, [], label + ' libellés contenus avec une police large');
};
const viewOf = floor => floor.evaluate(host => {
  const root = host.shadowRoot, plan = root.querySelector('#plan'), [x, y, w, h] = plan.getAttribute('viewBox').split(/\s+/).map(Number);
  return { room: root.querySelector('#fullRoom').value, full: root.querySelector('#lf').hasAttribute('data-full'), cx: Math.round(x + w / 2), cy: Math.round(y + h / 2),
    zoom: Math.round(plan.clientWidth / w * 100), state: root.querySelector('#legend [aria-pressed=true]')?.dataset.state || '', service: root.querySelector('#svcName')?.textContent };
});
const settle = async floor => { let last; for (;;) { const now = JSON.stringify(await viewOf(floor)); if (now === last) return JSON.parse(now); last = now; await new Promise(r => setTimeout(r, 150)); } };
const branding = floor => floor.evaluate(host => {
  const root = host.shadowRoot, text = [...root.querySelectorAll('*')].filter(n => !n.matches('style,script') && n.getClientRects().length).flatMap(n => [n.getAttribute('aria-label') || '', n.title || '', ...[...n.childNodes].filter(c => c.nodeType === 3).map(c => c.data)]).join('|');
  return { old: /RestoManager|(^|\|)\s*RM\s*(\||$)|Mode complet/.test(text), mark: root.querySelectorAll('#meI.lfs-mark svg').length };
});

async function openFloor(page) {
  await page.locator('.rmdk .rmtv-tb').first().waitFor();
  await page.locator('.rmdk [data-act=floor]:visible').first().click();
  const floor = page.locator('#rmLiveFloor');
  await floor.locator('#srcBtn').filter({ hasText: 'Service réel · synchronisé' }).waitFor({ state: 'attached' });
  return floor;
}

async function size(browser, local, [width, height], theme) {
  const V = deskService(), tag = `${width}×${height} ${theme}`, phone = Math.min(width, height) < 600;
  const app = await openPage(browser, local, V, { width, height, theme, native: !phone, motion: theme === 'dark' ? 'no-preference' : 'reduce' }), { page } = app;
  const shot = name => out && page.screenshot({ path: path.join(out, `${width}-${theme}-${name}.png`), animations: 'disabled' });
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  try {
    const floor = await openFloor(page);
    // 1. Écran normal : modes, menu, profil et entrée Gestion uniques.
    await check(floor, [...MODES, ['#meBtn', 1], ['#themeBtn', 1], ['#bellBtn', 1], ['[data-page=administration]', 1], ['#navEdit', width >= 1024 ? 1 : 0]], tag + ' écran normal');
    assert.equal(await floor.locator('#modes [aria-current]').getAttribute('data-nav'), 'floor');
    assert.deepEqual(await branding(floor), { old: false, mark: 1 }, tag + ' identité');
    assert.ok(await wide() <= 0, tag + ' débordement'); await wideFont(page, floor, tag);
    // 2. Source affichée et destination fictive clairement distinctes.
    await floor.locator('#meBtn').click();
    const menu = floor.locator('#menu');
    assert.match(await menu.locator('.lfs-now').innerText(), /Service réel · synchronisé/);
    assert.match(await menu.locator('[data-sp=source]').innerText(), /^Ouvrir la simulation\s+Données fictives, séparées du service réel$/);
    assert.deepEqual(await branding(floor), { old: false, mark: 1 }, tag + ' identité du menu');
    const box = await menu.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height + 1, tag + ' menu dans l’écran');
    await shot('menu'); await page.keyboard.press('Escape');
    // 3. Plein écran : une seule commande par fonction.
    await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor(); await settle(floor);
    await check(floor, FULL, tag + ' plein écran');
    await check(floor, [['#rooms button', 0], ['#zfull', 0], ['.rail button', 0], ['#ov button', 0], ['#legend button', 0]], tag + ' doublons');
    assert.doesNotMatch(await floor.locator('#fullRoom').innerText(), /Ouverte/, 'nom de salle lisible, sans état tronqué');
    await shot('plein-ecran');
    // 4. Salle, zoom, filtre d'état et repères.
    await floor.locator('#fullRoom').selectOption({ label: 'Salon' }); await settle(floor);
    await floor.locator('#zin').click(); await settle(floor);
    await floor.locator('#toolsBtn').click();
    await check(floor, [['#legend button', 4], ['#lRangs', 1], ['#lAlert', 1]], tag + ' états et repères');
    await floor.locator('#legend [data-state=free]').click();
    assert.equal(await floor.locator('#legend [data-state=free]').getAttribute('aria-pressed'), 'true');
    await shot('etats'); await floor.locator('#toolsBtn').click();
    const kept = await settle(floor); assert.equal(kept.state, 'free'); assert.ok(kept.full);
    // 5. Recherche : visible ou dépliable, puis repliée sur téléphone.
    const open = floor.locator('[data-lfx-search-open]');
    assert.equal(await open.isVisible(), phone, tag + ' recherche');
    if (phone) {
      await open.click(); await check(floor, [['#q', 1], ['[data-lfx-search-open]', 1], ['#fullExit', 1], ['#meBtn', 1]].filter(([s]) => s !== '#q'), tag + ' recherche ouverte');
      assert.ok((await floor.locator('#q').boundingBox()).width >= 100); await shot('recherche'); await open.click();
      await floor.locator('#q').waitFor({ state: 'hidden' });
    }
    assert.deepEqual(await settle(floor), kept, 'la recherche ne change pas la vue');
    // 6. Arrivées : ouvrir, fermer, sans second bouton Accueillir.
    await floor.locator('#drawerBtn').click(); await floor.getByRole('heading', { name: /Réservations attendues/ }).waitFor();
    assert.equal(await floor.locator('[data-lfx-welcome]:visible').count(), 1); await shot('arrivees');
    await floor.getByRole('button', { name: 'Masquer le panneau', exact: true }).click();
    // 7. Gestion depuis le plein écran, puis retour exact.
    await floor.locator('#meBtn').click(); await menu.locator('[data-sp=manage]').click();
    await page.locator('.appScreenActive[data-screen="administration"]').waitFor(); await floor.waitFor({ state: 'hidden' });
    const modes = page.locator('.rmdk-pagemodes');
    await check(page.locator('body'), [['.rmdk-pagemodes button', 3], ['#serviceBell', 1]], tag + ' modes dans Gestion');
    assert.equal(await modes.locator('[aria-current]').count(), 0); assert.equal(await page.locator(':is(.rmExpressLaunch,.rmLiveFloorLaunch):visible').count(), 0, 'aucun lanceur en double');
    assert.ok(await wide() <= 0, tag + ' débordement Gestion'); await shot('gestion');
    await page.locator('#navBackBtn').click(); await floor.locator('#fullExit').waitFor();
    assert.deepEqual(await settle(floor), kept, tag + ' retour par Retour');
    await floor.locator('#meBtn').click(); await menu.locator('[data-sp=manage]').click(); await floor.waitFor({ state: 'hidden' });
    await modes.locator('[data-mode=floor]').click(); await floor.locator('#fullExit').waitFor();
    assert.deepEqual(await settle(floor), kept, tag + ' retour par les modes');
    // 8. Rotation : les commandes restent atteignables, la salle choisie aussi.
    if (width < 1200) {
      await page.setViewportSize({ width: height, height: width }); await settle(floor); await check(floor, FULL, tag + ' après rotation');
      assert.equal((await viewOf(floor)).room, kept.room); await page.setViewportSize({ width, height }); await settle(floor);
    }
    // 9. Coup de feu depuis le plein écran, puis tous les modes.
    await floor.locator('[data-nav=rush]').click(); await page.locator('#rmExpress').waitFor();
    await check(page.locator('body'), [['.rmdk-pagemodes button', 3], ['#rmExpress [data-action="close"]', 0]], tag + ' modes dans Coup de feu');
    assert.equal(await modes.locator('[aria-current]').getAttribute('data-mode'), 'rush'); assert.ok(await wide() <= 0, tag + ' débordement Coup de feu'); await shot('coup-de-feu');
    await modes.locator('[data-mode=floor]').click(); await floor.locator('#fullExit').waitFor();
    assert.equal((await settle(floor)).room, kept.room);
    // 10. Sortie du plein écran, puis Tables.
    await floor.locator('#fullExit').click(); await floor.locator('#zfull').waitFor(); await check(floor, MODES, tag + ' après sortie');
    assert.equal((await viewOf(floor)).full, false);
    await floor.locator('[data-nav=quit]').click(); await page.locator('.rmdk .rmtv-tb').first().waitFor();
    // 11. Tables en plein écran garde les modes et Gestion.
    await page.evaluate(() => document.querySelector('.rmdk [data-act=full]').click());
    await page.locator('.rmdk[data-full]').waitFor();
    assert.equal(await page.locator('.rmdk-modes:visible [data-act=floor], .rmdk [data-act=floor]:visible').count() > 0, true);
    await page.locator('.rmdk-who:visible').click(); await page.locator('.rmdk-menu [data-v=administration]').click();
    await page.locator('.appScreenActive[data-screen="administration"]').waitFor();
    assert.equal(V.writes().length, 0, 'aucune écriture'); assert.deepEqual(app.errors, []);
  } catch (error) { error.message = tag + ' — ' + error.message; await shot('echec'); throw error; } finally { await app.close(); }
}

const special = {
  // Simulation : état annoncé, retour au service réel, jamais rouverte d'elle-même.
  async 'Simulation'(browser, local) {
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      const V = deskService(), app = await openPage(browser, local, V, { width, height }), floor = await openFloor(app.page);
      const real = await floor.locator('#plan').textContent();
      await floor.locator('#meBtn').click(); await floor.locator('#menu [data-sp=source]').click();
      await floor.getByText('Simulation · données fictives', { exact: true }).filter({ visible: true }).first().waitFor();
      await floor.locator('#meBtn').click();
      assert.match(await floor.locator('.lfs-now').innerText(), /Simulation · données fictives/);
      assert.match(await floor.locator('#menu [data-sp=source]').innerText(), /^Revenir au service réel/);
      if (out) await app.page.screenshot({ path: path.join(out, `${width}-light-simulation.png`) });
      await app.page.keyboard.press('Escape');
      // Chaque écran réel annonce la sortie ; rester ne change rien, confirmer ouvre l'écran demandé.
      const ask = floor.locator('#lfServiceDialog'), stay = ask.getByRole('button', { name: 'Rester dans la simulation' }), calls = V.calls.length;
      for (const [selector, name] of [['[data-page=tables]', 'Tables'], ['[data-page=reservations]', 'Réservations'], ['[data-page=reservationForm]', 'Ajouter un client'], ['[data-page=passages]', 'Passages'], ['[data-page=administration]', 'Gestion'], ['[data-nav=quit]', 'Tables'], ['[data-nav=rush]', 'Coup de feu']]) {
        await floor.locator(selector).click(); await stay.waitFor(); assert.ok((await ask.innerText()).includes(`« ${name} » s’ouvre sur le service réel`), name);
        if (selector.includes('rush')) await app.page.keyboard.press('Escape'); else await stay.click();
        await ask.waitFor({ state: 'hidden' }); assert.equal(await app.page.evaluate(() => RestoScreens.current()), 'live-floor'); assert.match(await floor.locator('#srcBtn').textContent(), /Simulation/);
      }
      assert.deepEqual(V.calls.slice(calls).filter(c => !/_read|_state|states|express_claims/.test(c.name)), [], 'aucun appel métier depuis la simulation');
      await floor.locator('[data-page=administration]').click(); await ask.getByRole('button', { name: 'Ouvrir le service réel' }).click(); await app.page.locator('.appScreenActive[data-screen="administration"]').waitFor();
      await app.page.locator('.rmdk-pagemodes [data-mode=floor]').click(); await floor.locator('#srcBtn').filter({ hasText: 'Service réel · synchronisé' }).waitFor({ state: 'attached' });
      await floor.locator('#meBtn').click(); await floor.locator('#menu [data-sp=source]').click(); await floor.locator('[data-nav=quit]').click();
      await ask.getByRole('button', { name: 'Ouvrir le service réel' }).click(); await app.page.locator('.rmdk .rmtv-tb').first().waitFor();
      await app.page.locator('.rmdk [data-act=floor]:visible').first().click();
      await floor.locator('#srcBtn').filter({ hasText: 'Service réel · synchronisé' }).waitFor({ state: 'attached' });
      assert.equal(await floor.locator('#plan').textContent(), real); assert.equal(V.writes().length, 0); assert.deepEqual(app.errors, []); await app.close();
    }
  },
  // Vue d'un serveur : Gestion masquée, droits du compte inchangés ; planning, rang, table, repères et identité reviennent au retour.
  async 'Vue d’un serveur'(browser, local) {
    for (const [width, height] of [[390, 844], [834, 1112], [1440, 900]]) {
      const V = deskService(); V.ranks = { revision: 1, sections: [{ id: 'r1', name: 'Rang A', color: '#e8b86d', tables: ['00000000-0000-4000-8000-000000000101'] }] };
      const app = await openPage(browser, local, V, { width, height }), { page } = app, floor = await openFloor(page), menu = floor.locator('#menu');
      const state = () => floor.evaluate(host => { const $ = s => host.shadowRoot.querySelector(s); return { who: $('#meT').textContent, badge: $('#meI').textContent, planning: $('[data-lfx-view=planning]')?.getAttribute('aria-pressed'), ranks: $('#lRangs').getAttribute('aria-pressed'), alerts: $('#lAlert').getAttribute('aria-pressed'), table: $('#pop').hidden ? '' : $('#pop').textContent.replace(/\s+/g, ' ').slice(0, 60) }; });
      await floor.locator('#meBtn').click(); await menu.locator('[data-prof]').filter({ hasText: 'Rang A' }).click();
      assert.equal(await floor.locator('[data-page=administration]:visible').count(), 0); assert.ok(await floor.locator('[data-page=reservations]').isVisible());
      await floor.locator('#meBtn').click(); assert.equal(await menu.locator('[data-sp=manage],[data-sp=edit],[data-sp=rooms]').count(), 0); await page.keyboard.press('Escape');
      assert.equal(await page.evaluate(() => RestoNotificationContext.role), 'fb_admin');
      // Une ligne « Mes tables » ou « Alertes » montre sa table : elle ne quitte pas Live Floor.
      if (width >= 1200) {
        const line = floor.locator('#side [data-go]:visible').first(); await line.click(); assert.equal(await page.evaluate(() => RestoScreens.current()), 'live-floor');
        await floor.locator('#pop').waitFor(); await page.keyboard.press('Escape');
      }
      await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor();
      await floor.locator('#meBtn').click(); assert.equal(await menu.locator('[data-sp=manage]').count(), 0); await page.keyboard.press('Escape');
      await floor.locator('#toast:not(.on)').waitFor({ state: 'attached' }); await floor.locator('#toolsBtn').click(); await floor.locator('#lAlert').click(); await floor.locator('#toolsBtn').click();
      const away = async label => { const before = await state(); await page.evaluate(() => RestoScreens.request('administration')); await floor.waitFor({ state: 'hidden' }); await page.locator('.rmdk-pagemodes [data-mode=floor]').click(); await floor.locator('#fullExit').waitFor(); await settle(floor); assert.deepEqual(await state(), before, `${width} ${label}`); return before; };
      await floor.locator('#plan [data-id^="t-"]').first().click(); await floor.locator('#pop').waitFor(); await settle(floor);
      const table = await away('retour plan'); assert.match(table.who, /Rang A/); assert.notEqual(table.table, ''); assert.equal(table.alerts, 'false');
      await floor.locator('[data-lfx-view=planning]').click(); assert.equal((await away('retour planning')).planning, 'true');
      await floor.locator('#meBtn').click(); await menu.locator('[data-prof=resp]').click(); await floor.locator('#meBtn').click(); assert.equal(await menu.locator('[data-sp=manage]').count(), 1, 'Gestion revient avec la vue Restaurant');
      assert.equal(V.writes().length, 0); assert.deepEqual(app.errors, []); await app.close();
    }
  },
  // Salle au nom long et fermée : l'état reste lisible, « Toutes les salles » n'est jamais coupé.
  async 'Salle au nom long et fermée'(browser, local) {
    for (const [width, height] of [[320, 640], [390, 844], [844, 390], [834, 1112], [1024, 768], [1280, 800]]) {
      const V = deskService(), room = V.state.rooms[0]; room.name = 'Grande salle panoramique du restaurant'; V.states[room.id] = 'closed';
      const app = await openPage(browser, local, V, { width, height }), floor = await openFloor(app.page); await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor(); await settle(floor);
      const select = floor.locator('#fullRoom'), label = 'Fermée · ' + room.name; await select.locator('option', { hasText: label }).waitFor({ state: 'attached' });
      const fit = await select.evaluate(node => { const css = getComputedStyle(node), pen = document.createElement('canvas').getContext('2d'); pen.font = css.font; const free = node.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight); return { all: free - pen.measureText('Toutes les salles').width, state: free - pen.measureText('Fermée · …').width }; });
      assert.ok(fit.all >= 0 && fit.state >= 0, `${width} sélecteur de salle ${JSON.stringify(fit)}`);
      await select.selectOption({ label }); assert.equal(await select.getAttribute('title'), label); await settle(floor);
      await check(floor, FULL, `${width} nom long`); await app.close();
    }
  },
  // Cloche : elle agit sur les vraies notifications, donc rien ne l'ouvre depuis la simulation.
  async 'Cloche en simulation'(browser, local) {
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      const V = deskService(), app = await openPage(browser, local, V, { width, height }), { page } = app, floor = await openFloor(page), bell = floor.locator('#bellBtn'), menu = floor.locator('#menu');
      const panel = page.locator('#serviceReminderPanel'), stored = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([key]) => key.startsWith('restomanager:notifications'))));
      await page.evaluate(() => { const own = window.RestoNotifications; window.__bell = 0; window.RestoNotifications = { ...own, open: (...args) => { window.__bell++; return own.open(...args); } }; });
      const opened = () => page.evaluate(() => window.__bell), force = () => floor.evaluate(host => host.shadowRoot.querySelector('#bellBtn').click());
      const source = async () => { await floor.locator('#meBtn').click(); await menu.locator('[data-sp=source]').click(); };
      assert.ok(await bell.isVisible()); await source(); const before = await stored();
      assert.equal(await bell.isVisible(), false, width + ' cloche masquée'); await force();
      await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor(); await floor.locator('#meBtn').click();
      assert.equal(await menu.locator('[data-sp=bell]').count(), 0, width + ' entrée du menu absente');
      // Une entrée restée ouverte pendant le changement de source est refusée aussi.
      await menu.evaluate(node => { const late = document.createElement('button'); late.dataset.sp = 'bell'; node.append(late); late.click(); });
      assert.equal(await opened(), 0, width + ' aucune notification réelle ouverte'); assert.equal(await panel.isVisible(), false); assert.equal(await stored(), before);
      await source(); await floor.locator('#meBtn').click(); await menu.locator('[data-sp=bell]').click(); await panel.waitFor(); assert.equal(await opened(), 1, width + ' cloche réelle conservée');
      await page.keyboard.press('Escape'); await panel.waitFor({ state: 'hidden' }); await floor.locator('#fullExit').click(); await bell.click(); await panel.waitFor(); assert.equal(await opened(), 2);
      assert.equal(V.writes().length, 0); assert.deepEqual(app.errors, []); await app.close();
    }
  },

  // Notifications en plein écran : la fenêtre s'utilise, puis le plan redevient seul actif.
  async 'Notifications en plein écran'(browser, local) {
    {
      const app = await openPage(browser, local, deskService(), {}), floor = await openFloor(app.page);
      await floor.locator('#zfull').click(); await floor.locator('#meBtn').click(); await floor.locator('[data-sp=bell]').click();
      const panel = app.page.locator('#serviceReminderPanel'); await panel.waitFor();
      assert.equal(await panel.evaluate(node => !node.closest('[inert]')), true);
      // Le compteur suit la lecture sans attendre la synchronisation suivante.
      const count = () => floor.evaluate(host => { const n = host.shadowRoot.querySelector('#bellN'); return n.hidden ? '0' : n.textContent; });
      assert.notEqual(await count(), '0', 'des notifications fictives à lire'); await panel.getByRole('button', { name: 'Tout marquer comme lu' }).click();
      await app.page.waitForFunction(() => document.querySelector('.serviceBellCount').hidden); assert.equal(await count(), '0');
      assert.equal(await floor.locator('#bellBtn').getAttribute('aria-label'), 'Notifications');
      await app.page.keyboard.press('Escape'); await panel.waitFor({ state: 'hidden' });
      await app.page.waitForFunction(() => document.querySelector('#serviceReminderPanel').closest('[inert]')); assert.ok(await floor.locator('#fullExit').isVisible());
      assert.equal(await floor.evaluate(host => host.shadowRoot.activeElement?.id), 'meBtn'); await app.close();
    }
  },
  // Réception : consultation sans Coup de feu, Gestion, simulation ni disposition.
  async 'Réception'(browser, local) {
    {
      const app = await openPage(browser, local, deskService(), { width: 390, height: 844, role: 'reception', hash: '#live-floor' }), floor = app.page.locator('#rmLiveFloor');
      await floor.locator('#meBtn').click();
      for (const selector of ['[data-nav=rush]', '[data-nav=edit]', '[data-page]', '[data-sp=source]', '[data-sp=manage]', '[data-sp=edit]', '#bellBtn']) assert.equal(await floor.locator(selector + ':visible').count(), 0, 'Réception : ' + selector);
      assert.equal(await app.page.evaluate(() => document.documentElement.classList.contains('rmdk-nav')), false); assert.deepEqual(app.errors, []); await app.close();
    }
  },
  // Ancien écran Tables : son menu et ses lanceurs restent là.
  async 'Ancien écran Tables'(browser, local) {
    {
      const app = await openPage(browser, local, deskService(), {}); await app.page.goto(app.page.url().split('#')[0] + '?tables=historique');
      await app.page.locator('.sidebar .rmLiveFloorLaunch').waitFor(); assert.equal(await app.page.locator('.rmdk-pagemodes:visible').count(), 0); await app.close();
    }
  },
};

(async () => {
  if (out) fs.mkdirSync(out, { recursive: true });
  const server = await serve(), browser = await chromium.launch({ args: ['--no-sandbox', '--no-proxy-server'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const only = (process.env.LF_UX_ONLY || '').split(',').filter(Boolean);
  const jobs = SIZES.flatMap(s => ['light', 'dark'].map(theme => [`${s.join('×')} ${theme}`, () => size(browser, server.local, s, theme)]));
  for (const [name, run] of Object.entries(special)) jobs.push([name, () => run(browser, server.local)]);
  const queue = jobs.filter(([name]) => !only.length || only.some(o => name.startsWith(o))); let failed = 0;
  // Contextes indépendants : trois à la fois.
  await Promise.all(Array.from({ length: 3 }, async () => { for (let job; (job = queue.shift());) try { await job[1](); console.log('PASS', job[0]); } catch (error) { failed++; console.error('FAIL', job[0], error.message.slice(0, 1500)); } }));
  await browser.close(); server.close(); console.log(failed ? `LF-UX-COHERENCE : ${failed} échec(s)` : 'LF-UX-COHERENCE : tout passe'); process.exitCode = failed ? 1 : 0;
})();

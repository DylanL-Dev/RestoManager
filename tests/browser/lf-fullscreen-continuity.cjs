'use strict';
// LF454 — plein écran natif conservé entre les écrans : document.fullscreenElement réel, données fictives, aucune écriture.
// Sans écran, ou fenêtré avec DISPLAY. LF_ESC=<commande> envoie une vraie touche Échap ; sans elle, ce cas est SKIP, jamais PASS.
// LF_ONLY=<extrait du nom> : un nom inconnu est un échec.
const assert = require('node:assert/strict'), path = require('node:path'), { execSync } = require('node:child_process');
const { chromium } = require('playwright');
const { serve, openPage } = require('./fixtures/lf-ux-page.cjs'), { deskService } = require('./fixtures/rm-desk-service.cjs');
const out = process.env.BROWSER_ARTIFACTS, only = process.env.LF_ONLY;
const SIZES = [[1440, 900], [1024, 768], [834, 1112], [390, 844], [320, 640], [844, 390], [640, 320]];

async function start(browser, local, width, height, options = {}) {
  const V = deskService(), app = await openPage(browser, local, V, { width, height, ...options }), { page } = app;
  await page.evaluate(() => {
    window.__fs = { change: 0, request: 0, exit: 0 };
    document.addEventListener('fullscreenchange', () => window.__fs.change++);
    for (const [proto, name, key] of [[Element.prototype, 'requestFullscreen', 'request'], [Document.prototype, 'exitFullscreen', 'exit']]) {
      const real = proto[name]; if (real) proto[name] = function (...a) { window.__fs[key]++; return real.apply(this, a); };
    }
  });
  const floor = page.locator('#rmLiveFloor'), modes = page.locator('.rmdk-pagemodes');
  const state = () => page.evaluate(() => ({ native: document.fullscreenElement === document.documentElement, ...window.__fs }));
  // covered : une fenêtre modale recouvre la page, la commande reste affichée dessous sans pouvoir être touchée.
  const on = async (label, want, covered = false) => {
    const s = await state(); assert.deepEqual(s, want, label);
    const quits = await page.evaluate(() => {
      const all = [...document.querySelectorAll('button')], shadow = document.querySelector('#rmLiveFloor')?.shadowRoot; if (shadow) all.push(...shadow.querySelectorAll('button'));
      return all.filter(n => /^Quitter le plein écran$/.test(n.getAttribute('aria-label') || '') && n.checkVisibility({ visibilityProperty: true }) && n.getClientRects().length && !n.closest('[inert]') && !n.getRootNode().host?.inert)
        .map(n => { const b = n.getBoundingClientRect(), r = n.getRootNode(), safe = window.__safe ?? { top: 0, right: 0, bottom: 0, left: 0 }, hit = r.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return [b.width >= 43.5 && b.height >= 43.5, b.left >= safe.left && b.right <= innerWidth - safe.right && b.top >= safe.top && b.bottom <= innerHeight - safe.bottom, hit === n || n.contains(hit)]; });
    });
    assert.deepEqual(quits, want.native ? [[true, true, !covered]] : [], label + ' : une seule commande Quitter, ' + (covered ? 'sous la fenêtre' : 'atteignable'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), label + ' : débordement');
  };
  const screen = id => page.locator(`.appScreenActive[data-screen="${id}"]`).waitFor();
  const free = async label => assert.deepEqual(await page.evaluate(() => [document.documentElement.style.overflow, document.querySelector('.shell').inert, document.querySelector('header.top').inert, scrollY]), ['', false, false, 0], label + ' : inert, défilement remis à zéro');
  const toFloor = async () => { await floor.locator('#srcBtn').filter({ hasText: 'Service réel · synchronisé' }).waitFor({ state: 'attached' }); };
  const fromTables = async () => { await page.locator('.rmdk .rmtv-tb').first().waitFor(); await page.locator('.rmdk [data-act=floor]:visible').first().click(); await toFloor(); };
  const enter = async () => { await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor(); await page.waitForFunction(() => document.fullscreenElement); await page.waitForTimeout(250); };
  const manage = async () => { await floor.locator('#meBtn').click(); await floor.locator('#menu [data-sp=manage]').click(); await screen('administration'); };
  const end = async () => { assert.deepEqual(V.writes(), [], 'aucune écriture'); assert.deepEqual(app.errors, []); };
  return { V, app, page, floor, modes, state, on, screen, free, toFloor, fromTables, enter, manage, end };
}
/** La question ouverte garde le focus : Tab et Maj+Tab n'en sortent pas. */
const inModal = page => page.evaluate(() => Boolean(document.activeElement.closest('[aria-modal="true"]')));
const HELD = { native: true, change: 1, request: 1, exit: 0 };

async function journey(browser, local, [width, height]) {
  const t = await start(browser, local, width, height), { page, floor, modes, on, screen, free } = t, tag = `${width}×${height}`;
  const trapped = async label => { for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) { assert.ok(await inModal(page), label + ' : focus hors de la question'); await page.keyboard.press(key); } assert.ok(await inModal(page), label); };
  const shot = name => out && page.screenshot({ path: path.join(out, `fs-${width}-${name}.png`) });
  try {
    await t.fromTables(); await t.enter(); await on(tag + ' entrée', HELD);
    for (const id of ['reservations', 'reservationForm', 'passages', 'administration']) {
      await t.manage(); // seul chemin du plan agrandi vers les autres écrans
      if (id !== 'administration') await page.locator(`:is(.sidebar, .mobileBottomNav) a[href="#${id}"]:visible`).first().click();
      if (id === 'reservationForm') await page.locator('.restoAddChoiceDialog [data-choice=reservation]').click();
      await screen(id); await floor.waitFor({ state: 'hidden' }); await page.waitForTimeout(150);
      await on(`${tag} ${id}`, HELD); await free(`${tag} ${id}`); await shot(id);
      await page.evaluate(() => scrollTo(0, 9999)); await page.waitForTimeout(60); await on(`${tag} ${id}, bas de page`, HELD); await page.evaluate(() => scrollTo(0, 0));
      if (id === 'passages') { await page.locator('#navBackBtn').click(); await screen('administration'); await on(`${tag} Retour`, HELD); await page.locator('#navBackBtn').click(); } else await modes.locator('[data-mode=floor]').click();
      await floor.locator('#fullExit').waitFor(); await t.toFloor(); await page.waitForTimeout(150); await on(`${tag} ${id} → plan`, HELD);
    }
    await floor.locator('[data-nav=rush]').click(); await page.locator('#rmExpress').waitFor(); await on(tag + ' Coup de feu', HELD); await shot('coup-de-feu');
    await modes.locator('[data-mode=floor]').click(); await floor.locator('#fullExit').waitFor(); await on(tag + ' Coup de feu → plan', HELD);
    await floor.locator('[data-nav=quit]').click(); await page.locator('.rmdk[data-full]').waitFor(); await on(tag + ' Tables adopte', HELD); await shot('tables');
    await page.locator('.rmdk-who:visible').click(); await page.locator('.rmdk-menu [data-v=administration]').click(); await screen('administration'); await on(tag + ' Tables → Gestion', HELD);
    // Brouillon : rester garde la saisie et le plein écran ; quitter garde le plein écran.
    const jump = id => page.evaluate(id => void RestoScreens.request(id), id);
    await jump('reservationForm'); await screen('reservationForm'); await page.waitForTimeout(200);
    const field = page.locator('.rmac-field input[name=name]:visible').first(); await field.fill('Client Fictif');
    await modes.locator('[data-mode=floor]').click(); const leave = page.getByRole('button', { name: 'Quitter sans enregistrer' }); await leave.waitFor(); await on(tag + ' question brouillon', HELD, true); await trapped(tag); assert.equal(t.V.writes().length, 0, 'question sans écriture'); await shot('brouillon');
    await page.getByRole('button', { name: /^(Annuler|Rester)/ }).filter({ visible: true }).last().click(); await leave.waitFor({ state: 'hidden' });
    await screen('reservationForm'); assert.equal(await field.inputValue(), 'Client Fictif'); await on(tag + ' brouillon conservé', HELD);
    await modes.locator('[data-mode=floor]').click(); await leave.click(); await floor.locator('#fullExit').waitFor(); await on(tag + ' brouillon quitté', HELD);
    // Bouton global, puis retour au plan : ni plein écran, ni nouvelle demande.
    await jump('administration'); await screen('administration');
    await page.locator('#quitFullscreenBtn').focus(); await page.keyboard.press('Enter'); await page.waitForFunction(() => !document.fullscreenElement); await page.waitForTimeout(250);
    const OUT = { native: false, change: 2, request: 1, exit: 1 }; await on(tag + ' Quitter', OUT);
    assert.deepEqual(await page.evaluate(() => [document.querySelector('header.top').style.position, document.documentElement.style.scrollPaddingTop]), ['', ''], 'en-tête rendu');
    assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY', 'focus conservé');
    await modes.locator('[data-mode=floor]').click(); await t.toFloor(); await floor.locator('#zfull').waitFor(); await page.waitForTimeout(200); await on(tag + ' retour sans plein écran', OUT);
    await t.end();
  } catch (error) { await shot('echec'); throw error; } finally { await t.app.close(); }
}

/** Retient la réponse du navigateur : l'écran est obtenu, la promesse n'aboutit qu'à __go(). Une seule fois. */
const hold = page => page.evaluate(() => { const real = Element.prototype.requestFullscreen; Element.prototype.requestFullscreen = function (...a) { Element.prototype.requestFullscreen = real; return real.apply(this, a).then(() => new Promise(done => { window.__go = done; })); }; });

const cases = {
  async 'Tables → Réservations'(browser, local) {
    const t = await start(browser, local, 1440, 900); await t.page.locator('.rmdk .rmtv-tb').first().waitFor();
    await t.page.locator('.rmdk [data-act=full]').click(); await t.page.waitForFunction(() => document.fullscreenElement); await t.page.waitForTimeout(200); await t.on('Tables', HELD);
    await t.page.locator('.rmdk-who:visible').click(); await t.page.locator('.rmdk-menu [data-v=reservations]').click(); await t.screen('reservations'); await t.page.waitForTimeout(200); await t.on('Réservations', HELD);
    await t.modes.locator('[data-mode=tables]').click(); await t.page.locator('.rmdk[data-full]').waitFor(); await t.on('retour', HELD);
    await t.page.locator('.rmdk [data-act=full]').click(); await t.page.waitForFunction(() => !document.fullscreenElement); assert.equal(await t.page.locator('.rmdk[data-full]').count(), 0); await t.end(); await t.app.close();
  },
  async 'Échap réel'(browser, local) {
    if (!process.env.LF_ESC) return 'SKIP — LF_ESC absent : aucune vraie touche Échap envoyée';
    for (const id of ['administration', null]) {
      const t = await start(browser, local, 1440, 900); await t.fromTables(); await t.enter(); if (id) await t.manage();
      await t.page.bringToFront(); execSync(process.env.LF_ESC); await t.page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 4000 }); await t.page.waitForTimeout(250);
      const s = await t.state(); assert.equal(s.change, 2); assert.equal(s.request, 1); await t.on('Échap ' + id, s);
      if (!id) await t.floor.locator('#zfull').waitFor(); await t.end(); await t.app.close();
    }
  },
  async 'Déconnexion et changement de compte'(browser, local) {
    for (const change of [{ userId: 'autre' }, { restaurantId: 'autre' }, { role: 'reception' }, null]) for (const inFloor of [true, false]) {
      const t = await start(browser, local, 1440, 900); await t.fromTables(); await t.enter(); if (!inFloor) await t.manage();
      await t.page.evaluate(change => { window.RestoNotificationContext = change && { ...window.RestoNotificationContext, ...change }; dispatchEvent(new Event('restomanager:notification-context')); }, change);
      await t.page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 }); assert.equal((await t.state()).exit, 1, JSON.stringify(change)); await t.end(); await t.app.close();
    }
    const t = await start(browser, local, 1440, 900); await t.fromTables(); await t.enter(); await t.manage();
    await t.page.evaluate(() => { const real = Document.prototype.exitFullscreen; Document.prototype.exitFullscreen = function () { sessionStorage.setItem('fs-exit', '1'); return real.call(this); }; });
    await t.page.locator('#sidebarLogout').click(); await t.page.locator('.restoLogoutConfirm').click(); await t.page.waitForURL(/login\.html/);
    assert.deepEqual(await t.page.evaluate(() => [sessionStorage.getItem('fs-exit'), document.fullscreenElement]), ['1', null]); await t.end(); await t.app.close();
  },
  async 'Contexte changé pendant l’attente'(browser, local) {
    for (const change of [{ userId: 'autre' }, { restaurantId: 'autre' }, { role: 'reception' }, null]) {
      const t = await start(browser, local, 1440, 900), label = JSON.stringify(change); await t.fromTables(); await hold(t.page);
      await t.floor.locator('#zfull').click(); await t.page.waitForFunction(() => window.__go && document.fullscreenElement); // écran obtenu, réponse retenue
      assert.deepEqual(await t.page.evaluate(change => { window.RestoNotificationContext = change && { ...window.RestoNotificationContext, ...change }; dispatchEvent(new Event('restomanager:notification-context')); return [RestoFullscreen.active, RestoFullscreen.enter(), window.__fs.request]; }, change), [false, false, 1], label + ' : aucune seconde demande');
      await t.page.evaluate(() => window.__go()); await t.page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 }); await t.page.waitForTimeout(200);
      const s = await t.state(); assert.deepEqual([s.request, s.exit], [1, 1], label); assert.equal(await t.page.locator('#quitFullscreenBtn:visible').count(), 0); await t.end(); await t.app.close();
    }
  },
  async 'Écran perdu avant la réponse'(browser, local) {
    const t = await start(browser, local, 1440, 900); await t.fromTables(); await hold(t.page); await t.floor.locator('#zfull').click(); await t.page.waitForFunction(() => window.__go && document.fullscreenElement);
    await t.page.evaluate(() => document.exitFullscreen()); await t.floor.locator('#zfull').waitFor(); assert.equal(await t.page.evaluate(() => RestoFullscreen.enter()), false);
    await t.page.evaluate(() => window.__go()); await t.page.waitForTimeout(200); assert.equal(await t.page.evaluate(() => RestoFullscreen.active), false, 'aucun fantôme');
    const s = await t.state(); await t.on('perdu', s); assert.equal(s.native, false); await t.enter(); await t.on('nouvelle entrée', { ...s, native: true, change: s.change + 1, request: 2 }); await t.end(); await t.app.close();
  },
  async 'Sortie refusée par le navigateur'(browser, local) {
    const t = await start(browser, local, 1440, 900), refuse = () => t.page.evaluate(() => { const real = Document.prototype.exitFullscreen; Document.prototype.exitFullscreen = function () { Document.prototype.exitFullscreen = real; return Promise.reject(new TypeError('refus')); }; });
    await t.fromTables(); await t.enter(); await refuse(); await t.floor.locator('#fullExit').click(); await t.page.waitForTimeout(250); await t.on('plan, sortie refusée', HELD);
    await t.manage(); await refuse(); await t.page.locator('#quitFullscreenBtn').click(); await t.page.waitForTimeout(250); await t.on('Gestion, sortie refusée', HELD);
    await t.page.locator('#quitFullscreenBtn').click(); await t.page.waitForFunction(() => !document.fullscreenElement); await t.page.waitForTimeout(200); await t.on('second essai', { native: false, change: 2, request: 1, exit: 1 }); await t.end(); await t.app.close();
  },
  async 'Sortie refusée après changement de compte'(browser, local) {
    for (const [change, inFloor] of [[{ role: 'reception' }, true], [{ role: 'reception' }, false], [{ userId: 'autre' }, true], [{ restaurantId: 'autre' }, false], [null, false], [null, true]]) {
      const t = await start(browser, local, inFloor ? 1440 : 390, inFloor ? 900 : 844), { page } = t, label = JSON.stringify(change) + (inFloor ? ' plan' : ' Gestion'); await t.fromTables(); await t.enter(); if (!inFloor) await t.manage();
      await page.evaluate(() => { window.__no = 0; const real = Document.prototype.exitFullscreen; Document.prototype.exitFullscreen = function () { if (window.__yes) return real.call(this); window.__no++; return Promise.reject(new TypeError('refus')); }; });
      const seen = await page.evaluate(async change => {
        window.__was = window.RestoNotificationContext; window.RestoNotificationContext = change && { ...window.__was, ...change }; dispatchEvent(new Event('restomanager:notification-context')); await new Promise(done => setTimeout(done, 150));
        const out = []; for (let i = 0; i < 5; i++) { out.push(RestoFullscreen.active, RestoFullscreen.enter(), RestoFullscreen.retained); dispatchEvent(new Event('restomanager:notification-context')); await new Promise(done => setTimeout(done, 10)); }
        return [[...new Set(out.filter((x, i) => i % 3 < 2))], out.filter((x, i) => i % 3 === 2).every(Boolean), window.__no, window.__fs.request];
      }, change);
      assert.deepEqual(seen, [[false], true, 1, 1], label + ' : une seule sortie automatique, aucune adoption');
      const quit = page.locator('#quitFullscreenBtn:visible, #rmLiveFloor #fullExit:visible'); assert.equal(await quit.count(), 1, label + ' : Quitter visible');
      await quit.click(); await page.waitForTimeout(150); assert.equal(await page.evaluate(() => window.__no), 2, label + ' : essai voulu'); assert.equal((await t.state()).native, true);
      await page.evaluate(() => { window.__yes = true; }); await quit.focus(); await page.keyboard.press('Enter'); await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 }); await page.waitForTimeout(150);
      assert.deepEqual([await quit.count(), await page.evaluate(() => RestoFullscreen.retained)], [0, false], label); await t.end(); await t.app.close();
    }
  },
  async 'Plan ouvert avec un plein écran retenu'(browser, local) {
    // Sortie refusée pour l'ancien compte. Le plan reste ouvert (Réception, sans droit au plein écran partagé) ou est rouvert (compte revenu).
    for (const reception of [true, false]) {
      const t = await start(browser, local, 834, 1112), { page, floor } = t, exits = () => page.evaluate(() => window.__no); await t.fromTables(); await t.enter(); if (!reception) await t.manage();
      await page.evaluate(async reception => {
        window.__no = 0; const real = Document.prototype.exitFullscreen; Document.prototype.exitFullscreen = function () { if (window.__yes) return real.call(this); window.__no++; return Promise.reject(new TypeError('refus')); };
        const was = window.RestoNotificationContext, tell = async () => { dispatchEvent(new Event('restomanager:notification-context')); await new Promise(done => setTimeout(done, 150)); };
        window.RestoNotificationContext = { ...was, role: 'reception' }; if (reception) window.RestoReception = true; await tell();
        if (!reception) { window.RestoNotificationContext = was; await tell(); }
      }, reception);
      assert.deepEqual(await page.evaluate(() => [RestoFullscreen.managed, RestoFullscreen.active, RestoFullscreen.enter(), RestoFullscreen.retained]), [!reception, false, false, true], 'retenu, jamais repris'); assert.equal(await exits(), 1);
      if (!reception) {
        await t.modes.locator('[data-mode=floor]').click(); await floor.locator('#fullExit').waitFor(); await t.manage(); await page.waitForTimeout(100);
        assert.equal(await exits(), 1, 'ouvrir puis quitter le plan ne relance rien'); await t.modes.locator('[data-mode=floor]').click();
      }
      await floor.locator('#fullExit').click(); await page.waitForTimeout(200); assert.equal(await exits(), 2, 'Quitter dans le plan : un essai');
      await page.evaluate(() => { window.__yes = true; }); await floor.locator('#fullExit').click(); await page.waitForFunction(() => !document.fullscreenElement); await floor.locator('#zfull').waitFor();
      assert.deepEqual(await page.evaluate(() => [RestoFullscreen.retained, window.__fs.request]), [false, 1]); await t.end(); await t.app.close();
    }
  },
  async 'Focus du plan : fenêtres internes et bascule rapide'(browser, local) {
    const t = await start(browser, local, 1440, 900), { page, floor } = t; await t.fromTables();
    const inner = () => page.evaluate(() => { const r = document.querySelector('#rmLiveFloor').shadowRoot; return [r.activeElement?.id, r.activeElement?.closest('dialog')?.id]; });
    // showModal() rend déjà le fond inerte ; show() ne le fait pas : seule la garde du plan protège alors le focus.
    for (const [id, open] of [['fullPublish', 'showModal'], ['lfServiceDialog', 'showModal'], ['lfServiceDialog', 'show'], [null, 'showModal'], [null, 'show']]) {
      await t.enter(); await page.evaluate(async ([id, open]) => { const r = document.querySelector('#rmLiveFloor').shadowRoot, d = id ? r.querySelector('#' + id) : r.querySelector('dialog:not([id])') ?? r.appendChild(document.createElement('dialog')); d.dataset.essai = '1'; d.insertAdjacentHTML('beforeend', '<button id="fEssai">ok</button>'); d[open](); r.querySelector('#fEssai').focus(); await document.exitFullscreen(); }, [id, open]);
      await page.waitForFunction(() => !document.fullscreenElement); await page.waitForTimeout(200); // La publication appartient au plan agrandi : il la ferme lui-même en se réduisant, le focus revient alors au plan.
      if (id === 'fullPublish') assert.deepEqual([await floor.locator('#fullPublish').evaluate(d => d.open), (await inner())[0]], [false, 'zfull']); else assert.equal((await inner())[0], 'fEssai', `${id ?? 'rangs'} (${open}) garde le focus`);
      await page.evaluate(() => { const r = document.querySelector('#rmLiveFloor').shadowRoot, d = r.querySelector('[data-essai]'); d.querySelector('#fEssai').remove(); delete d.dataset.essai; d.close(); }); await floor.locator('#zfull').waitFor();
    }
    await page.evaluate(() => { const r = document.querySelector('#rmLiveFloor').shadowRoot; r.querySelector('#zfull').click(); window.__seen = []; for (const id of ['fullExit', 'zfull']) { const node = r.getElementById(id), real = node.focus; node.focus = function (o) { window.__seen.push(id); return real.call(this, o); }; } r.querySelector('#fullExit').click(); }); await page.waitForTimeout(400);
    assert.deepEqual(await page.evaluate(() => [window.__seen, document.querySelector('#rmLiveFloor').shadowRoot.activeElement?.id, document.fullscreenElement]), [['zfull'], 'zfull', null], 'la bascule annulée ne reprend pas le focus');
    await t.end(); await t.app.close();
  },
  async 'Focus, fenêtre modale et zones inertes'(browser, local) {
    const t = await start(browser, local, 1440, 900), { page } = t, active = () => page.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName);
    const leave = async () => { await page.evaluate(() => { document.querySelector('#quitFullscreenBtn').focus(); return document.exitFullscreen(); }); await page.waitForFunction(() => !document.fullscreenElement); await page.waitForTimeout(150); };
    const again = async () => { await page.evaluate(() => { RestoFullscreen.enter(); }); await page.waitForFunction(() => RestoFullscreen.active && document.querySelector('#quitFullscreenBtn').getClientRects().length); };
    await t.fromTables(); await t.enter(); await t.manage();
    await page.evaluate(() => { const zone = document.querySelector('.headerQuickActions'); zone.replaceChildren(document.querySelector('#quitFullscreenBtn')); zone.insertAdjacentHTML('beforeend', '<button id="fCache" hidden>a</button><button id="fEteint" disabled>b</button><button id="fAria" aria-disabled="true">c</button><span inert><button id="fInerte">d</button></span><button id="fBon">e</button>'); });
    await leave(); assert.equal(await active(), 'fBon', 'premier voisin utilisable');
    await again(); await page.evaluate(() => { document.querySelector('.headerQuickActions').inert = false; document.querySelector('#fBon').disabled = true; }); await leave();
    assert.ok(await page.evaluate(() => { const n = document.activeElement; return n !== document.body && n.closest('.appScreenActive') && !n.closest('[inert],[aria-disabled=true],[aria-hidden=true]') && !n.disabled && n.getClientRects().length > 0; }), 'sinon l’écran affiché : ' + await active());
    // Sans checkVisibility : un voisin en visibility:hidden est écarté par la visibilité CSS.
    await page.evaluate(() => { document.querySelector('#fBon').disabled = false; document.querySelector('#fEteint').disabled = false; document.querySelector('#fEteint').style.visibility = 'hidden'; window.__cv = Element.prototype.checkVisibility; delete Element.prototype.checkVisibility; });
    await again(); await leave(); assert.equal(await active(), 'fBon', 'visibilité CSS'); await page.evaluate(() => { Element.prototype.checkVisibility = window.__cv; }); await again();
    await page.evaluate(() => { void RestoDialog.confirm('Essai fictif'); }); await page.locator('.rmNoticeCard').waitFor(); await leave(); assert.ok(await inModal(page), 'jamais derrière la fenêtre : ' + await active());
    await page.keyboard.press('Escape'); await page.locator('.rmNoticeCard').waitFor({ state: 'detached' });
    // Fenêtre ouverte au-dessus du plan agrandi : quitter le plein écran ne reprend pas le focus.
    await t.modes.locator('[data-mode=floor]').click(); await t.toFloor(); await t.floor.locator('#zfull').click(); await page.waitForFunction(() => RestoFullscreen.active); await page.waitForTimeout(250);
    await page.evaluate(() => { const d = document.createElement('dialog'); d.id = 'fDessus'; d.innerHTML = '<button id="fDedans">ok</button>'; document.body.append(d); d.showModal(); return document.exitFullscreen(); });
    await t.floor.locator('#zfull').waitFor(); await page.waitForTimeout(250); assert.equal(await active(), 'fDedans'); await t.end(); await t.app.close();
  },
  async 'Zones sûres'(browser, local) {
    for (const [w, h, insets] of [[390, 844, { top: 47, right: 0, bottom: 34, left: 0 }], [844, 390, { top: 0, right: 47, bottom: 21, left: 47 }], [834, 1112, { top: 24, right: 0, bottom: 20, left: 0 }], [1112, 834, { top: 24, right: 0, bottom: 20, left: 0 }]]) {
      const t = await start(browser, local, w, h), cdp = await t.app.context.newCDPSession(t.page); await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
      const seen = await t.page.evaluate(() => { const p = document.createElement('p'); p.style.cssText = 'position:fixed;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'; document.body.append(p); const c = getComputedStyle(p), v = ['Top', 'Right', 'Bottom', 'Left'].map(k => parseFloat(c['padding' + k])); p.remove(); return v; });
      assert.deepEqual(seen, Object.values(insets), 'marges simulées actives'); await t.page.evaluate(safe => { window.__safe = safe; }, insets);
      await t.fromTables(); await t.enter(); await t.on(`${w}×${h} plan`, HELD); await t.manage(); await t.page.waitForTimeout(150); await t.on(`${w}×${h} Gestion`, HELD);
      if (out) await t.page.screenshot({ path: path.join(out, `fs-${w}-zones.png`) }); await t.end(); await t.app.close();
    }
  },
  async 'Plein écran tiers'(browser, local) {
    const t = await start(browser, local, 1440, 900); await t.fromTables();
    const third = () => t.page.evaluate(() => { const d = document.createElement('div'); d.id = 'tiers'; document.body.append(d); return d.requestFullscreen(); });
    await third(); const now = () => t.page.evaluate(() => document.fullscreenElement?.id ?? null); assert.equal(await now(), 'tiers');
    assert.equal(await t.page.evaluate(() => RestoFullscreen.enter()), false); await t.page.evaluate(() => { RestoFullscreen.exit(); void RestoScreens.request('administration'); }); await t.screen('administration'); assert.equal(await now(), 'tiers');
    await t.page.evaluate(() => { dispatchEvent(new Event('restomanager:notification-context')); return document.exitFullscreen(); });
    // Posé par-dessus le nôtre : notre sortie attend la sienne.
    await t.page.evaluate(() => { document.querySelector('#tiers').remove(); RestoFullscreen.enter(); }); await t.page.waitForFunction(() => document.fullscreenElement === document.documentElement);
    await third(); await t.page.evaluate(() => RestoFullscreen.exit()); await t.page.waitForTimeout(200); assert.equal(await now(), 'tiers');
    await t.page.evaluate(() => document.exitFullscreen()); await t.page.waitForFunction(() => !document.fullscreenElement); await t.end(); await t.app.close();
  },
  async 'Sans geste'(browser, local) {
    // Page nue : Playwright simule un geste à chaque lecture, l'essai se joue donc au chargement, avant toute lecture.
    const page = await browser.newPage();
    await page.route('**/nu.html', route => route.fulfill({ contentType: 'text/html', body: `<title>…</title><script>RestoNotificationContext={userId:'u',restaurantId:'r',role:'fb_admin'};window.n=0;const q=Element.prototype.requestFullscreen;Element.prototype.requestFullscreen=function(o){n++;return q.call(this,o)}</script><script type="module">import{fullscreenOwner}from'/ui/fullscreen/native-fullscreen.mjs?v=lf454fs1';const o=fullscreenOwner(window);window.seen=[navigator.userActivation.isActive,o.enter(),n].join()</script>` }));
    await page.goto(local + '/nu.html'); assert.equal(await page.evaluate(() => window.seen), 'false,false,0'); await page.close();
  },
  async 'Demande refusée ou annulée'(browser, local) {
    const t = await start(browser, local, 1440, 900); await t.fromTables();
    await t.page.evaluate(() => { const real = Element.prototype.requestFullscreen; Element.prototype.requestFullscreen = function () { Element.prototype.requestFullscreen = real; return Promise.reject(new TypeError('refus')); }; });
    await t.floor.locator('#zfull').click(); await t.floor.locator('#fullExit').waitFor(); await t.page.waitForTimeout(200); assert.equal(await t.page.evaluate(() => RestoFullscreen.active), false); assert.equal(await t.floor.locator('#lf[data-full]').count(), 1, 'vue agrandie gardée');

    // Rouvrir le plan depuis un clic (geste actif) restaure l'agrandissement sans rien demander au navigateur.
    const before = (await t.state()).request; await t.manage(); await t.modes.locator('[data-mode=floor]').click(); await t.floor.locator('#fullExit').waitFor(); await t.page.waitForTimeout(200); assert.deepEqual([(await t.state()).request, await t.page.evaluate(() => navigator.userActivation.isActive)], [before, true], 'aucun appel implicite');
    await t.floor.locator('#fullExit').click(); await t.page.evaluate(() => { RestoFullscreen.enter(); RestoFullscreen.exit(); }); await t.page.waitForTimeout(500); assert.equal((await t.state()).native, false); await t.end(); await t.app.close();
  },
  async 'Sans API (iPhone)'(browser, local) {
    for (const [w, h] of [[390, 844], [844, 390]]) {
      const t = await start(browser, local, w, h, { native: false });
      await t.page.evaluate(() => { window.__ios = 0; for (const name of ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen']) Element.prototype[name] = () => { window.__ios++; return Promise.reject(new TypeError('iPhone')); }; });
      await t.fromTables(); await t.floor.locator('#zfull').click(); await t.floor.locator('#fullExit').waitFor();
      await t.floor.locator('#meBtn').click(); await t.floor.locator('#menu [data-sp=manage]').click(); await t.screen('administration'); assert.equal(await t.page.locator('#quitFullscreenBtn:visible').count(), 0, 'aucune fausse promesse');
      await t.modes.locator('[data-mode=floor]').click(); await t.floor.locator('#fullExit').waitFor(); assert.deepEqual(await t.page.evaluate(() => [document.fullscreenElement, window.__ios]), [null, 0], 'aucun appel natif'); await t.end(); await t.app.close();
    }
  },
};

(async () => {
  const server = await serve(), browser = await chromium.launch({ headless: !process.env.DISPLAY, executablePath: process.env.CHROMIUM_PATH || undefined });
  const all = [...SIZES.map(size => [size.join('×'), () => journey(browser, server.local, size)]), ...Object.entries(cases).map(([name, run]) => [name, () => run(browser, server.local)])];
  const chosen = all.filter(([name]) => !only || name.includes(only)), count = { PASS: 0, SKIP: 0, FAIL: 0 };
  for (const [name, run] of chosen) {
    try { const skip = await run(); if (skip) { count.SKIP++; console.log('SKIP', name, skip.slice(4)); } else { count.PASS++; console.log('PASS', name); } }
    catch (error) { count.FAIL++; console.log('FAIL', name, '—', error.message.split('\n').slice(0, 14).join('\n   ')); }
  }
  if (!chosen.length) console.log(`FAIL LF_ONLY=${only} ne désigne aucun essai : ${all.map(([name]) => name).join(', ')}`);
  console.log(`${count.PASS} PASS, ${count.SKIP} SKIP, ${count.FAIL} FAIL`);
  await browser.close(); server.close(); process.exitCode = count.FAIL || !chosen.length ? 1 : 0;
})();

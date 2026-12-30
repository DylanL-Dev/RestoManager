'use strict';
// LF413 — « Ajouter un client » et barre basse sur petit écran : cadrage, sélection, stabilité pendant une synchronisation.
// Page réelle, moteur et réponses fictifs, aucune requête hébergée.
// Lancer : node tests/browser/rm-add-client-mobile.cjs   (captures si BROWSER_ARTIFACTS est défini)
const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
const { chromium } = require('playwright'); const fixture = require('./rm013a-management.cjs');

const NOW = '2026-12-30T11:00:00Z', VENUE = 'fictional-venue';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const SIZES = [[320, 640], [360, 740], [390, 844], [430, 932], [768, 1024], [844, 390], [1024, 768], [1440, 900]];
const out = process.env.BROWSER_ARTIFACTS;

/** Serveur fictif : `delay` règle la latence, `rooms` peut être suspendu pour une synchronisation qui n'aboutit pas. */
function engine() {
  const e = { delay: 120, stuck: false, holds: 0 };
  let base = null, rev = 10; const holds = new Map();
  return Object.assign(e, {
    configure: s => { s.hours.restaurant_id = VENUE; for (const row of [...s.rooms, ...s.tables]) row.restaurant_id = VENUE; base ??= structuredClone(s); },
    snapshot: () => ({ ...structuredClone(base), revision: String(rev), holds: [...holds.values()].flat() }),
    query: (spec, next) => spec.table === 'table_holds' ? { data: [...holds.values()].flat().map(h => ({ id: h.id })), error: null } : next(spec),
    rpc: async (name, a) => {
      await new Promise(r => setTimeout(r, e.delay));
      if (name === 'rm384_room_states_v1') {
        while (e.stuck) await new Promise(r => setTimeout(r, 50));
        return { data: { revision: String(rev), capacity: { physical_seats: 88, open_seats: 88 }, rooms: [1, 2, 3, 4].map(k => ({ room_id: id(k), state: 'open', active: true })) }, error: null };
      }
      if (a.p_action === 'hold') {
        const tables = a.p_tables || [base.tables[0].id];
        const rows = tables.map(t => ({ id: 'h' + ++e.holds, table_id: t, starts_at: a.p_start, ends_at: a.p_end, held_by: 'fictional-user', draft_role: 'fb_admin', expires_at: new Date(Date.parse(NOW) + 300000).toISOString(), restaurant_id: VENUE }));
        holds.set(a.p_key, rows); rev++;
        return { data: { tables, holds: rows.map(r => r.id), seconds: 180 }, error: null };
      }
      if (a.p_action === 'release') { holds.delete(a.p_key); rev++; return { data: { state: 'released' }, error: null }; }
      return { data: { state: 'committed', seconds: 180 }, error: null };
    },
  });
}

async function openForm(browser, origin, width, options = {}) {
  const e = engine();
  const v = await fixture.open(browser, origin, width, 'fb_admin', { virtualDevOrigin: true, time: NOW, configure: e.configure, snapshot: e.snapshot, query: e.query, rpc: e.rpc,
    rpcNames: ['booking_draft_v3', 'booking_draft_status_v1', 'rm384_room_states_v1'], ...options });
  await v.page.evaluate(() => RestoScreens.show('reservationForm'));
  await v.page.waitForFunction(() => window.RestoAddClient?.mounted && document.querySelector('.rmac-slot:not(:disabled)'));
  await v.page.waitForFunction(() => [...document.querySelectorAll('.rmac-slot span')].every(s => s.textContent.trim() === 'Disponible'));
  return { ...v, engine: e };
}

/** Marges réelles du texte dans chaque commande, cibles, débordements et chevauchements. */
const measure = page => page.evaluate(() => {
  const bad = [], shown = el => el.getClientRects().length > 0, name = el => el.innerText.replace(/\s+/g, ' ').trim();
  const width = document.documentElement.scrollWidth - innerWidth;
  if (width > 0) bad.push('page plus large que l’écran de ' + width + ' px');
  const boxes = [...document.querySelectorAll('.rmac :is(.rmac-days button, .rmac-cal, .rmac-guests button, .rmac-slot, .rmac-seg button, .rmac-pills button, .rmac-submit), .mobileNavItem')].filter(shown);
  for (const el of boxes) {
    const r = el.getBoundingClientRect();
    if (r.width < 43.9 || r.height < 43.9) bad.push(`cible ${name(el)} ${r.width.toFixed(0)}×${r.height.toFixed(0)}`);
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let n; (n = walk.nextNode());) {
      if (!n.data.trim() || n.parentElement.closest('.rm-nav-badge')) continue;
      range.selectNodeContents(n);
      for (const t of range.getClientRects()) {
        const side = Math.min(t.left - r.left, r.right - t.right), edge = Math.min(t.top - r.top, r.bottom - t.bottom);
        if (side < 3 || edge < 1) bad.push(`« ${n.data.trim()} » à ${side.toFixed(1)} px du bord (haut/bas ${edge.toFixed(1)})`);
      }
    }
  }
  for (const group of ['.rmac-days > *', '.rmac-guests > *', '.rmac-slots > *', '.mobileNavItem']) {
    const list = [...document.querySelectorAll(group)].filter(shown).map(el => el.getBoundingClientRect());
    list.forEach((a, i) => list.slice(i + 1).forEach(b => { if (a.right - b.left > .5 && b.right - a.left > .5 && a.bottom - b.top > .5 && b.bottom - a.top > .5) bad.push('chevauchement ' + group); }));
  }
  return bad;
});

/** Contraste du texte et des icônes de la barre et des créneaux, sur le premier fond opaque. */
const contrast = page => page.evaluate(() => {
  const rgb = c => (c.match(/[\d.]+/g) || []).map(Number), lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const back = el => { for (; el; el = el.parentElement) { const c = rgb(getComputedStyle(el).backgroundColor); if (c.length === 3 || c[3] === 1) return c; } return [255, 255, 255]; };
  const low = [];
  for (const [sel, min] of [['.mobileNavItem > span:last-of-type', 4.5], ['.mobileNavIcon svg', 3], ['.rmac-slot :is(strong, b)', 4.5], ['.rmac-days :is(strong, small)', 4.5]]) {
    for (const el of document.querySelectorAll(sel)) {
      if (!el.getClientRects().length) continue;
      const a = lum(rgb(getComputedStyle(el).color)), b = lum(back(el)), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      if (ratio < min) low.push(`${sel} ${ratio.toFixed(2)}`);
    }
  }
  return low;
});

const nav = page => page.evaluate(() => {
  const clear = c => c === 'transparent' || /, 0\)$/.test(c), items = [...document.querySelectorAll('.mobileNavItem')];
  return {
    active: items.filter(x => x.classList.contains('active')).map(x => x.dataset.nav),
    blocks: items.filter(x => !clear(getComputedStyle(x).backgroundColor)).map(x => x.dataset.nav),
    pills: items.filter(x => !clear(getComputedStyle(x.querySelector('.mobileNavIcon')).backgroundColor)).map(x => x.dataset.nav),
    widths: items.map(x => Math.round(x.querySelector('.mobileNavIcon').nextElementSibling.getBoundingClientRect().width)),
  };
});

/** Relève chaque changement réellement affiché, image par image. */
const watch = page => page.evaluate(() => {
  const read = () => [...document.querySelectorAll('.rmac-slot')].map(b => b.innerText.replace(/\s+/g, ' ') + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join('|') + ' # ' +
    document.querySelector('.rmac-table').innerText.replace(/\s+/g, ' ') + ' # ' + document.querySelector('[data-r=sub]').textContent + ' # ' + document.querySelector('[data-r=alert]').innerText;
  const seen = window.__seen = []; window.__nodes = [...document.querySelectorAll('.rmac-slot, .rmac-table > *')];
  window.__stop = false;
  (function frame() { const s = read(); if (s !== seen.at(-1)) seen.push(s); if (!window.__stop) requestAnimationFrame(frame); })();
});
const push = page => page.evaluate(() => dispatchEvent(new Event('rm:push')));
const slots = page => page.locator('.rmac-slots').innerText();

async function framing(browser, origin, theme) {
  const v = await openForm(browser, origin, 390, { colorScheme: theme, height: 844 }), { page } = v;
  await page.locator('.rmac input[name=room]').fill('204');
  await page.locator('.rmac-slot').nth(3).click();
  await page.getByText('Table maintenue pour vous').waitFor();
  await page.evaluate(() => document.head.insertAdjacentHTML('beforeend', '<style id="zoom"></style>'));
  const problems = [];
  // Inter n'est pas installée partout : les largeurs sont aussi vérifiées avec une police nettement plus large.
  for (const wide of [false, true]) for (const [width, height] of SIZES) for (const zoom of [100, 130, 200]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(([z, wide]) => { document.getElementById('zoom').textContent = `html{font-size:${z}%}` + (wide ? '.rmac.rmac.rmac.rmac,.mobileBottomNav{font-family:"DejaVu Sans",Verdana,sans-serif}' : ''); return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }, [zoom, wide]);
    for (const bad of await measure(page)) problems.push(`${width}×${height} ${zoom} %${wide ? ' police large' : ''} : ${bad}`);
    if (out && zoom === 100 && !wide) { fs.mkdirSync(out, { recursive: true }); await page.locator('.rmac-days').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(out, `lf413-${width}-${theme}.png`) }); }
  }
  assert.deepEqual(problems, [], 'cadrage');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => { document.getElementById('zoom').textContent = ''; });
  assert.deepEqual(await contrast(page), [], 'contraste');

  // Clavier : aucun contrôle atteint n'est caché par le récapitulatif ou la barre basse.
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.locator('.rmac-seg button').first().focus();
  const hidden = [];
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(async () => {
      const el = document.activeElement, box = el.closest('.rmac-cal') || el, over = () => box.getBoundingClientRect().bottom - document.querySelector('.rmac-recap').getBoundingClientRect().top;
      for (const start = performance.now(); over() > 1 && performance.now() - start < 2000;) await new Promise(r => setTimeout(r, 40)); // défilement animé
      return { form: Boolean(el.closest('.rmac-form')), over: over(), name: el.innerText || el.name || el.type };
    });
    if (!at.form) break;
    if (at.over > 1) hidden.push(at.name.replace(/\s+/g, ' ') + ' ' + at.over.toFixed(0));
  }
  assert.deepEqual(hidden, [], 'focus visible au-dessus du récapitulatif');

  // Barre basse : une seule pastille, celle de la page ouverte ; les libellés ne changent pas de largeur.
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: theme });
  const form = await nav(page);
  assert.deepEqual([form.active, form.pills, form.blocks], [['reservationForm'], ['reservationForm'], []]);
  await page.evaluate(() => { RestoScreens.markBookingSaved(); RestoScreens.show('reservations'); });
  await page.waitForTimeout(250);
  const list = await nav(page);
  assert.deepEqual([list.active, list.pills, list.blocks], [['reservations'], ['reservations'], []]);
  assert.deepEqual(list.widths, form.widths, 'aucun décalage de libellé');
  assert.deepEqual(await contrast(page), [], 'contraste, Réservations ouverte');
  assert.deepEqual(v.errors, []);
  await v.context.close();
}

/** Même page, horloge réelle : seule la date est décalée. */
function realClock(browser, extra = {}) {
  const context = browser.newContext.bind(browser);
  return { newContext: async options => {
    const c = await context({ ...options, ...extra }), open = c.newPage.bind(c);
    c.newPage = async () => {
      const p = await open();
      Object.defineProperty(p, 'clock', { value: { runFor: ms => p.waitForTimeout(ms), resume: async () => {}, install: ({ time }) => p.addInitScript(start => {
        const D = Date, shift = start - D.now();
        window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + shift); } static now() { return D.now() + shift; } };
      }, +time) } });
      return p;
    };
    return c;
  } };
}

/**
 * Focus clavier : horloge réelle, car l'horloge fictive peut inverser deux images. Position lue une fois le défilement arrêté.
 * Un contrôle plus haut que la place libre (jours à 200 % en 320) garde au moins son début visible.
 */
async function keyboard(browser, origin, [width, height], { theme = 'light', reduced = 'no-preference', cpu = 1, zooms = [100, 130, 200] } = {}) {
  const v = await openForm(realClock(browser), origin, width, { height, colorScheme: theme }), { page, engine: e } = v, where = `${width}×${height} ${theme} ${reduced} CPU×${cpu}`;
  await page.emulateMedia({ reducedMotion: reduced, colorScheme: theme });
  await page.locator('.rmac input[name=room]').fill('204');
  await page.locator('.rmac-slot').nth(3).click();
  await page.getByText('Table maintenue pour vous').waitFor();
  await page.evaluate(() => {
    document.head.insertAdjacentHTML('beforeend', '<style id="zoom"></style>');
    window.__rest = async () => {
      for (let y = -1, still = 0; still < 8;) { await new Promise(r => requestAnimationFrame(r)); if (scrollY === y) still++; else { still = 0; y = scrollY; } }
      const el = document.activeElement, box = (el.closest('.rmac-cal') || el).getBoundingClientRect(), recap = document.querySelector('.rmac-recap').getBoundingClientRect();
      const beside = box.left >= recap.right || box.right <= recap.left, over = beside ? 0 : box.bottom - recap.top;
      return { form: Boolean(el.closest('.rmac-form')), y: scrollY, over: Math.round(over), top: Math.round(box.top), clear: box.top > -1 && (over <= 1 || box.top <= 1 && box.height + 12 > recap.top), name: (el.innerText || el.name || '').replace(/\s+/g, ' ') };
    };
  });
  const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const rest = () => page.evaluate(() => __rest()), bad = [], check = (at, step) => { if (at.form && !at.clear) bad.push(`${step} : ${at.name} recouvert ${at.over}, haut ${at.top}`); };
  const top = () => page.evaluate(() => { scrollTo({ top: 0, behavior: 'instant' }); document.querySelector('.rmac-seg button').focus(); });
  const holds = e.holds;
  for (const zoom of zooms) {
    await page.evaluate(z => { document.getElementById('zoom').textContent = `html{font-size:${z}%}`; }, zoom);
    await top();
    for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); const at = await rest(); if (!at.form) break; check(at, zoom + ' % Tab'); }
    for (let i = 0; i < 40; i++) { await page.keyboard.press('Shift+Tab'); const at = await rest(); if (!at.form) break; check(at, zoom + ' % Maj+Tab'); }
    for (const count of [6, 13, 21]) { await top(); await Promise.all(Array.from({ length: count }, () => page.keyboard.press('Tab'))); check(await rest(), `${zoom} % rafale de ${count}`); }
  }
  assert.deepEqual(bad, [], 'focus clavier ' + where);
  assert.equal(e.holds, holds, 'le clavier ne maintient aucune table');

  // Ensuite, ce sont les défilements demandés par l'écran qui sont comptés : la page peut aussi raccourcir d'elle-même.
  await page.evaluate(() => { document.getElementById('zoom').textContent = ''; window.__moves = 0; const own = window.scrollBy.bind(window); window.__scroll = own; window.scrollBy = (...a) => { __moves++; own(...a); }; });
  const moves = () => page.evaluate(() => __moves), grow = px => page.evaluate(px => { document.querySelector('.rmac-recap').style.paddingTop = px ? px + 'px' : ''; }, px);
  const edge = async () => {
    await top(); await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await rest();
    await page.evaluate(() => __scroll({ top: document.activeElement.getBoundingClientRect().bottom + 2 - document.querySelector('.rmac-recap').getBoundingClientRect().top, behavior: 'instant' }));
    const at = await rest(); await page.evaluate(() => { __moves = 0; }); return at;
  };
  // Un défilement demandé par la personne n'est jamais annulé.
  for (const act of [() => page.keyboard.press('PageDown'), () => page.mouse.wheel(0, 60)]) {
    await edge(); await act(); await rest(); await page.evaluate(() => { __moves = 0; }); await grow(70); await rest(); assert.equal(await moves(), 0, 'défilement de la personne respecté, ' + where); await grow(0); await rest();
  }
  // Aucun saut au clic, même sur un bouton en partie caché.
  await page.evaluate(() => { const b = document.querySelector('.rmac-guests button'); __scroll({ top: b.getBoundingClientRect().top + 14 - document.querySelector('.rmac-recap').getBoundingClientRect().top, behavior: 'instant' }); __moves = 0; });
  await rest();
  await page.mouse.click(...await page.evaluate(() => { const r = document.querySelector('.rmac-guests button').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 7]; }));
  await grow(70); await rest();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'g-1'); assert.equal(await moves(), 0, 'aucun saut au clic, ' + where); await grow(0);
  // Maintien renouvelé après une saisie au clavier, puis alerte réelle : le champ actif reste visible, le focus ne bouge pas.
  const before = await edge();
  await push(page); await grow(40); const renewed = await rest();
  assert.equal(renewed.name, before.name); assert.ok(renewed.clear, `récapitulatif agrandi : ${renewed.name} recouvert de ${renewed.over} px, ${where}`); await grow(0);
  await edge(); await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); dispatchEvent(new Event('offline')); });
  await page.waitForFunction(() => document.querySelector('[data-r=alert]').innerText.trim());
  const after = await rest();
  assert.equal(after.name, before.name); assert.ok(after.clear, `alerte : ${after.name} recouvert de ${after.over} px, ${where}`);
  // Écran quitté : plus aucun défilement de sa part.
  await edge(); await page.evaluate(() => RestoAddClient.fallback());
  await page.waitForFunction(() => !document.querySelector('.rmac-recap'));
  await page.evaluate(() => { __moves = 0; }); await page.setViewportSize({ width, height: height - 40 });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); assert.equal(await moves(), 0, 'écran fermé');
  assert.deepEqual(v.errors, []);
  await v.context.close();
}

/** Souris ou toucher réels : un champ activé au pointeur ne fait jamais défiler la page ; le clavier reprend la main au Tab suivant. */
async function pointer(browser, origin, [width, height], touch) {
  const v = await openForm(realClock(browser, touch ? { hasTouch: true, isMobile: true } : {}), origin, width, { height }), { page } = v, where = `${width}×${height} ${touch ? 'toucher' : 'souris'}`;
  await page.locator('.rmac-info-toggle').click();
  await page.evaluate(() => {
    window.__moves = 0; const own = window.scrollBy.bind(window); window.__scroll = own; window.scrollBy = (...a) => { __moves++; own(...a); };
    window.__rest = async () => { for (let y = -1, still = 0; still < 8;) { await new Promise(r => requestAnimationFrame(r)); if (scrollY === y) still++; else { still = 0; y = scrollY; } } };
  });
  const rest = () => page.evaluate(() => __rest()), moves = () => page.evaluate(() => __moves), zero = () => page.evaluate(() => { __moves = 0; }), grow = px => page.evaluate(px => { document.querySelector('.rmac-recap').style.paddingTop = px ? px + 'px' : ''; }, px);
  const active = () => page.evaluate(() => document.activeElement.name), clear = () => page.evaluate(() => { const e = document.activeElement.getBoundingClientRect(); return e.top > -1 && e.bottom <= document.querySelector('.rmac-recap').getBoundingClientRect().top + 1; });
  const press = async (name, spot) => {
    // L'ouverture de « Pour le service » défile en douceur : le point visé n'est retenu qu'une fois le champ immobile dessous.
    const at = await page.evaluate(async ([name, spot]) => {
      document.activeElement.blur();
      const field = document.querySelector(`.rmac [name=${name}]`), label = field.closest('label'), aim = spot === 'champ' ? field : label.querySelector('span');
      const point = () => { const r = aim.getBoundingClientRect(); return [r.left + 20, r.top + 6]; };
      for (const start = performance.now(); performance.now() - start < 5000;) {
        __scroll({ top: field.getBoundingClientRect().bottom - 20 - document.querySelector('.rmac-recap').getBoundingClientRect().top, behavior: 'instant' });
        const before = point(); await __rest(); const now = point();
        if (Math.abs(before[1] - now[1]) < 1 && label.contains(document.elementFromPoint(...now))) return now;
      }
      throw new Error('champ jamais immobile : ' + name);
    }, [name, spot]);
    await zero();
    await (touch ? page.touchscreen.tap(...at) : page.mouse.click(...at)); await rest();
    assert.equal(await active(), name, where);
  };
  for (const name of ['room', 'allergies']) for (const spot of ['champ', 'libellé']) {
    const what = `${where}, ${name} par le ${spot}`;
    await press(name, spot); assert.equal(await moves(), 0, 'activation : ' + what);
    await page.setViewportSize({ width, height: height - 260 }); await rest(); assert.equal(await moves(), 0, 'clavier logiciel : ' + what);
    await page.setViewportSize({ width, height }); await grow(80); await rest(); assert.equal(await moves(), 0, 'alerte : ' + what);
    await page.keyboard.type('12'); await rest(); assert.equal(await moves(), 0, 'saisie : ' + what); await grow(0); await rest();
  }
  // Le pointeur ne marque un champ que pour son propre geste : quitté puis repris sans touche ni pointeur (aide technique), il est montré.
  const leave = { 'focus perdu': () => document.activeElement.blur(), 'autre champ': () => document.querySelector('.rmac [name=room]').focus({ preventScroll: true }) };
  const assist = async what => {
    await page.evaluate(() => { const e = document.querySelector('.rmac [name=allergies]'); __scroll({ top: e.getBoundingClientRect().bottom - 20 - document.querySelector('.rmac-recap').getBoundingClientRect().top, behavior: 'instant' }); e.focus({ preventScroll: true }); });
    await rest(); assert.equal(await active(), 'allergies'); assert.ok(await clear(), `${what}, ${where}`);
  };
  const tap = async spot => { const at = await page.evaluate(spot => { const e = document.querySelector('.rmac [name=allergies]'), r = (spot === 'champ' ? e : e.closest('label').querySelector('span')).getBoundingClientRect(); return [r.left + 20, r.top + 6]; }, spot); await (touch ? page.touchscreen.tap(...at) : page.mouse.click(...at)); await rest(); };
  for (const spot of ['champ', 'libellé']) for (const [how, out] of Object.entries(leave)) {
    await press('allergies', spot); await page.evaluate(out); await assist(`aide technique après ${spot}, ${how}`);
    // Second appui sur le champ déjà actif : aucun saut, et le marqueur ne survit pas non plus. Au toucher, Chromium retire de lui-même le focus au second appui sur un libellé.
    await press('allergies', spot); await tap(spot); assert.equal(await moves(), 0, `second appui sur le ${spot}, ${where}`);
    await page.evaluate(out); await assist(`aide technique après second appui, ${spot}, ${how}`);
  }
  // Fenêtre quittée puis reprise : le champ reste actif, l'écran ne bouge pas.
  await press('allergies', 'champ'); await page.evaluate(() => { for (const type of ['focusout', 'focusin']) document.activeElement.dispatchEvent(new FocusEvent(type, { bubbles: true })); });
  await grow(70); await rest(); assert.equal(await moves(), 0, 'retour dans la fenêtre, ' + where); await grow(0); await rest();
  // Le clavier reprend la main, puis les touches d'édition ne l'arrêtent pas ; un vrai défilement, si.
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await rest(); assert.equal(await active(), 'allergies'); assert.ok(await clear(), 'Tab après pointeur, ' + where);
  for (const key of ['Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowLeft']) { await page.keyboard.press(key); await grow(70); await rest(); assert.ok(await clear(), `${key} dans le champ, ${where}`); await grow(0); await rest(); }
  await page.keyboard.press('PageDown'); await rest(); await zero(); await grow(70); await rest(); assert.equal(await moves(), 0, 'PageDown, ' + where); await grow(0);
  await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); await rest();
  if (touch) {
    const cdp = await page.context().newCDPSession(page), send = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === null ? [] : [{ x: 12, y }] });
    await send('touchStart', 300); for (let y = 290; y >= 220; y -= 10) await send('touchMove', y); await send('touchEnd', null);
  } else await page.mouse.wheel(0, 40);
  await rest(); await zero(); await grow(70); await rest(); assert.equal(await moves(), 0, 'défilement de la personne, ' + where); await grow(0);
  // Focus posé sans touche ni pointeur sur ce champ (aide technique) : il est montré.
  await page.evaluate(() => { document.activeElement.blur(); const e = document.querySelector('.rmac [name=allergies]'); __scroll({ top: e.getBoundingClientRect().bottom - 20 - document.querySelector('.rmac-recap').getBoundingClientRect().top, behavior: 'instant' }); e.focus({ preventScroll: true }); });
  await rest(); assert.ok(await clear(), 'aide technique, ' + where);
  assert.deepEqual(v.errors, []);
  await v.context.close();
}

async function stability(browser, origin) {
  const v = await openForm(browser, origin, 390, { height: 844 }), { page, engine: e } = v;
  await page.locator('.rmac input[name=room]').fill('204');
  await page.waitForTimeout(700);
  await page.locator('.rmac-slot').nth(3).click();
  await page.getByText('Table maintenue pour vous').waitFor();
  await page.waitForTimeout(500);
  await watch(page);
  for (let i = 0; i < 3; i++) { await push(page); await page.waitForTimeout(900); }
  const seen = await page.evaluate(() => { window.__stop = true; return window.__seen; });
  assert.equal(seen.length, 1, 'rien ne change à l’écran si l’état est le même :\n' + seen.join('\n'));
  assert.equal(await page.evaluate(() => window.__nodes.every(n => n.isConnected)), true, 'aucun bouton reconstruit');
  assert.equal(e.holds, 1, 'aucun nouveau maintien');

  // Synchronisation qui n'aboutit pas : l'affichage retenu est borné, l'état réel apparaît.
  e.stuck = true; await push(page);
  await page.waitForFunction(() => !/Disponible/.test(document.querySelector('.rmac-slots').innerText), null, { timeout: 6000 });
  assert.match(await slots(page), /Vérification|vérifier|impossible/);
  e.stuck = false;
  await page.waitForFunction(() => /Disponible/.test(document.querySelector('.rmac-slots').innerText), null, { timeout: 10000 });
  // Hors connexion : annoncé aussitôt.
  await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }); dispatchEvent(new Event('offline')); });
  await page.waitForFunction(() => document.querySelector('[data-r=alert]').innerText.trim() && !/Disponible/.test(document.querySelector('.rmac-slots').innerText), null, { timeout: 1200 });
  assert.deepEqual(v.errors, []);
  await v.context.close();
}

/** Vue seule, réponses pilotées : l'affichage retenu ne vaut jamais verdict et ne cache aucun refus. */
async function truth(browser, origin) {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await page.route('**/lf413-hote.html', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="fr"><link rel="stylesheet" href="/ui/tokens.css"><link rel="stylesheet" href="/ui/add-client/add-client.css"><main id="host"></main></html>' }));
  await page.goto(origin + '/lf413-hote.html');
  await page.evaluate(async () => {
    const { mountAddClient } = await import('/ui/add-client/add-client-view.mjs');
    const t = window.t = { reads: [], sent: 0, sync: false, held: true, local: true };
    const times = ['20:00', '20:15'];
    t.answer = (...states) => t.reads.at(-1).ok(times.map((time, i) => ({ time, state: states[i] ?? 'available' })));
    t.fail = code => t.reads.at(-1).ko(Object.assign(new Error(code), { code }));
    t.view = mountAddClient(document.getElementById('host'), { today: '2026-12-30', roomDelay: 0, initial: { room: '204' }, adapter: {
      services: () => [{ key: 'dinner', label: 'Dîner', enabled: true }], slotTimes: () => times,
      evaluateSlots: () => new Promise((ok, ko) => t.reads.push({ ok, ko })),
      holdTable: async () => ({ label: 'Table 1 · 4 places' }), isHeld: () => t.held && !t.sync, heldLocally: () => t.local, releaseTable: async () => {},
      syncing: () => t.sync, blocked: () => t.sync ? 'Données en cours de synchronisation.' : '',
      submit: async () => { t.sent++; return { ok: true }; } } });
  });
  const run = (f, arg) => page.evaluate(f, arg), tick = () => page.waitForTimeout(40), labels = () => page.locator('.rmac-slot b').allInnerTexts(), table = () => page.locator('.rmac-table').innerText();
  await run(() => t.answer()); await tick();
  await page.locator('.rmac-slot').first().click(); await tick();
  assert.match(await table(), /maintenue pour vous/i);
  // Refus réel à la première réponse : affiché tout de suite, même pendant une synchronisation.
  await run(() => { t.sync = true; t.view.refresh(); }); await tick();
  assert.deepEqual(await labels(), ['Disponible', 'Disponible']);
  await run(() => t.answer('available', 'full')); await tick();
  assert.deepEqual(await labels(), ['Disponible', 'Complet']);
  // Appui pendant la synchronisation : rien ne part avant un verdict neuf, puis un seul envoi.
  await run(() => t.view.refresh()); await tick();
  await page.locator('.rmac-submit').click(); await page.locator('.rmac-submit').click({ force: true }); await page.waitForTimeout(200);
  assert.equal(await run(() => t.sent), 0, 'aucun envoi sans verdict');
  await run(() => { t.sync = false; t.answer('held'); }); await page.waitForTimeout(200);
  assert.equal(await run(() => t.sent), 0, 'créneau perdu : aucun envoi');
  assert.match(await page.locator('[data-r=alert]').innerText(), /n’est plus/);
  // Maintien réellement perdu pendant une synchronisation : la mention disparaît sans attendre.
  await run(() => t.view.refresh()); await tick(); await run(() => t.answer()); await tick();
  await page.locator('.rmac-slot').first().click(); await tick();
  assert.match(await table(), /maintenue pour vous/i);
  await run(() => { t.sync = true; t.local = false; t.view.refresh(); }); await tick();
  assert.doesNotMatch(await table(), /maintenue/i);
  // Autre chambre ou autre type de client : l'état de la saisie précédente disparaît aussitôt, synchronisation ou non.
  await run(() => { t.sync = false; t.local = true; t.answer(); }); await tick();
  await page.locator('.rmac-slot').first().click(); await tick();
  const wait = ['Vérification…', 'Vérification…'], chosen = () => page.locator('.rmac-slot[aria-pressed="true"]').getAttribute('data-value');
  for (const sync of [false, true]) {
    await run(sync => { t.sync = sync; }, sync);
    const frames = page.evaluate(() => new Promise(done => { const seen = new Set(), input = document.querySelector('.rmac input[name=room]');
      input.addEventListener('input', () => { const start = performance.now(); requestAnimationFrame(function f() { seen.add([...document.querySelectorAll('.rmac-slot b')].map(b => b.textContent).join()); performance.now() - start < 150 ? requestAnimationFrame(f) : done([...seen]); }); }, { once: true }); }));
    await page.locator('.rmac input[name=room]').fill(sync ? '206' : '205');
    assert.deepEqual(await frames, [wait.join()], 'aucune image avec l’état de l’ancienne chambre');
    assert.equal(await chosen(), '20:00', 'l’heure choisie reste choisie');
    await run(() => t.answer('available', 'conflict')); await tick();
    assert.deepEqual(await labels(), ['Disponible', 'Chambre prise']);
  }
  await run(() => { t.sync = false; });
  await page.locator('.rmac-seg button').nth(1).click(); await tick();
  assert.deepEqual(await labels(), wait, 'type de client changé');
  await page.locator('.rmac-seg button').first().click(); await tick();
  await run(() => t.answer('available', 'conflict')); await tick();
  assert.match(await table(), /maintenue pour vous/i, 'le maintien suit l’heure choisie');
  await run(() => t.view.refresh()); await tick();
  // Droits retirés : aucun état retenu.
  await run(() => { t.sync = false; t.fail('FORBIDDEN'); }); await tick();
  assert.deepEqual(await labels(), []);
  // Relecture réussie puis confirmation : un envoi.
  await run(() => { t.local = true; t.view.refresh(); }); await tick(); await run(() => t.answer()); await tick();
  await page.locator('.rmac-submit').click(); await page.waitForTimeout(150);
  assert.equal(await run(() => t.sent), 1);
  await page.context().close();
}

async function run(browser) {
  const { server } = fixture, own = !server.listening;
  if (own) await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    const results = await Promise.allSettled([['cadrage clair', () => framing(browser, origin, 'light')], ['cadrage sombre', () => framing(browser, origin, 'dark')], ['stabilité', () => stability(browser, origin)], ['refus et confirmation', () => truth(browser, origin)],
      ['focus clavier 320', () => keyboard(browser, origin, [320, 640], { cpu: 4 })], ['focus clavier 360 sombre', () => keyboard(browser, origin, [360, 740], { theme: 'dark', reduced: 'reduce' })],
      ['focus clavier 390', () => keyboard(browser, origin, [390, 844], { cpu: 6, zooms: [100, 200] })], ['focus clavier paysage', () => keyboard(browser, origin, [844, 390])],
      // Zoom réel 200 % d'un écran 1280×720 : fenêtre CSS 640×360.
      ['focus clavier 1280×720 à 200 %', () => keyboard(browser, origin, [640, 360], { zooms: [100] })],
      ['souris', () => pointer(browser, origin, [640, 720], false)], ['toucher', () => pointer(browser, origin, [390, 844], true)]]
      .map(async ([name, test]) => { try { await test(); console.log('PASS mobile : ' + name); } catch (error) { console.error('FAIL mobile : ' + name); throw error; } }));
    const failed = results.filter(r => r.status === 'rejected').map(r => r.reason);
    if (failed.length) throw new AggregateError(failed, failed.map(f => f.message).join('\n---\n'));
  } finally { if (own) server.close(); }
}
module.exports = { run };
if (require.main === module) (async () => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  try { await run(browser); } catch (error) { console.error(error.message); process.exitCode = 1; } finally { await browser.close(); }
})();

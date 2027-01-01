'use strict';
// LF-FICHE-01 — Live Floor : fiche d'une table, « Réservations attendues » et liste des salles du plein écran.
// Données fictives ; aucune écriture ; aucun appel externe. Échap est envoyé à la page (le plein écran natif relève de lf-fullscreen-continuity).
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const { serve, openPage } = require('./fixtures/lf-ux-page.cjs'), { deskService, ops05 } = require('./fixtures/rm-desk-service.cjs');
const out = process.env.BROWSER_ARTIFACTS;
const SIZES = [[320, 640], [390, 844], [844, 390], [834, 1112], [1024, 768], [1440, 900]];
const ALLERGY = 'Fruits à coque, crustacés, sésame, lait de vache et traces éventuelles de gluten';
const NOTE = 'Demande fictive très longue : table calme près de la fenêtre, chaise haute, fauteuil roulant, arrivée possible en deux temps. '.repeat(3) + 'M'.repeat(70);
const LONG_ROOM = 'Grande terrasse panoramique du jardin d’hiver';

/** Service fictif : T2 = un badge, T1 = aucun, T3 = tout, T5 = passage installé. `rights` : droit « Informations client ». */
function service({ time = '19:14', rights = true, edit = () => {} } = {}) {
  const clock = ops05.at(time), V = deskService({ clock }), rpc = V.rpc, snapshot = V.snapshot; V.clock = clock;
  const row = n => V.state.reservations.find(r => r.tables.includes(n) && !['released'].includes(r.status));
  V.state.rooms.find(r => r.id === 'terrasse').name = LONG_ROOM;
  V.mentions = new Map([[row(2).id, { v: 1, vip: false, regular: true, occasion: null }], [row(3).id, { v: 1, vip: true, regular: true, occasion: 'other', occasion_note: 'Départ en retraite fictif' }]]);
  V.extra = new Map([[row(3).id, { notes: `${NOTE}\nALLERGIES À VÉRIFIER : ${ALLERGY}` }]]);
  for (const n of [1, 2, 3]) row(n).time = '19:00';
  row(3).client = 'Prénom composé fictif au nom de famille particulièrement long';
  edit(V, row);
  V.snapshot = () => { const s = snapshot(); for (const r of s.reservations) { r.guest_mentions = V.mentions.get(r.id) ?? null; r.guest_mentions_revision = 0; Object.assign(r, V.extra.get(r.id)); } V.patch?.(s); return s; };
  V.rpc = async (name, args) => { if (name === 'guest_mentions_read_v1' && rights) { V.calls.push({ name, args }); return { data: [], error: null }; } return rpc(name, args); };
  V.row = row; return V;
}
async function openFloor(page) {
  await page.locator('.rmdk .rmtv-tb').first().waitFor(); await page.locator('.rmdk [data-act=floor]:visible').first().click();
  const floor = page.locator('#rmLiveFloor');
  await floor.locator('#srcBtn').filter({ hasText: 'Service réel · synchronisé' }).waitFor({ state: 'attached' }); return floor;
}
const card = async (floor, n) => { await floor.locator('#plan').getByRole('button', { name: new RegExp(`^T${n} · `) }).press('Enter'); const pop = floor.locator('#pop'); await pop.locator('h3').filter({ hasText: `T${n}` }).waitFor(); return pop; };
const close = pop => pop.locator('[data-a=close]').click();
const noWrite = (V, label) => { assert.deepEqual(V.writes(), [], label); assert.equal(V.calls.some(c => /write/.test(c.name)), false, label + ' : aucune écriture'); };

/** Fiche : espaces, zones tactiles, débordement, défilement local, fermeture toujours atteignable. */
const cardFaults = pop => pop.evaluate(async pop => {
  const root = pop.getRootNode(), bad = [], box = n => n.getBoundingClientRect(), wrap = box(root.querySelector('#wrap'));
  const info = pop.querySelector('.lfx-guest-info'), edit = pop.querySelector('[data-lfx-edit]'), badges = pop.querySelector('.lfx-badges');
  const x = pop.querySelector('[data-a=close]'), p = box(pop);
  if ((edit || badges) && !info) bad.push('zone client absente');
  const parts = info ? [...info.children] : [badges, pop.querySelector('.note'), edit].filter(Boolean);
  for (let i = 1; i < parts.length; i++) { const gap = box(parts[i]).top - box(parts[i - 1]).bottom; if (gap < 7.5 || gap > 12.5) bad.push(`espace ${gap.toFixed(1)} px avant ${parts[i].className}`); }
  if (info?.nextElementSibling && box(info.nextElementSibling).top - box(info).bottom < 7.5) bad.push('zone client collée à la suite');
  if (p.left < -0.5 || p.right > innerWidth + 0.5 || p.top < wrap.top - 0.5 || p.bottom > wrap.bottom + 0.5) bad.push('fiche hors du plan');
  if (p.height > wrap.height + 0.5) bad.push(`fiche plus haute que le plan : ${p.height.toFixed(0)} > ${wrap.height.toFixed(0)}`);
  if (pop.scrollWidth > pop.clientWidth + 1) bad.push('débordement horizontal');
  for (const node of pop.querySelectorAll('.g,.note,.lfx-badge,.lfx-badge-t,.row,.row span,button')) if (box(node).left < p.left - 0.5 || box(node).right > p.right + 0.5 || node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline') bad.push('coupé : ' + (node.className || node.textContent.slice(0, 20)));
  for (const node of pop.querySelectorAll('button')) if (box(node).height < 43.5 || box(node).width < 43.5) bad.push(`tactile ${box(node).width.toFixed(0)}×${box(node).height.toFixed(0)} : ${node.getAttribute('aria-label') || node.textContent}`);
  const reach = () => { const b = box(x), hit = root.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return hit === x || x.contains(hit); };
  // La page normale d'un téléphone défile : la fiche est d'abord amenée à l'écran, comme avec le doigt.
  x.scrollIntoView({ block: 'center' }); if (!reach()) bad.push('Fermer inatteignable en haut');
  for (const node of pop.querySelectorAll('button')) { node.scrollIntoView({ block: 'center' }); const b = box(node), hit = root.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); if (hit !== node && !node.contains(hit)) bad.push(`recouvert : ${node.getAttribute('aria-label') || node.textContent} par ${hit?.id || hit?.className || hit?.tagName}`); }
  pop.scrollTop = pop.scrollHeight; await new Promise(done => requestAnimationFrame(done));
  const last = pop.lastElementChild; last.scrollIntoView({ block: 'center' }); const l = box(last), under = root.elementFromPoint(l.x + 20, l.bottom - 6);
  if (!pop.contains(under)) bad.push(`fin de fiche recouverte par ${under?.id || under?.className}`);
  pop.scrollTop = pop.scrollHeight; const b = box(x), hit = root.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
  if (pop.scrollHeight > pop.clientHeight + 1 && !pop.scrollTop) bad.push('la fiche ne défile pas');
  if (b.top < box(pop).top - 0.5 || b.bottom > box(pop).bottom || pop.contains(hit) && !x.contains(hit)) bad.push('Fermer ne reste pas en vue, fiche défilée');
  pop.scrollTop = 0;
  return bad;
});
const panelFaults = side => side.evaluate(side => {
  const bad = [], box = n => n.getBoundingClientRect();
  for (const row of side.querySelectorAll('.lfx-arr')) {
    const edit = row.querySelector(':scope > [data-lfx-edit]'); if (!edit) continue;
    const gap = box(edit).top - box(edit.previousElementSibling).bottom, name = row.querySelector('.lfx-arr-name').textContent;
    if (gap < 7.5 || gap > 12.5) bad.push(`${name} : ${gap.toFixed(1)} px`);
    if (box(edit).height < 43.5) bad.push(name + ' : bouton ' + box(edit).height);
    if (Math.abs(box(edit).left - box(row.querySelector('.lfx-arr-tags').firstElementChild ?? edit).left) > 0.5) bad.push(name + ' : bouton non aligné');
    for (const node of row.querySelectorAll('.lfx-badge,.lfx-chip,button')) if (box(node).right > box(row).right + 0.5) bad.push(name + ' : déborde ' + node.className);
  }
  return bad;
});
const openPanel = async floor => {
  if (await floor.locator('#drawerBtn').isVisible()) { if (await floor.locator('#drawerBtn').getAttribute('aria-expanded') !== 'true') await floor.locator('#drawerBtn').click(); }
  else if (await floor.locator('.stabs [data-side=arr]').isVisible().catch(() => false)) await floor.locator('.stabs [data-side=arr]').click();
  await floor.locator('#side .lfx-arr').first().waitFor(); return floor.locator('#side');
};
const contrast = (node, picker) => node.evaluate((node, picker) => {
  const rgb = v => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const lum = v => { const [r, g, b] = rgb(v).map(n => (n /= 255) <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const own = getComputedStyle(node).backgroundColor, bg = /, 0\)$|transparent/.test(own) ? getComputedStyle(node.closest('select'), picker).backgroundColor : own;
  const [a, b] = [lum(getComputedStyle(node).color), lum(bg)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05);
}, picker);

async function size(browser, local, [width, height], theme) {
  const V = service(), tag = `${width}×${height} ${theme}`, app = await openPage(browser, local, V, { width, height, theme, native: false, clock: V.clock }), { page } = app;
  const shot = name => out && page.screenshot({ path: path.join(out, `${width}-${theme}-${name}.png`) }), faults = [];
  const see = (label, list) => faults.push(...list.map(item => `${label} : ${item}`));
  const floor = await openFloor(page);
  for (const full of [false, true]) {
    if (full) { await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor(); }
    const where = full ? 'plein écran' : 'normal', view = `${full ? 'plein' : 'normal'}`;
    for (const [n, count] of [[2, 1], [1, 0], [3, 4]]) {
      const pop = await card(floor, n); await pop.locator('[data-lfx-edit]').waitFor();
      assert.equal(await pop.locator('.lfx-badge').count(), count, `${tag} T${n} : tous les badges, sans limite de deux`);
      if (n === 3) { assert.equal(await pop.locator('.lfx-badge').first().getAttribute('data-mention'), 'allergy', 'allergie en premier'); assert.match(await pop.locator('.lfx-badge').first().innerText(), /traces éventuelles de gluten/); }
      see(`${where} T${n}`, await cardFaults(pop)); if (n !== 1) await shot(`${view}-T${n}`);
      assert.equal(await pop.locator('.btn.main').innerText(), 'Placer la réservation', 'action principale inchangée');
      await close(pop); await pop.waitFor({ state: 'hidden' });
    }
    const side = await openPanel(floor); see(where + ' attendues', await panelFaults(side)); assert.ok(await side.locator('.lfx-arr > [data-lfx-edit]').count() >= 3);
    const late = side.locator('.lfx-arr').filter({ hasText: 'Retard fictif' }); if (await late.count()) await late.scrollIntoViewIfNeeded(); await shot(view + '-attendues');
    if (await floor.locator('[data-drawer-close]').isVisible()) await floor.locator('[data-drawer-close]').click();
  }
  // Informations client s'ouvre et se referme sans écrire.
  const pop = await card(floor, 2); await pop.locator('[data-lfx-edit]').click(); await floor.locator('#lfServiceDialog [data-lfx-edit-close]').click();
  if (await pop.isVisible()) await close(pop);
  await rooms(floor, page, tag, see, shot);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), tag + ' débordement de page');
  assert.deepEqual(faults, [], tag); noWrite(V, tag); assert.deepEqual(app.errors, [], tag); assert.deepEqual(app.external, [], tag); await app.close();
}

const BASE = () => CSS.supports('appearance', 'base-select') && CSS.supports('selector(::picker(select))');
const viewOf = floor => floor.evaluate(host => { const r = host.shadowRoot; return { room: r.querySelector('#fullRoom').value, full: r.querySelector('#lf').hasAttribute('data-full'), open: r.querySelector('#fullRoom').matches(':open') }; });
async function rooms(floor, page, tag, see, shot) {
  const select = floor.locator('#fullRoom'), supported = await page.evaluate(BASE);
  assert.ok(supported, 'le Chromium de test connaît base-select ; sans lui ce cas ne prouve rien');
  await select.click(); await page.waitForFunction(() => document.querySelector('#rmLiveFloor').shadowRoot.querySelector('#fullRoom').matches(':open')); await shot('salles');
  see('salles', await select.evaluate(select => {
    const bad = [], css = getComputedStyle(select); if (css.appearance !== 'base-select') bad.push('liste native : ' + css.appearance);
    if (select.getBoundingClientRect().height < 43.5) bad.push('champ trop bas');
    for (const option of select.options) { const b = option.getBoundingClientRect(); if (b.height < 43.5) bad.push(`option ${b.height.toFixed(0)} px`); if (b.left < 0 || b.right > innerWidth) bad.push('option hors écran'); if (option.scrollWidth > option.clientWidth + 1) bad.push('titre coupé : ' + option.text); }
    return bad;
  }));
  if (await select.evaluate(n => getComputedStyle(n).appearance === 'base-select')) {
    for (const option of await select.locator('option').all()) assert.ok(await contrast(option, '::picker(select)') >= 4.5, tag + ' contraste des options');
    const start = await viewOf(floor); assert.equal(start.open, true);
    await page.keyboard.press('End'); await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown'); assert.equal((await viewOf(floor)).room, start.room, 'rien ne change avant validation');
    await page.keyboard.press('Escape'); assert.deepEqual(await viewOf(floor), { ...start, open: false }, tag + ' : Échap ferme la liste, pas le plein écran');
    assert.equal(await select.evaluate(n => n.getRootNode().activeElement === n), true, 'focus rendu au champ');
    await page.keyboard.press('Space'); await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    const chosen = await viewOf(floor); assert.equal(chosen.open, false); assert.equal(chosen.room, await select.evaluate(n => n.options[1].value), 'choix au clavier');
    const width = () => select.evaluate(n => Math.round(n.closest('.lfx-room').getBoundingClientRect().width)), before = [];
    for (const index of [0, 1, 2]) { await select.selectOption({ index }); before.push(await width()); } assert.deepEqual(before, Array(3).fill(before[0]), tag + ' : la barre ne bouge pas d’une salle à l’autre');
    await select.click(); const all = select.locator('option').first(); await (await page.evaluate(() => matchMedia('(any-pointer:coarse)').matches) ? all.tap() : all.click());
    assert.equal((await viewOf(floor)).room, 'all', 'choix au doigt ou à la souris');
  } else await page.keyboard.press('Escape');
  // Repli : sans la règle conditionnelle, la liste du système reste celle d'avant et choisit toujours une salle.
  if (!(await viewOf(floor)).full) { await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor(); }
  await select.evaluate(n => { for (const style of n.getRootNode().querySelectorAll('style')) for (let i = style.sheet.cssRules.length - 1; i >= 0; i--) if (style.sheet.cssRules[i].conditionText?.includes('base-select')) style.sheet.deleteRule(i); });
  assert.equal(await select.evaluate(n => getComputedStyle(n).appearance), 'none', 'repli natif');
  const value = await select.evaluate(n => n.options[2].value); await select.selectOption(value); assert.equal((await viewOf(floor)).room, value); await select.selectOption('all');
  await page.keyboard.press('Escape'); assert.equal((await viewOf(floor)).full, false, 'liste fermée : Échap quitte toujours la vue agrandie');
}

const delay = async pop => (await pop.locator('.row').innerText()).replace(/\s+/g, ' ');
const clockCase = (time, expected, pill, edit) => async (browser, local) => {
  const V = service({ time, edit }), app = await openPage(browser, local, V, { clock: V.clock }), floor = await openFloor(app.page), pop = await card(floor, 2);
  assert.equal(await delay(pop), 'Prévu à 19:00 ' + expected); assert.equal(await pop.locator('.pill').innerText(), pill, 'statut et seuil inchangés');
  noWrite(V, time); assert.deepEqual(app.errors, []); await app.close();
};
const special = {
  async 'rotation compacte : sélecteur et commandes visibles'(browser, local) {
    const V = service(), app = await openPage(browser, local, V, { width: 320, height: 640, native: false, clock: V.clock }), { page } = app;
    try {
      const floor = await openFloor(page); await floor.locator('#zfull').click(); await floor.locator('#fullExit').waitFor();
      const select = floor.locator('#fullRoom');
      assert.ok(await page.evaluate(BASE), 'le Chromium de test connaît base-select');
      await select.selectOption({ label: 'Salon' });
      const room = await select.inputValue();
      for (const width of [640, 641, 667, 736, 768, 834, 844]) {
        await page.setViewportSize({ width, height: 320 });
        await floor.locator('#lfServiceToolbar [data-layout=phone-landscape]').waitFor();
        await floor.evaluate(async () => { await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
        const bad = await floor.evaluate(host => {
          const root = host.shadowRoot, bar = root.querySelector('#lfServiceToolbar'), bad = [];
          const controls = [...bar.querySelectorAll('button:not([hidden]), #fullRoom')].filter(n => n.getClientRects().length);
          for (const node of controls) {
            const b = node.getBoundingClientRect(), hit = root.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
            if (b.left < -0.5 || b.right > innerWidth + 0.5 || b.top < -0.5 || b.bottom > innerHeight + 0.5) bad.push((node.id || node.textContent) + ' : hors écran');
            if (b.width < 43.5 || b.height < 43.5) bad.push((node.id || node.textContent) + ' : trop petit');
            if (hit !== node && !node.contains(hit)) bad.push((node.id || node.textContent) + ' : recouvert');
          }
          const modes = bar.querySelector('.lfs-modes').getBoundingClientRect(), rooms = bar.querySelector('.lfx-room').getBoundingClientRect();
          if (modes.right > rooms.left + 0.5) bad.push('navigation et salle superposées');
          return bad;
        });
        assert.deepEqual(bad, [], width + ' paysage');
        assert.equal(await select.inputValue(), room, 'salle conservée après rotation');
        assert.equal((await viewOf(floor)).full, true);
      }
      noWrite(V, 'rotation compacte'); assert.deepEqual(app.errors, []); assert.deepEqual(app.external, []);
    } finally { await app.close(); }
  },
  'horaire 18:50': clockCase('18:50', 'Dans 10 min', 'Prévue'), 'horaire 19:00': clockCase('19:00', 'Attendu maintenant', 'Prévue'),
  'horaire 19:14': clockCase('19:14', 'En retard de 14 min', 'Prévue'), 'horaire 19:19': clockCase('19:19', 'En retard de 19 min', 'Prévue'),
  'horaire 19:20': clockCase('19:20', 'En retard de 20 min', 'Présence à vérifier'),
  'horaire arrivé en retard': clockCase('19:14', 'Client arrivé · à installer', 'Prévue', (V, row) => { row(2).status = 'arrived'; }),
  'horaire arrivé en avance': clockCase('18:50', 'Client arrivé · à installer', 'Prévue', (V, row) => { row(2).status = 'arrived'; }),
  async 'installé et libre inchangés'(browser, local) {
    const V = service(), app = await openPage(browser, local, V, { clock: V.clock }), floor = await openFloor(app.page);
    let pop = await card(floor, 5); assert.equal(await pop.locator('.pill').innerText(), 'Installée'); assert.equal(await delay(pop), 'Installé 18:55 Fin prévue 20:25 reste 71 min'); await close(pop);
    pop = await card(floor, 9); assert.equal(await pop.locator('.pill').innerText(), 'Libre'); assert.match(await pop.innerText(), /Libre jusqu’à/); assert.equal(await pop.locator('.lfx-guest-info').count(), 0); noWrite(V, 'installé'); await app.close();
  },
  async 'plusieurs tables et rangs'(browser, local) {
    const V = service({ edit: (V, row) => { row(11).time = '19:00'; V.mentions.set(row(11).id, { v: 1, vip: true, regular: false, occasion: null }); } }), app = await openPage(browser, local, V, { clock: V.clock }), floor = await openFloor(app.page);
    for (const n of [11, 12]) { const pop = await card(floor, n); assert.equal(await delay(pop), 'Prévu à 19:00 En retard de 14 min'); assert.deepEqual(await cardFaults(pop), []); await close(pop); }
    noWrite(V, 'fusion'); await app.close();
  },
  async 'passage de minuit'(browser, local) {
    const midnight = ops05.at('23:59') + 6 * 60000, stamp = m => new Date(midnight + m * 60000).toISOString();
    const V = service({ time: '23:59' }); V.state.reservations = V.state.reservations.filter(r => !r.time.startsWith('23:')); V.state.reservations = V.state.reservations.filter(r => !r.time.startsWith('23:')); V.patch = s => { s.hours.dinner_end = '02:00:00'; for (const [n, m] of [[2, -10], [3, 10]]) { const r = s.reservations.find(x => x.id === V.row(n).id); r.starts_at = stamp(m); r.ends_at = stamp(m + 90); } };
    const app = await openPage(browser, local, V, { clock: midnight }), floor = await openFloor(app.page);
    let pop = await card(floor, 2); assert.equal(await delay(pop), 'Prévu à 23:55 En retard de 10 min'); await close(pop);
    pop = await card(floor, 3); assert.equal(await delay(pop), 'Prévu à 00:15 Dans 10 min'); noWrite(V, 'minuit'); await app.close();
  },
  async 'prévision et heure réelle'(browser, local) {
    const V = service({ edit: (V, row) => { row(6).time = '21:15'; } }), app = await openPage(browser, local, V, { clock: V.clock }), floor = await openFloor(app.page);
    const at = async minutes => { await floor.locator('#mFore').click(); await floor.locator('#scrub').evaluate((n, v) => { n.value = v; n.dispatchEvent(new Event('input', { bubbles: true })); }, minutes); };
    // 21:05 projeté : l'écart se lit depuis l'heure du curseur, pas depuis 19:14 (il vaudrait 121).
    await at(21 * 60 + 5); let pop = await card(floor, 6); assert.equal(await delay(pop), 'Prévu à 21:15 Dans 10 min'); await close(pop);
    await at(18 * 60 + 50); pop = await card(floor, 2); assert.equal(await delay(pop), 'Prévu à 19:00 Dans 10 min'); await close(pop);
    await floor.locator('#mLive').click(); pop = await card(floor, 2); assert.equal(await delay(pop), 'Prévu à 19:00 En retard de 14 min'); noWrite(V, 'prévision'); await app.close();
  },
  async 'sans droit : aucun bouton'(browser, local) {
    const V = service({ rights: false }), app = await openPage(browser, local, V, { clock: V.clock }), floor = await openFloor(app.page);
    for (const n of [2, 3, 1]) { const pop = await card(floor, n); assert.equal(await pop.locator('[data-lfx-edit]').count(), 0); assert.equal(await pop.locator('.lfx-guest-info').count(), n === 1 ? 0 : 1); assert.deepEqual(await cardFaults(pop), []); await close(pop); }
    assert.equal(await (await openPanel(floor)).locator('[data-lfx-edit]').count(), 0); noWrite(V, 'sans droit'); await app.close();
  },
  async 'attendues : libellés et ordre inchangés'(browser, local) {
    const V = service({ time: '19:16' }), app = await openPage(browser, local, V, { clock: V.clock }), side = await openPanel(await openFloor(app.page));
    assert.equal(await side.locator('.lfx-arr').filter({ hasText: 'T2 premier' }).locator('.lfx-chip').innerText(), 'En retard · 16 min');
    const times = await side.locator('[data-list=expected] .lfx-arr-time').allInnerTexts(); assert.deepEqual(times.slice(0, 3), ['19:00', '19:00', '19:00']); await app.close();
  },
};

(async () => {
  if (out) fs.mkdirSync(out, { recursive: true });
  const server = await serve(), browser = await chromium.launch({ args: ['--no-sandbox', '--no-proxy-server'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const only = (process.env.LF_CARD_ONLY || '').split(',').filter(Boolean);
  const jobs = [...SIZES.flatMap(s => ['light', 'dark'].map(theme => [`${s.join('×')} ${theme}`, () => size(browser, server.local, s, theme)])), ...Object.entries(special).map(([name, run]) => [name, () => run(browser, server.local)])];
  const queue = jobs.filter(([name]) => !only.length || only.some(o => name.startsWith(o))); let failed = queue.length ? 0 : 1, passed = 0;
  await Promise.all(Array.from({ length: 3 }, async () => { for (let job; (job = queue.shift());) try { await job[1](); passed++; console.log('PASS', job[0]); } catch (error) { failed++; console.error('FAIL', job[0], error.message.slice(0, 1200)); } }));
  await browser.close(); server.close(); console.log(`LF-FICHE-01 : ${passed} réussi(s), ${failed} échec(s)`); process.exitCode = failed ? 1 : 0;
})();

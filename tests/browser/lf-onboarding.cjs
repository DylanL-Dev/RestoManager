'use strict';
// LF-ONBOARDING-01 (#411) : vraie page, vraie identité, données fictives en mémoire. Aucun accès extérieur.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright'), fixture = require('./rm013a-management.cjs');
const out = path.resolve(process.env.BROWSER_ARTIFACTS || 'test-results/rm016-onboarding');
const pass = text => console.log('PASS ' + text);
const center = '#rmLearningCenter', by = (page, name, exact = true) => page.locator(center).getByRole('button', { name, exact });
const plus = page => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('restomanager:learning:v1:') && !k.endsWith(':invitation')).map(([k, v]) => [k, JSON.parse(v).plus]));
async function openHelpControl(page) {
 // Do not race the legacy shell against the asynchronous desk mount after reload.
 await page.waitForFunction(()=>{const requested=document.querySelector('meta[name="restomanager-channel"]')?.content==='dev'&&document.querySelector('meta[name="restomanager-tables-v2"]')?.content==='desk'&&new URL(location.href).searchParams.get('tables')!=='historique';return !requested||!!window.RestoTablesDesk});
 await page.waitForFunction(()=>!window.RestoTablesDesk||window.RestoScreens.current()!=='tables'||window.RestoTablesDesk.visible||!!window.RestoTablesDesk.reason);
 const direct=page.locator('.rmdk [data-act="help"]:visible, #rmLearningHelp:visible');
 const menu=page.locator('.rmdk [data-act="menu"]:visible');
 await direct.or(menu).first().waitFor({state:'visible'});
 if(await direct.isVisible())await direct.click();else {await menu.click();await page.locator('.rmdk-menu [data-act="help"]:visible').click()}
}
async function help(page) { await openHelpControl(page); await page.locator('.rmHub').waitFor(); }
/** Écoute les requêtes : l'aide ouverte ne doit rien demander, ni au service, ni ailleurs. */
function quiet(page) { const seen = [], on = r => seen.push(r.url()), calls = fixture.getCalls().length; page.on('request', on); return name => { page.off('request', on); assert.deepEqual(seen, [], name + ' : aucune requête'); assert.equal(fixture.getCalls().length, calls, name + ' : aucun appel métier'); }; }
async function fits(page, name) {
  const r = await page.evaluate(sel => { const c = document.querySelector(sel), b = c.getBoundingClientRect(); return { over: c.scrollWidth - c.clientWidth, page: document.documentElement.scrollWidth - innerWidth, left: b.left, right: innerWidth - b.right,
    small: [...c.querySelectorAll('button, summary, .rmHubSwitch')].filter(n => n.getClientRects().length && n.getBoundingClientRect().height < 43.5).map(n => n.textContent),
    clipped: [...c.querySelectorAll('button, .rmStageAction, h2, h3, .rmHubBadge')].filter(n => n.getClientRects().length && n.scrollWidth > n.clientWidth + 1).map(n => n.textContent) }; }, center);
  assert.ok(r.over <= 1 && r.page <= 1 && r.left >= 0 && r.right >= 0, name + ' déborde ' + JSON.stringify(r)); assert.deepEqual(r.small, [], name + ' : cibles de 44 px'); assert.deepEqual(r.clipped, [], name + ' : textes entiers');
}
/** Contraste réel des textes visibles, fonds superposés compris (4,5:1). */
async function contrast(page, name) {
  const low = await page.evaluate(sel => {
    const rgb = c => { const m = c.match(/[\d.]+/g).map(Number); return { c: m.slice(0, 3), a: m[3] ?? 1 }; }, lum = c => c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
    const back = n => { for (let e = n; e; e = e.parentElement) { const b = rgb(getComputedStyle(e).backgroundColor); if (b.a === 1) return b.c; } return [255, 255, 255]; };
    return [...document.querySelectorAll(sel + ' *')].filter(n => n.getClientRects().length && !n.disabled && !n.closest('button:disabled') && !n.classList.contains('rmLearnSr') && [...n.childNodes].some(t => t.nodeType === 3 && t.data.trim())).map(n => { const a = lum(rgb(getComputedStyle(n).color).c), b = lum(back(n)); return [n.textContent.trim().slice(0, 40), (Math.max(a, b) + .05) / (Math.min(a, b) + .05)]; }).filter(x => x[1] < 4.5);
  }, center);
  assert.deepEqual(low, [], name + ' : contraste');
}
async function shot(page, name) { await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' }); }

async function demo(browser, origin, width, theme) {
  const v = await fixture.open(browser, origin, width, 'fb_admin'), { page } = v, id = `${width} ${theme}`; page.setDefaultTimeout(8000);
  await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme); await help(page);
  const done = quiet(page); await fits(page, 'accueil ' + id); await contrast(page, 'accueil ' + id); await shot(page, `accueil-${width}-${theme}`);
  // 360 px : texte élargi, comme avec une police de secours. Le pied grandit sans cacher le geste suivant.
  if (width === 360) await page.addStyleTag({ content: '#rmLearningCenter .rmDemoHost *, #rmLearningCenter .rmDemoFoot * { letter-spacing: 1.6px !important }' });
  const keyboardOnly = width === 1440 && theme === 'dark';
  await by(page, 'Commencer la visite').click(); let steps = 0, chapters = new Set();
  while (await page.locator('.rmDemoCount').textContent() !== 'Fin') {
    assert.ok(++steps < 60, 'La démonstration se termine'); chapters.add(await page.locator('.rmDemoSay h2').textContent());
    assert.match(await page.locator('.rmLearnHeader .rmLearnEyebrow').textContent(), /FICTIVES/, 'Mention fictive toujours visible'); assert.equal(await page.locator('.rmStage button').count(), 0, 'Scène montrée, pas manipulable');
    if (steps % 4 === 1) { await fits(page, `démo ${id} ${steps}`); await contrast(page, `démo ${id} ${steps}`); }
    if (steps === 19) await shot(page, `demo-${width}-${theme}`);
    if (await page.locator('[data-next]').count()) assert.ok(await page.evaluate(() => { const b = document.querySelector('[data-next]').getBoundingClientRect(), f = document.querySelector('.rmDemoFoot').getBoundingClientRect(); return document.querySelector('.rmDemoCount').textContent.includes('étape 1 ') || b.bottom <= f.top + 1; }), `Geste suivant visible ${id} ${steps}`);
    const before = await page.locator('.rmDemoCount').textContent(); if (keyboardOnly || steps % 2) await page.keyboard.press(steps % 3 ? 'ArrowRight' : 'PageDown'); else await page.locator('.rmDemoFoot .rmLearnPrimary').click();
    await page.waitForFunction(t => document.querySelector('.rmDemoCount').textContent !== t, before);
    assert.ok(await page.evaluate(sel => document.querySelector(sel).contains(document.activeElement), center), 'Le focus reste dans la fenêtre');
  }
  assert.match(await page.locator('.rmCheer').innerText(), /Visite terminée/); assert.equal(await page.locator(center + ' .rm-confetti').count(), 1, 'Confettis à la fin de la visite'); await shot(page, `visite-bravo-${width}-${theme}`);
  assert.equal(chapters.size, 6); assert.equal(await page.locator('.rmDemoEnd [data-state=soon]').count(), 0); assert.match(await page.locator('.rmDemoEnd').innerText(), /Client de passage sur poste employé\s+Selon activation/);
  await fits(page, 'fin ' + id); await contrast(page, 'fin ' + id); await shot(page, `demo-fin-${width}-${theme}`); await page.keyboard.press('ArrowLeft'); assert.match(await page.locator('.rmDemoCount').textContent(), /Chapitre 6/);
  await page.getByRole('button', { name: /^Chapitre 3/ }).click(); await page.keyboard.press('Escape'); assert.equal(await page.locator(center).isVisible(), false); await help(page); await by(page, 'Reprendre au chapitre 3').click(); assert.match(await page.locator('.rmDemoCount').textContent(), /Chapitre 3, étape 1/);
  done('démonstration ' + id); assert.deepEqual(v.errors, []); await v.context.close(); pass(`Visite guidée complète, ${steps} étapes, clavier et reprise, ${id}`);
}

async function path_(browser, origin, reduced) {
  const v = await fixture.open(browser, origin, reduced ? 390 : 1440, 'fb_admin'), { page } = v; page.setDefaultTimeout(8000);
  if (reduced) { await page.emulateMedia({ reducedMotion: 'reduce' }); await page.reload(); await page.waitForFunction(() => window.RestoSupabaseReady === true); }
  await page.evaluate(() => { window.__party = 0; const o = window.RestoUX.celebrate; window.RestoUX.celebrate = () => { window.__party++; o(); }; });
  await help(page); const done = quiet(page); await page.locator('[data-job=accueil]').click(); await fits(page, 'parcours'); await contrast(page, 'parcours'); await by(page, 'Commencer').click();
  for (const title of ['Ouvrir et verrouiller son espace', 'Prendre un client en charge', 'Installer, puis libérer']) { assert.equal(await page.locator('.rmHubTitle').textContent(), title); assert.equal(await page.evaluate(() => document.activeElement.textContent), title, 'Le focus suit la leçon'); await by(page, 'J’ai compris').click(); }
  assert.match(await page.locator(center + '>.rmLearnStatus').textContent(), /Prise en main terminée/); assert.match(await page.locator('.rmCheer').innerText(), /Prise en main terminée[\s\S]*Accueil/);
  assert.equal(await page.evaluate(() => window.__party), reduced ? 0 : 1); assert.equal(await page.locator('.rm-toast').count(), 0, 'Pas de fausse bulle de record');
  if (!reduced) { assert.equal(await page.locator(center + ' .rm-confetti').count(), 1, 'Confettis devant la fenêtre d’aide'); await page.clock.runFor(2500); assert.equal(await page.locator('.rm-confetti').count(), 0, 'Animation courte'); await page.clock.runFor(12000); assert.equal(await page.locator('.rmCheer').count(), 0, 'Le bandeau disparaît seul'); }
  await by(page, 'Continuer').click(); const doAct = id => page.locator(`.rmStage button[data-act="${id}"]`).click();
  for (const a of ['accompany', 'change', 'table-3', 'change', 'table-6', 'install', 'release', 'left']) { await doAct(a); assert.ok(await page.evaluate(() => document.activeElement.closest('.rmStage')), 'Le focus reste dans l’exercice'); }
  assert.match(await page.locator('.rmHubEnd').innerText(), /Exercice réussi/); assert.equal(await page.locator('.rmCheer').count(), 1); assert.equal(await page.evaluate(() => window.__party), reduced ? 0 : 2, 'Exercice fêté');
  await shot(page, reduced ? 'bravo-390-sans-animation' : 'bravo-1440'); await page.clock.runFor(20000); await by(page, 'Refaire l’exercice').click(); for (const a of ['accompany', 'install', 'release', 'left']) await doAct(a);
  assert.equal(await page.locator('.rmCheer').count(), 1); assert.equal(await page.evaluate(() => window.__party), reduced ? 0 : 2, 'Refaire : pas de confettis répétés');
  done('parcours');
  // Guide sur l'écran réel, puis exercice RM-016 : eux aussi sont fêtés.
  await page.clock.runFor(20000); await page.evaluate(() => window.RestoTutorial.startCourse('home', { restart: true })); while (await page.locator('#rmLearningCoach').isVisible()) { const t = await page.locator('#rmGuideCount').textContent(); await page.locator('#rmGuideNext').click(); await page.waitForFunction(x => document.getElementById('rmGuideCount')?.textContent !== x, t); }
  assert.match(await page.locator('.rmCheer').innerText(), /Guide terminé/); assert.equal(await page.evaluate(() => window.__party), reduced ? 0 : 3); await page.clock.runFor(20000);
  await page.evaluate(() => window.RestoTutorial.open()); await page.locator('[data-job=accueil]').click(); await page.locator('[data-item=service]').click(); await contrast(page, 'exercice'); await fits(page, 'exercice');
  const [[key, saved]] = await plus(page); assert.deepEqual(Object.keys(saved.seen).sort(), ['escort', 'pin', 'seat']); assert.ok(!/Martin|204/.test(JSON.stringify(saved)));
  await page.reload(); await page.waitForFunction(() => window.RestoSupabaseReady === true); await help(page); assert.match(await page.locator('[data-job=accueil]').innerText(), /4 sur 12/);
  await page.getByText('Astuces et animations', { exact: true }).click(); await page.getByLabel('Animer les réussites').uncheck(); assert.equal((await plus(page)).find(x => x[0] === key)[1].cheersOff, true);
  // Changement d'identité pendant une vue : tout se ferme, rien ne passe à la personne suivante.
  await page.locator('[data-job=serveur]').click(); await page.evaluate(() => { window.RestoNotificationContext = { userId: 'autre', restaurantId: 'autre', role: 'fb_admin' }; window.dispatchEvent(new Event('restomanager:notification-context')); });
  assert.equal(await page.locator(center).isVisible(), false); assert.equal(await page.locator('#rmLearningHelp, #rmTipLamp').count(), 0);
  assert.deepEqual(v.errors, []); await v.context.close(); pass(`Parcours, exercice, progression relue, identité, célébration ${reduced ? 'sans animation (mouvement réduit)' : 'unique et courte'}`);
}

async function tips(browser, origin, width) {
  const v = await fixture.open(browser, origin, width, 'fb_admin'), { page } = v, lamp = page.locator('#rmTipLamp'); page.setDefaultTimeout(8000); await page.waitForFunction(() => document.querySelector('link[href*="learning.css"]'));
  await page.evaluate(() => window.RestoScreens.show('tables')); await page.waitForTimeout(200); await page.clock.runFor(20000); assert.equal(await lamp.count(), 0, 'Pas dès l’arrivée');
  await help(page); await page.clock.runFor(60000); assert.equal(await lamp.count(), 0, 'Jamais devant une fenêtre'); await by(page, 'Fermer l’aide').click();
  await page.evaluate(() => window.RestoScreens.show('reservations')); await page.locator('#reservationQuery').pressSequentially('204'); await page.clock.runFor(60000); assert.equal(await lamp.count(), 0, 'Jamais pendant une saisie'); await page.locator('#reservationQuery').fill('');
  await page.evaluate(() => window.RestoScreens.show('reservationForm')); await page.clock.runFor(60000); assert.equal(await lamp.count(), 0, 'Jamais sur le formulaire');
  let found = false;
  for (const s of ['tables', 'administration', 'reservations']) { await page.evaluate(x => window.RestoScreens.show(x), s); await page.evaluate(() => document.activeElement?.blur()); await page.clock.runFor(20000); if (await lamp.count()) { found = true; break; } }
  // Quitter le formulaire rend la table retenue (comportement existant) : on compte à partir d'ici.
  const calls = fixture.getCalls().length; assert.ok(found, 'Une astuce finit par être proposée'); assert.equal(await page.evaluate(() => document.activeElement.id === 'rmTipLamp'), false, 'Ne prend pas le focus');
  const box = await lamp.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44); await shot(page, 'lampe-' + width); await lamp.click(); await page.locator('#rmTipCard').waitFor(); await shot(page, 'astuce-' + width);
  await page.keyboard.press('Escape'); assert.equal(await page.locator('#rmTipCard, #rmTipLamp').count(), 0); await page.clock.runFor(120000); assert.equal(await lamp.count(), 0, 'Une seule par visite');
  assert.deepEqual(fixture.getCalls().slice(calls), []); assert.deepEqual(v.errors, []); await v.context.close(); pass('Astuces : discrètes, jamais pendant un travail, une par visite ' + width);
}

async function reception(browser, origin) {
  const v = await fixture.open(browser, origin, 834, 'reception',{search:'?reception=historique'}), { page } = v; page.setDefaultTimeout(8000); await help(page);
  assert.deepEqual(await page.locator('[data-job]').evaluateAll(n => n.map(b => b.dataset.job)), ['reception']); assert.equal(await page.locator('.rmHubDemo').count(), 0);
  await page.locator('[data-job=reception]').click(); assert.doesNotMatch(await page.locator('.rmLearnContent').innerText(), /Coup de feu|Équipe et accès|Rangs/); await v.context.close();
  // Fichiers absents (déploiement partiel, cache ancien) : l'aide RM-016 reste complète.
  const w = await fixture.open(browser, origin, 834, 'fb_admin'); await w.page.route('**/ui/learning/**', r => r.abort()); await w.page.reload(); await w.page.waitForFunction(() => window.RestoSupabaseReady === true); await openHelpControl(w.page);
  assert.ok(await by(w.page, 'M’entraîner').isVisible()); assert.equal(await w.page.locator('.rmHub').count(), 0); assert.deepEqual(w.errors, []); await w.context.close(); pass('Réception : son seul métier ; aide intacte si les nouveaux fichiers manquent');
}

async function receptionSpace(browser, origin) {
  const day = '2032-11-08', calls = [], capabilities = { reservation_edits: 4, booking_recovery: 1, snapshot: 1 };
  const rpcNames = ['service_sync_state_v1', 'reception_reservations_v1', 'reception_notifications_v1', 'reception_availability_v1', 'reception_confirm_booking_v1', 'reception_manage_booking_v1', 'reception_mark_notifications_read_v1', 'guest_mentions_read_v1', 'guest_mentions_write_v1', 'rm384_reception_slot_capacity_v1'];
  const row = { id: 'b-1', type: 'hotel', client: 'Client fictif', hotelRoom: '214', date: day, time: '12:30', guests: 2, status: 'reserved', editVersion: 'v1', details: '[RESTOMANAGER:HOTEL]' };
  const v = await fixture.open(browser, origin, 390, 'reception', { search:'?reception=historique', virtualDevOrigin: true, restaurantId: 'A', rpcNames, snapshot: () => { throw new Error('Instantané Restaurant demandé'); }, rpc(name, args) {
    calls.push(name); return { service_sync_state_v1: { data: { revision: '1', server_time: day + 'T09:00:00Z', capabilities } }, reception_reservations_v1: { data: [row] }, reception_notifications_v1: { data: [{ id: 'n1', kind: 'arrived', reservationId: 'b-1', createdAt: day + 'T09:30:00Z', reservation: row }] },
      reception_availability_v1: { data: (args?.p_starts ?? []).map(start => ({ start, state: 'available' })) } }[name] ?? { error: { code: 'PGRST202' } }; } });
  const { page } = v; page.setDefaultTimeout(8000); await page.evaluate(() => window.RestoScreens.show('tables')); await page.locator('#rmConnectedReception nav').waitFor(); await help(page);
  const ids = await page.evaluate(() => window.RestoLearning.available('reception', { 'reception-space': true }).map(g => g.id)); assert.deepEqual((await page.evaluate(() => window.RestoTutorial.checkTargets())).filter(t => !t.exists), []);
  for (const id of ids) {
    await page.evaluate(x => window.RestoTutorial.startCourse(x, { restart: true }), id); let n = 0;
    while (await page.locator('#rmLearningCoach').isVisible()) { assert.ok(++n < 8, id); assert.doesNotMatch(await page.locator('#rmGuideTitle').textContent(), /saisie est conservée/, id); await page.locator('.rmLearnTarget').waitFor(); if (id === 'space-booking' && n === 2) await shot(page, 'guide-reception-390'); const t = await page.locator('#rmGuideCount').textContent(); await page.locator('#rmGuideNext').click(); await page.waitForFunction(x => document.getElementById('rmGuideCount')?.textContent !== x, t); }
  }
  assert.equal(await page.evaluate(() => window.RestoTutorial.startCourse('new-booking')), true, 'Les anciens liens mènent au bon guide'); await page.keyboard.press('Escape');
  assert.ok(!calls.some(n => /confirm|manage|mark|write/.test(n)), 'Aucune écriture, aucune notification marquée lue : ' + calls); assert.deepEqual(v.errors, []); await v.context.close(); pass(`Espace Réception raccordé : ${ids.length} guides aboutissent, lecture seule`);
}

(async () => {
  let browser; fs.mkdirSync(out, { recursive: true }); await new Promise(r => fixture.server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + fixture.server.address().port;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] }); const only = process.env.LF_ONLY;
    if (!only || only === 'demo') for (const [w, t] of [[360, 'light'], [390, 'dark'], [834, 'light'], [1024, 'dark'], [1440, 'light'], [1440, 'dark']]) await demo(browser, origin, w, t);
    if (!only || only === 'path') { await path_(browser, origin, false); await path_(browser, origin, true); }
    if (!only || only === 'tips') { await tips(browser, origin, 390); await tips(browser, origin, 1440); }
    if (!only || only === 'reception') { await reception(browser, origin); await receptionSpace(browser, origin); }
  } finally { await browser?.close(); fixture.server.closeAllConnections(); await new Promise(r => fixture.server.close(r)); }
})().catch(error => { console.error(error); process.exitCode = 1; });

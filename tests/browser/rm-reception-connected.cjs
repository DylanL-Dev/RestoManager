'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { open, server } = require('./rm013a-management.cjs');

const day = '2032-11-08';
const instantiate = (room, version) => ({
  id: 'booking-' + room, type: 'hotel', client: 'Client fictif ' + room, hotelRoom: room,
  date: day, time: '12:30', guests: 2, status: 'reserved', editVersion: version,
  details: 'Consigne fictive\nALLERGIES À VÉRIFIER : Noix\n[RESTOMANAGER:HOTEL]',
});
const capabilities = { reservation_edits: 4, booking_recovery: 1, snapshot: 1 };
const rpcNames = [
  'service_sync_state_v1', 'reception_reservations_v1', 'reception_notifications_v1',
  'reception_availability_v1', 'reception_confirm_booking_v1', 'reception_manage_booking_v1',
  'reception_mark_notifications_read_v1', 'guest_mentions_read_v1', 'guest_mentions_write_v1', 'rm384_reception_slot_capacity_v1',
];

// RM_CAPTURE_DIR=… : captures JPEG du montage réel (comparaison avec docs/design/rm-reception-ux/captures).
const captureDir = process.env.RM_CAPTURE_DIR;
const supports = { 390: 'telephone', 834: 'tablette', 1440: 'pc' };

async function exercise(browser, origin, width, height, touch, theme, venue) {
  const shot = async name => {
    if (!captureDir || !supports[width]) return;
    // Capture de l'espace seul : en-têtes fixes du shell et bulles d'astuce masqués le temps de la prise.
    await page.evaluate(() => {
      document.activeElement?.blur?.();
      const root = document.getElementById('rmConnectedReception');
      for (const node of document.body.querySelectorAll('*')) {
        if (root.contains(node) || node.contains(root)) continue;
        if (['fixed', 'sticky'].includes(getComputedStyle(node).position)) { node.dataset.captureHidden = node.style.visibility; node.style.visibility = 'hidden'; }
      }
    });
    await page.locator('#rmConnectedReception').screenshot({ path: require('node:path').join(captureDir, `${supports[width]}-${theme === 'light' ? 'clair' : 'sombre'}-${name}.jpg`), type: 'jpeg', quality: 72, animations: 'disabled' });
    await page.evaluate(() => { for (const node of document.querySelectorAll('[data-capture-hidden]')) { node.style.visibility = node.dataset.captureHidden; delete node.dataset.captureHidden; } });
  };
  const room = venue === 'A' ? '214' : '815';
  const rows = [instantiate(room, 'version-1')];
  const events = [{ id: 'arrival', kind: 'arrived', reservationId: rows[0].id,
    createdAt: day + 'T09:30:00Z', reservation: { ...rows[0] } }, {id:'old-read',kind:'created',reservationId:rows[0].id,createdAt:'2032-11-06T09:30:00Z',readAt:'2032-11-06T09:40:00Z',reservation:{...rows[0]}}];
  let lostResponse = true;
  let key;
  let denied = false;
  let notificationsSent = 0;
  const calls = [];
  const mentionRows = new Map();

  const { page, context, errors } = await open(browser, origin, width, 'reception', { search:'?reception=historique',
    height, colorScheme: theme, isMobile: touch && width < 900, hasTouch: touch,
    restaurantId: venue, rpcNames, virtualDevOrigin: true,
    snapshot: () => { throw new Error('Restaurant snapshot requested from Reception'); },
    rpc(name, args) {
      calls.push({ name, args });
      if (denied) return { error: { code: '42501' } };
      const manage = () => {
        const row = rows.find(row => row.id === args.p_id);
        assert.ok(row);
        assert.equal(args.p_version, row.editVersion);
        if (args.p_action === 'edit') {
          assert.equal(args.p_start, null, 'Horaire actuel conservé sans champ horaire brut');
          assert.equal(args.p_details, 'Consigne corrigée\nALLERGIES À VÉRIFIER : Noix\n[RESTOMANAGER:HOTEL]');
          Object.assign(row, { client: args.p_name, hotelRoom: args.p_room, editVersion: 'version-2', details: args.p_details });
        } else if (args.p_action === 'cancel') Object.assign(row, { status: 'cancelled', editVersion: 'version-3' });
        else if (args.p_action === 'notify') notificationsSent++;
        return true;
      };
      const confirm = () => {
        assert.equal(args.p_duration_minutes, 60);
        if (key) {
          assert.equal(args.p_key, key);
          return rows[1];
        }
        key = args.p_key;
        assert.equal(args.p_notes, 'ALLERGIES À VÉRIFIER : Sésame fictif');
        const row = { ...instantiate(args.p_room, 'new-version'), client: args.p_name, time: '19:30', details: args.p_notes + '\n[RESTOMANAGER:HOTEL]' };
        rows.push(row);
        events.push({ id: 'created', kind: 'created', reservationId: row.id,
          createdAt: day + 'T09:45:00Z', reservation: row });
        return row;
      };
      if (name.startsWith('guest_mentions') && venue === 'B') return { error: { code: 'PGRST202' } };
      switch (name) {
        case 'rm384_reception_slot_capacity_v1': return venue==='B'?{error:{code:'PGRST202'}}:{data:args.p_starts.map(start=>({start,status:'known',openSeats:40,freeSeats:18,observedAt:day+'T10:00:00Z'}))};
        case 'guest_mentions_read_v1': return { data: args.p_ids.map(id => ({ id, revision: mentionRows.get(id)?.revision ?? 0, mentions: mentionRows.get(id)?.mentions ?? null })) };
        case 'guest_mentions_write_v1': {
          const revision = mentionRows.get(args.p_id)?.revision ?? 0;
          if (revision !== args.p_revision) return { error: { code: 'RM001' } };
          // Pierre tombale : la révision reste monotone après effacement (contrat #360 suite).
          mentionRows.set(args.p_id, { revision: revision + 1, mentions: args.p_mentions });
          return { data: { id: args.p_id, revision: revision + 1, mentions: args.p_mentions } };
        }
        case 'service_sync_state_v1': return { data: { revision: '1', server_time: day + 'T09:00:00Z', capabilities } };
        case 'reception_reservations_v1': return { data: rows };
        case 'reception_notifications_v1': return { data: events };
        case 'reception_availability_v1': return { data: args.p_starts.map(start => ({ start,
          state: start.endsWith('18:30:00.000Z') ? 'available' : 'fully_booked',
        })) };
        case 'reception_confirm_booking_v1': {
          const reservation = confirm();
          if (lostResponse) { lostResponse = false; return { error: { code: '08006' } }; }
          return { data: { ok: true, reservation } };
        }
        case 'reception_manage_booking_v1': return { data: manage() };
        case 'reception_mark_notifications_read_v1':
          for (const event of events) if (args.p_ids.includes(event.id)) event.readAt = day + 'T10:00:00Z';
          return { data: args.p_ids.length };
      }
    },
  });
  page.setDefaultTimeout(12000);

  try {
    await page.evaluate(() => { document.documentElement.dataset.theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; });
    await page.evaluate(() => window.RestoScreens.show('tables'));
    const root = page.locator('#rmConnectedReception');
    await root.getByRole('heading', { name: 'Réservations de l’hôtel' }).waitFor();
    assert.equal(await page.title(), 'LiveFloor · Réception');
    assert.equal(await page.locator('body > header.top > .brand strong').textContent(), 'LiveFloor');
    assert.equal(await page.locator('[data-reception-legacy]:visible').count(), 0);
    assert.equal(await page.locator('.mobileBottomNav [data-nav="passages"]:visible').count(), 0);
    assert.equal(await page.evaluate(() => window.RestoScreens.request('live-floor')), false);
    assert.equal(await page.evaluate(() => window.RestoScreens.request('reservationForm')), false);
    assert.doesNotMatch(await root.innerText(), /Table|rang|Coup de feu|Live Floor|fusion/i);
    assert.doesNotMatch(await root.innerText(), venue === 'A' ? /815/ : /214/);
    await root.getByText('Client arrivé au restaurant').waitFor({ state: 'attached' });
    assert.equal(await page.locator('.rmLiveFloorLaunch:visible, .rmExpressLaunch:visible').count(), 0, 'Ni Live Floor ni Coup de feu en Réception');

    const tap = locator => touch ? locator.tap() : locator.click();
    const nav = root.getByRole('navigation', { name: 'Espace Réception' });
    await nav.getByRole('button', { name: 'Notifications, 1 non lue' }).waitFor();
    // Disponibilités : état général dès l'ouverture, sans saisie de couverts (11:00 à Paris).
    await tap(nav.getByRole('button', { name: 'Disponibilités' }));
    await root.locator('[data-service="lunch"]').getByText(/^État général : Service complet\./).waitFor();
    await root.locator('[data-service="dinner"]').getByText(/^État général : 1 créneau disponible\./).waitFor();
    if(venue==='A'){await root.locator('[data-service="dinner"] .rmReceptionSeats[data-state="known"]').first().waitFor();assert.equal(await root.locator('[data-service="dinner"] .rmReceptionSeats[data-state="known"]').first().textContent(),'18 / 40 libres');}
    else{await page.waitForFunction(()=>document.querySelector('[data-service="dinner"] .rmReceptionSlotState'));assert.ok(calls.some(({name})=>name==='rm384_reception_slot_capacity_v1'));assert.equal(await root.locator('[data-service="dinner"] .rmReceptionSeats').count(),0);assert.equal(await root.locator('[data-service="dinner"] .rmReceptionMeterFill').count(),0);}
    await shot('06-disponibilites');

    await tap(nav.getByRole('button', { name: 'Nouvelle réservation' }));
    const form = root.locator('[data-pane="book"]');
    assert.equal(await form.locator('input[type=time]').count(), 0, 'Plus de champ horaire brut');
    await form.getByText('Renseignez le numéro de chambre pour vérifier les créneaux.', {exact:false}).first().waitFor();
    assert.ok(await form.locator('[data-state=room_required]').count());
    assert.equal(await form.locator('[data-state=available]').count(),0);
    await form.getByLabel('Chambre').fill('307');
    await form.getByLabel('Nom du client').fill('Arrivée fictive');
    await tap(form.locator('.rmReceptionPill', { hasText: 'Dîner' }));
    await form.getByText('Pour 2 couverts, chambre 307 : 1 créneau compatible.').waitFor();
    await tap(form.locator('[data-time="19:00"]'));
    assert.equal(await page.evaluate(() => window.RestoScreens.hasUnsavedChanges()), true);
    await form.locator('.rmReceptionAlternativeOptions button').first().waitFor();
    await shot('03-alternatives-complet');
    await tap(form.locator('.rmReceptionAlternativeOptions').getByRole('button', { name: /19:30/ }));
    assert.equal(await form.getByLabel('Chambre').inputValue(), '307');
    await form.getByLabel('Allergies et intolérances').fill('Sésame fictif');
    const mentions = form.locator('[data-lfx-mentions]');
    if (venue === 'A') await tap(mentions.getByRole('button', { name: 'VIP' }));
    else assert.equal(await mentions.getByRole('button', { name: 'VIP' }).isDisabled(), true, 'Sans contrat serveur : mentions non enregistrables');
    await page.waitForFunction(() => !document.querySelector('[data-pane="book"] .rmReceptionAction--primary').disabled);
    await tap(root.getByRole('button', { name: 'Confirmer la réservation' }));
    await root.getByText('Confirmation à vérifier.', { exact: false }).waitFor();
    assert.equal(await form.getByLabel('Chambre').isDisabled(), true);
    await context.setOffline(true);
    await root.getByRole('button', { name: 'Réessayer la confirmation' }).waitFor();
    await page.waitForFunction(() => document.querySelector('[data-pane="book"] .rmReceptionAction--primary').disabled);
    await root.getByText(/Hors connexion : consultation seule/).waitFor();
    await context.setOffline(false);
    await tap(root.getByRole('button', { name: 'Réessayer la confirmation' }));
    await root.getByText('Réservation confirmée pour 19:30.').waitFor();
    await tap(nav.getByRole('button', { name: 'Suivi' }));
    await root.getByText('Arrivée fictive', { exact: true }).waitFor();
    assert.equal(rows.length, 2);
    const created = root.locator('[data-reservation="booking-307"]');
    await created.getByText('Allergies : Sésame fictif').waitFor();
    if (venue === 'A') {
      await created.locator('[data-mention="vip"]').waitFor();
      assert.deepEqual([...mentionRows.values()].map(m => m.mentions), [{ v: 1, vip: true, regular: false, occasion: null }]);
    } else assert.equal(mentionRows.size, 0);
    await shot('02-suivi');

    const card = root.locator(`[data-reservation="booking-${room}"]`);
    await tap(card.getByRole('button', { name: /^Modifier/ }));
    const dialog = root.getByRole('dialog');
    await dialog.getByLabel('Nom du client').fill('Nom fictif corrigé');
    assert.equal(await dialog.getByLabel('Allergies').inputValue(), 'Noix');
    await dialog.getByLabel('Consignes').fill('Consigne corrigée');
    await dialog.locator('[data-time="12:30"][data-state="current"]').waitFor();
    assert.equal(await dialog.locator('input[type=time]').count(), 0);
    if (venue === 'A') {
      await tap(dialog.getByRole('button', { name: 'Habitué' }));
      await tap(dialog.getByText('Autre occasion', { exact: true }));
      await dialog.getByLabel('Précision (facultative)').fill('Fiançailles fictives');
    }
    await tap(dialog.getByRole('button', { name: 'Enregistrer' }));
    await card.getByText('Nom fictif corrigé').waitFor();
    if (venue === 'A') {
      await card.getByText('Autre occasion : Fiançailles fictives').waitFor();
      assert.deepEqual(await card.locator('.lfx-badge').evaluateAll(n => n.map(b => b.dataset.mention)), ['allergy', 'regular', 'other']);
      // Suppression : toutes les mentions retirées → pierre tombale (aucune mention, révision conservée).
      await tap(card.getByRole('button', { name: /^Modifier/ }));
      await tap(dialog.getByRole('button', { name: 'Habitué' }));
      await tap(dialog.getByText('Aucune occasion', { exact: true }));
      await tap(dialog.getByRole('button', { name: 'Enregistrer' }));
      await root.getByText('Mentions client enregistrées.').waitFor();
      assert.equal(mentionRows.get(rows[0].id)?.mentions, null);
      assert.ok(mentionRows.get(rows[0].id).revision > 1, 'révision monotone après effacement');
      assert.equal(await card.locator('[data-mention="regular"]').count(), 0);
    }
    await tap(card.getByRole('button', { name: /^Prévenir/ }));
    await tap(dialog.getByRole('button', { name: 'Confirmer' }));
    await root.getByText('Restaurant prévenu.').waitFor();
    assert.equal(notificationsSent, 1);
    await tap(card.getByRole('button', { name: /^Annuler/ }));
    await tap(dialog.getByRole('button', { name: 'Confirmer' }));
    await card.getByText('Annulée', { exact: true }).waitFor();
    await tap(nav.getByRole('button', { name: /^Notifications/ }));
    await page.waitForFunction(() => document.querySelectorAll('.rmReceptionNotification--unread').length === 0);
    const history = root.locator('.rmReceptionNotificationHistory');
    assert.equal(await history.locator('summary').innerText(),'Historique (1)');
    assert.equal(await history.locator('.rmReceptionNotification').first().isVisible(),false);
    await tap(history.locator('summary'));
    await history.getByText('06/11 · 10:30 · Lue').waitFor();
    assert.ok(await history.locator('.rmReceptionNotification').first().isVisible());
    await tap(history.locator('summary'));
    await shot('07-notifications');
    await nav.getByRole('button', { name: 'Notifications' }).waitFor();
    assert.equal(await root.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);

    denied = true;
    await page.evaluate(() => window.RestoRefreshSharedService());
    await root.getByRole('alert').getByText(/Accès refusé/).waitFor();
    assert.equal(await root.locator('[data-reservation]').count(), 0);
    assert.equal(await root.locator('.rmReceptionNotification').count(), 0);
    assert.ok(calls.every(({ args }) => !Object.keys(args ?? {}).some(key => /table|restaurant_id|tenant/.test(key))));
    assert.deepEqual(errors, []);
    console.log(`PASS Réception connectée ${width}×${height} ${theme} établissement ${venue}`);
  } catch (error) {
    console.error(`Échec ${width}×${height} ${theme} établissement ${venue}`, {
      phase: await page.locator('.rmReceptionAvailability, .rmReceptionResult, .rmReceptionGroupState, .rmReceptionGeneral').allTextContents(),
      rpcs: calls.map(({ name }) => name), errors,
    });
    throw error;
  } finally { await context.close(); }
}

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
    for (const [width, height, touch] of [[390,844,true], [844,390,true], [834,1194,true], [1194,834,true], [1440,900,false]]) {
      for (const theme of ['light', 'dark']) await exercise(browser, origin, width, height, touch, theme, theme === 'light' ? 'A' : 'B');
    }
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

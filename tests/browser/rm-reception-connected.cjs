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
  'reception_mark_notifications_read_v1',
];

async function exercise(browser, origin, width, height, touch, theme, venue) {
  const room = venue === 'A' ? '214' : '815';
  const rows = [instantiate(room, 'version-1')];
  const events = [{ id: 'arrival', kind: 'arrived', reservationId: rows[0].id,
    createdAt: day + 'T09:30:00Z', reservation: { ...rows[0] } }];
  let lostResponse = true;
  let key;
  let denied = false;
  let notificationsSent = 0;
  const calls = [];

  const { page, context, errors } = await open(browser, origin, width, 'reception', {
    height, colorScheme: theme, isMobile: touch && width < 900, hasTouch: touch,
    restaurantId: venue, rpcNames,
    snapshot: () => { throw new Error('Restaurant snapshot requested from Reception'); },
    rpc(name, args) {
      calls.push({ name, args });
      if (denied) return { error: { code: '42501' } };
      const manage = () => {
        const row = rows.find(row => row.id === args.p_id);
        assert.ok(row);
        assert.equal(args.p_version, row.editVersion);
        if (args.p_action === 'edit') {
          assert.equal(args.p_start, null);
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
        const row = { ...instantiate(args.p_room, 'new-version'), client: args.p_name, time: '19:30' };
        rows.push(row);
        events.push({ id: 'created', kind: 'created', reservationId: row.id,
          createdAt: day + 'T09:45:00Z', reservation: row });
        return row;
      };
      switch (name) {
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
    assert.equal(await page.locator('[data-reception-legacy]:visible').count(), 0);
    assert.equal(await page.locator('.mobileBottomNav [data-nav="passages"]:visible').count(), 0);
    assert.equal(await page.evaluate(() => window.RestoScreens.request('live-floor')), false);
    assert.equal(await page.evaluate(() => window.RestoScreens.request('reservationForm')), false);
    assert.doesNotMatch(await root.innerText(), /Table|rang|Coup de feu|Live Floor|fusion/i);
    assert.doesNotMatch(await root.innerText(), venue === 'A' ? /815/ : /214/);
    await root.getByText('Client arrivé au restaurant').waitFor();

    const tap = locator => touch ? locator.tap() : locator.click();
    const form = root.locator('.rmReceptionForm');
    await form.getByLabel('Chambre').fill('307');
    await form.getByLabel('Nom du client').fill('Arrivée fictive');
    await form.getByLabel('Heure').fill('19:00');
    await form.getByLabel('Heure').dispatchEvent('change');
    assert.equal(await page.evaluate(() => window.RestoScreens.hasUnsavedChanges()), true);
    await tap(root.getByRole('button', { name: /19:30/ }));
    assert.equal(await form.getByLabel('Chambre').inputValue(), '307');
    await tap(root.getByRole('button', { name: 'Confirmer la réservation' }));
    await root.getByText('Confirmation à vérifier.', { exact: false }).waitFor();
    assert.equal(await form.getByLabel('Chambre').isDisabled(), true);
    await context.setOffline(true);
    await root.getByRole('button', { name: 'Réessayer la confirmation' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.rmReceptionSection .rmReceptionAction--primary').disabled);
    await context.setOffline(false);
    await tap(root.getByRole('button', { name: 'Réessayer la confirmation' }));
    await root.getByText('Réservation confirmée pour 19:30.').waitFor();
    await root.getByText('Arrivée fictive', { exact: true }).waitFor();
    assert.equal(rows.length, 2);

    const card = root.locator(`[data-reservation="booking-${room}"]`);
    await tap(card.getByRole('button', { name: /^Modifier/ }));
    const dialog = root.getByRole('dialog');
    await dialog.getByLabel('Nom du client').fill('Nom fictif corrigé');
    assert.equal(await dialog.getByLabel('Allergies').inputValue(), 'Noix');
    await dialog.getByLabel('Consignes').fill('Consigne corrigée');
    await tap(dialog.getByRole('button', { name: 'Enregistrer' }));
    await card.getByText('Nom fictif corrigé').waitFor();
    await tap(card.getByRole('button', { name: /^Prévenir/ }));
    await tap(dialog.getByRole('button', { name: 'Confirmer' }));
    await root.getByText('Restaurant prévenu.').waitFor();
    assert.equal(notificationsSent, 1);
    await tap(card.getByRole('button', { name: /^Annuler/ }));
    await tap(dialog.getByRole('button', { name: 'Confirmer' }));
    await card.getByText('Annulée', { exact: true }).waitFor();
    await tap(root.getByRole('button', { name: 'Tout marquer comme lu' }));
    await page.waitForFunction(() => document.querySelectorAll('.rmReceptionNotification--unread').length === 0);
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
      phase: await page.locator('.rmReceptionAvailability, .rmReceptionResult').allTextContents(),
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

// LF414 — actions de l'écran Tables complet (compte Responsable).
//
// Aucune règle métier ni commande serveur nouvelle. Chaque geste passe par le contrôleur déjà en service :
//   installer, passage, changer de table → createLiveAdapter() (Coup de feu) → RestoPlacement
//   confirmer un départ, l'annuler       → RestoQuickRelease.releaseShared()
//   marquer absent                       → RestoChangeSharedStatus()
// Ces contrôleurs relisent le service, puis le serveur revérifie droit, version, salle et prise en charge.
// Ce que le serveur ne sait pas faire n'est pas proposé : il n'existe pas de prolongation d'un client installé,
// et la prise en charge exclusive (#405) se fait depuis une session personnelle, pas depuis ce compte partagé.
import { belongsToService, isWaiting, liveSnapshot, passageService } from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';
import { createLiveAdapter } from '../../placement-express-adapter.mjs?v=2027.4-ops051-passage1-rm05c1-rm384r2-lf405-claim1';
import { managerAccess } from './tables-access.mjs?v=rmtv1';

const numbersOf = table => table.numbers ?? [table.number];
export const choiceKey = numbers => [...numbers].map(Number).sort((a, b) => a - b).join(',');
const names = numbers => (numbers.length > 1 ? 'Tables ' : 'Table ') + numbers.join(' + ');
const seenPlan = plan => JSON.stringify([plan.fingerprint, plan.kind, plan.changes, plan.warnings, plan.revision, plan.targetTables]);
const SETTLE = 2500, STEP = 50; // salles et prises en charge sont relues juste après chaque mise à jour du service
const CHANGED = 'Le service a changé. Vérifiez la table, puis recommencez.';
const WALK = {
  none: 'Aucune table ouverte ne convient pour ce service.', unavailable: 'Disponibilités à vérifier. Attendez la synchronisation.',
  uncertain: 'Disponibilités à vérifier : des réservations attendent encore une table.', closed: 'Le service est fermé.', invalid: 'Indiquez le nombre de couverts.',
};

/** Message lisible : les refus du service sont déjà en français, une panne réseau ne l'est pas. */
export function failureMessage(error) {
  if (error?.name === 'TypeError' || /fetch|network/i.test(String(error?.message))) return 'Confirmation non reçue. Vérifiez la table avant de recommencer.';
  return error?.message || 'Action non confirmée. Vérifiez la table avant de recommencer.';
}

export function createDeskActions(source, readPlan) {
  let adapter = null, busy = false;
  const read = () => { const clock = Date.now(), state = liveSnapshot(source, readPlan, clock); return { ...state, clock, passageService: state.loaded ? passageService(source.ReservationEngine, clock) : null }; };
  const live = () => (adapter ??= source.RestoPlacement ? createLiveAdapter({ read, placement: source.RestoPlacement, source: {} }) : null);
  const row = (state, id) => state.reservations.find(r => String(r.id) === String(id)) ?? null;
  const ready = state => managerAccess(source).kind === 'manager' && state.fresh === true && source.RestoSupabaseReady === true && source.navigator.onLine !== false;
  const capable = name => live()?.capabilities()[name] === true;
  const claimed = (state, id) => (state.escortHold === undefined ? null : source.RestoPlacementGateway?.escortClaimsVerdict?.(state, [id], source.performance.now()) ?? (source.RestoPlacementGateway?.escortClaimsVerdict ? null : 'NOT_SYNCED'));

  /** Vrai quand salles et prises en charge attestent le MÊME instantané. Hors ligne : rien à attendre. */
  function settled() {
    const state = read();
    if (!ready(state)) return true;
    return (state.roomPlacement.enabled === false || state.roomPlacement.ready === true) && claimed(state, null) !== 'NOT_SYNCED';
  }
  async function settle() { for (let waited = 0; !settled() && waited < SETTLE; waited += STEP) await new Promise(resolve => source.setTimeout(resolve, STEP)); }

  /** Droit d'afficher le geste. Il est relu au moment d'agir, puis par le serveur. */
  function allowed(id, reservationId = null) {
    const state = read();
    if (!ready(state)) return false;
    if (id === 'passage') return Boolean(state.passageService) && capable('walkIn');
    const r = row(state, reservationId);
    if (!r) return false;
    if (id === 'release') return r.status === 'seated' && r.tables.length > 0 && Boolean(source.RestoQuickRelease?.releaseShared);
    if (id === 'move') return r.status === 'seated' && belongsToService(state, r) && capable('editInstalled');
    if (!isWaiting(r) || claimed(state, r.id)) return false;
    if (id === 'install') return belongsToService(state, r) && capable('seat');
    if (id === 'no-show') return typeof source.RestoChangeSharedStatus === 'function' && source.ReservationEngine.transition(r, 'no_show').valid;
    return false;
  }

  const roomOf = (state, table) => state.rooms.find(r => r.id === table?.roomId)?.name ?? '';
  function choice(state, table, plan, detail) {
    const numbers = [...numbersOf(table)];
    return Object.freeze({ key: choiceKey(numbers), numbers: Object.freeze(numbers), label: names(numbers), room: roomOf(state, table), seats: table.capacity, detail, moves: Object.freeze((plan?.changes ?? []).map(c => `${c.client} passera de ${names(c.from)} à ${names(c.to)}.`)), plan });
  }
  const options = () => ({ mode: 'seat', allowRoomChange: live().capabilities().operations === true });

  /** Tables où installer ce client : les mêmes propositions que Coup de feu, dans le même ordre. */
  function installChoices(id) {
    const state = read(), r = row(state, id);
    if (!allowed('install', id)) return { choices: [], message: r && isWaiting(r) && !belongsToService(state, r) ? 'Cette réservation n’appartient pas au service en cours.' : CHANGED };
    const { primary, entries, message } = live().suggestions(state, r, null, options());
    const versioned = live().capabilities().version === 2, known = new Set(), choices = [];
    for (const { table, plan } of [...primary, ...entries]) {
      if (!plan.ok || (!versioned && (r.tables.length !== 1 || plan.changes.length > 1))) continue;
      const own = !r.capacityRevisable && choiceKey(numbersOf(table)) === choiceKey(r.tables);
      const c = choice(state, table, plan, own ? 'Proposée' : plan.changes.length ? 'Échange' : '');
      if (known.has(c.key)) continue;
      known.add(c.key); choices.push(c);
    }
    choices.sort((a, b) => (b.detail === 'Proposée') - (a.detail === 'Proposée')); // l'affectation actuelle d'abord, le reste garde son ordre
    return { choices, message: choices.length ? '' : message ?? entries.find(e => !e.plan.ok)?.plan.message ?? 'Aucune table ouverte ne convient.' };
  }

  function walkChoices(guests) {
    const state = read();
    if (!allowed('passage')) return { choices: [], message: state.passageService ? WALK.unavailable : WALK.closed };
    const availability = live().walkAvailability(state, guests);
    const { primary, entries } = ['now', 'later', 'none'].includes(availability.status) ? live().walkOptions(state, guests, null) : { primary: [], entries: [] };
    const known = new Set(), choices = [];
    for (const { table, plan } of [...primary, ...entries]) {
      const key = choiceKey(numbersOf(table));
      if (!plan.ok || plan.changes.length || known.has(key)) continue;
      known.add(key);
      const next = state.reservations.filter(r => isWaiting(r) && !r.capacityRevisable && r.date === state.now.date && r.time > state.now.time && r.tables.some(n => numbersOf(table).includes(n))).map(r => r.time).sort()[0];
      choices.push(choice(state, table, plan, next ? `Réservée à ${next}` : ''));
    }
    return { choices, message: choices.length ? '' : availability.status === 'later' ? `Première table compatible vers ${availability.time}. Horaire indicatif.` : WALK[availability.status] ?? WALK.none };
  }

  function moveChoices(id) {
    const state = read(), r = row(state, id);
    if (!allowed('move', id)) return { choices: [], message: CHANGED };
    const choices = live().moveInstalled(state, r, r.guests).map(table => choice(state, table, null, ''));
    return { choices, message: choices.length ? '' : 'Aucune table libre et ouverte ne convient.' };
  }

  /** Une seule écriture à la fois. Résultat ignoré si le compte a changé entre-temps. */
  async function run(work, wait = settle) {
    if (busy) return { ok: false, message: 'Une action est déjà en cours.' };
    const owner = managerAccess(source).key, same = () => managerAccess(source).key === owner;
    busy = true;
    try { await wait(); if (!same()) return { ok: false, gone: true, message: '' }; const result = await work(); return same() ? result : { ok: false, gone: true, message: '' }; } catch (error) { return same() ? { ok: false, message: failureMessage(error) } : { ok: false, gone: true, message: '' }; } finally { busy = false; }
  }
  const late = result => (result?.verified === false ? ' Synchronisation en attente.' : '');

  const install = (id, shown) => run(async () => {
    const now = installChoices(id).choices.find(c => c.key === shown.key);
    if (!now || seenPlan(now.plan) !== seenPlan(shown.plan)) return { ok: false, changed: true, message: CHANGED };
    const r = row(read(), id), result = await live().seat(now.plan);
    return { ok: true, numbers: result.targetTables, message: `${r.client || 'Client'} installé : ${names(result.targetTables).toLowerCase()}.${late(result)}` };
  });

  const walkIn = (draft, shown, confirmation = null) => run(async () => {
    const now = walkChoices(draft.guests).choices.find(c => c.key === shown.key);
    if (!now || seenPlan(now.plan) !== seenPlan(shown.plan)) return { ok: false, changed: true, message: CHANGED };
    const state = read(), capabilities = live().capabilities();
    const result = await live().walkIn({
      contract: capabilities.version === 2 ? 2 : undefined, revision: state.revision, scope: state.scope, plan: now.plan, guests: draft.guests, table: now.numbers[0], tables: [...now.numbers],
      type: draft.hotel ? 'hotel' : 'external', room: draft.hotel ? draft.room : '', name: capabilities.editInstalled ? draft.name : '', confirmation: confirmation ?? undefined,
    });
    if (result.roomConflict) return { ok: false, conflict: result.token, message: 'Une réservation existe déjà pour cette chambre.' };
    return { ok: true, numbers: now.numbers, message: `Passage installé : ${now.label.toLowerCase()}.${late(result)}` };
  });

  const move = (id, shown, seen, confirmation = null) => run(async () => {
    const state = read(), r = row(state, id);
    if (!allowed('move', id) || r.editVersion !== seen || !moveChoices(id).choices.some(c => c.key === shown.key)) return { ok: false, changed: true, message: CHANGED };
    const hotel = r.type === 'hotel' || Boolean(r.hotelRoom), anonymous = r.walkIn && ['Client de passage', 'Client extérieur', r.hotelRoom, `Chambre ${r.hotelRoom}`].includes(r.client);
    const result = await live().editInstalled({ id: r.id, revision: state.revision, version: r.editVersion, scope: state.scope, name: anonymous ? '' : r.client, type: hotel ? 'hotel' : 'exterieur', room: r.hotelRoom ?? '', guests: r.guests, destination: [...shown.numbers], confirmation });
    if (result.roomConflict) return { ok: false, conflict: result.token, message: 'Une autre réservation utilise aussi cette chambre.' };
    return { ok: true, numbers: shown.numbers, message: `${r.client || 'Client'} déplacé : ${shown.label.toLowerCase()}.${late(result)}` };
  });

  /** Appelé après la confirmation humaine du départ, jamais automatiquement. `seen` : version affichée à cet instant. */
  const release = (id, seen) => run(async () => {
    const r = row(read(), id);
    if (!allowed('release', id) || r.editVersion !== seen) return { ok: false, changed: true, message: CHANGED };
    const undo = await source.RestoQuickRelease.releaseShared({ reservationId: r.id, tables: [...r.tables] });
    return { ok: true, numbers: r.tables, message: `${names(r.tables)} libérée${r.tables.length > 1 ? 's' : ''}.`, undo: undo && (() => run(async () => { await undo(); return { ok: true, message: 'Libération annulée.' }; }, () => {})) };
  }, () => {}); // un départ ne dépend ni des salles ni des prises en charge

  const noShow = (id, seen) => run(async () => {
    const r = row(read(), id);
    if (!allowed('no-show', id) || r.editVersion !== seen) return { ok: false, changed: true, message: CHANGED };
    await source.RestoChangeSharedStatus(r, 'no_show');
    return { ok: true, message: `${r.client || 'Client'} marqué absent.` };
  });

  return Object.freeze({
    allowed, settled, installChoices, walkChoices, moveChoices, install, walkIn, move, release, noShow,
    version: id => row(read(), id)?.editVersion ?? null,
    names: () => capable('editInstalled'), close() { adapter?.close(); adapter = null; },
  });
}

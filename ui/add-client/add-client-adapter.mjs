// RM-ADD-CLIENT-UX — adaptateur Restaurant de l'écran « Ajouter un client ».
//
// Il relie l'écran aux règles DÉJÀ en service, dans le même ordre que l'écran actuel
// (service-v3.js : refreshAvailability et envoi de #bookingForm). Aucune règle de capacité ici :
//   services et heures  → ui/reception/service-slots.mjs, donc ReservationEngine
//   disponibilité       → RestoAvailability.evaluate + ReservationEngine.validate + maintiens d'autrui
//   salles ouvertes     → portée #384/#406 (createRoomPlacementScope), inconnue = à revérifier
//   affluence           → RestoRush.evaluate, seulement si son verdict est valide
//   « Limité »          → RestoSlotCapacity.evaluate sur les tables des salles ouvertes
//   maintien, création  → pont vers booking-draft.js (booking-form-bridge.mjs)
// Le serveur reste l'autorité finale lors du maintien et de la confirmation.
import { serviceSlots, servicesForDate } from '../reception/service-slots.mjs';

const UNREADY = { OFFLINE: 'Connexion interrompue. Disponibilités à revérifier.', FORBIDDEN: 'Ajout réservé au compte Restaurant.', NOT_SYNCED: 'Synchronisation des disponibilités en cours.' };
const fail = code => Object.assign(new Error(UNREADY[code] ?? code), { code });
const aborted = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });
export const MENTIONS_REASON = 'VIP, habitué et occasion ne peuvent pas être enregistrés à la création pour le moment.';

/**
 * @param {object} ports
 *  engine, availability, rush, slotCapacity : moteurs existants, inchangés ;
 *  owner()    → identité (établissement + utilisateur) ; figée à la création de l'adaptateur ;
 *  access()   → 'ready' | 'OFFLINE' | 'NOT_SYNCED' | 'FORBIDDEN' ;
 *  revision() → identité de l'instantané lu (portée + révision) ;
 *  tables(), reservations(), fusionGroups(), paris() → { date, time } ;
 *  rooms({ date, service }, { signal }) → portée createRoomPlacementScope ;
 *  bridge     → createBookingFormBridge() ;
 *  mentions?  → { available, write(id, mentions) } ;
 *  refresh?(), diagnostic?(contexte, erreur), message?(erreur).
 */
export function createRestaurantAdapter(ports) {
  const { engine, availability, rush, slotCapacity, revision, tables, reservations, fusionGroups = () => [], paris, rooms, bridge, mentions = null } = ports;
  for (const [name, fn] of Object.entries({ 'engine.validate': engine?.validate, 'availability.evaluate': availability?.evaluate, 'rush.evaluate': rush?.evaluate, owner: ports.owner, access: ports.access, revision, tables, reservations, paris, rooms, 'bridge.create': bridge?.create })) {
    if (typeof fn !== 'function') throw new TypeError(name + ' is required');
  }
  // L'écran appartient au compte qui l'a ouvert. Un autre compte, même prêt, n'hérite de rien :
  // ni envoi en attente, ni maintien, ni actualisation.
  const opener = ports.owner(), owned = () => ports.owner() === opener;
  const access = () => (owned() ? ports.access() : 'FORBIDDEN');
  const duration = () => engine.getDefaultDuration();
  const assertReady = () => { const state = access(); if (state !== 'ready') throw fail(state); };
  const past = (date, time) => { const now = paris(); return date < now.date || (date === now.date && time < now.time); };

  const candidate = (q, time, numbers) => ({
    id: 'availability-preview', type: q.kind === 'exterior' ? 'exterieur' : 'hotel',
    client: q.name || (q.kind === 'exterior' ? 'Client extérieur' : 'Chambre ' + (q.room || 'à préciser')),
    hotelRoom: q.kind === 'exterior' ? '' : q.room || '', date: q.date, time, guests: q.guests, duration: duration(), tables: numbers, status: 'reserved',
  });

  /** Verdict d'une heure avec les données courantes. Fonction synchrone : un seul instantané est lu. */
  function assess(q, time, scope) {
    if (past(q.date, time) || !engine.isServiceOpen(q.date, time)) return { state: 'closed', choices: [] };
    // Portée des salles demandée mais non attestée : rien n'est annoncé libre.
    if (scope?.ready !== true) return { state: 'unknown', choices: [] };
    const plan = scope.enabled === true ? scope.newTables : tables();
    const all = reservations(), length = duration();
    const choices = engine.rankedTableChoices(plan, fusionGroups(), q.guests).filter(c => scope.permitsNew(c.numbers));
    const interval = bridge.interval(q.date, time, length);
    if (!interval) return { state: 'unknown', choices: [] };
    const verdict = availability.evaluate({
      connected: true, online: true, ready: true, inHours: true, validInput: true, choices,
      assess: choice => {
        const result = engine.validate(candidate(q, time, choice.numbers), all);
        return { valid: result.valid, roomConflict: Boolean(result.roomConflict), held: bridge.occupied(choice.numbers, interval).length > 0 };
      },
    });
    if (verdict.state !== 'available') return { state: verdict.state, choices: [] };
    const best = verdict.available[0];
    const load = rush.evaluate(candidate(q, time, best.numbers), all);
    // Seuil ou capacité ouverte pas encore reçus : l'écran actuel refuse aussi l'enregistrement.
    if (load?.invalid || typeof load?.blocked !== 'boolean') return { state: 'stale', choices: verdict.available, best, pending: true };
    const held = bridge.occupied(plan.map(t => t.number), interval).map(h => h.number);
    const seats = slotCapacity?.evaluate?.({ date: q.date, time, guests: q.guests, duration: length, tables: plan, reservations: all, groups: fusionGroups(), heldNumbers: held });
    return { state: 'available', choices: verdict.available, best, load, rush: load.blocked, limited: ['last', 'limited'].includes(seats?.state) };
  }

  /** Portée des salles, relue si l'instantané change pendant l'attente. */
  async function withScope(q, signal, use) {
    for (let attempt = 0; attempt < 2; attempt++) {
      assertReady();
      const before = revision();
      const scope = await rooms({ date: q.date, service: q.service }, { signal });
      if (signal?.aborted) throw aborted();
      assertReady();
      if (revision() === before) return use(scope);
    }
    throw fail('NOT_SYNCED');
  }

  async function evaluateSlots(q, { signal } = {}) {
    return withScope(q, signal, scope => q.times.map(time => {
      const v = assess(q, time, scope);
      return { time, state: v.state, ...(v.rush ? { rush: true } : {}), ...(v.limited ? { limited: true } : {}) };
    }));
  }

  const label = numbers => {
    const plan = tables(), seats = numbers.reduce((n, number) => n + (plan.find(t => t.number === number)?.capacity ?? 0), 0);
    return (numbers.length > 1 ? 'Tables ' : 'Table ') + numbers.join(' + ') + (seats ? ` · ${seats} places` : '');
  };
  const proposal = numbers => (numbers?.length ? { label: label(numbers), numbers } : null);

  let inflight = null;
  const refused = (message, extra = {}) => ({ ok: false, message, ...extra });
  const explain = (error, fallback) => ports.message?.(error, fallback) ?? (error?.business ? error.message : fallback);

  async function save(request) {
    assertReady();
    if (bridge.recoveryState()) return refused(blockedReason());
    const check = () => withScope(request, null, scope => assess({ ...request }, request.time, scope));
    let verdict = await check();
    if (verdict.pending) return refused('Seuil d’arrivées en cours de vérification. Aucune réservation n’est enregistrée : réessayez dans un instant.', { pending: true }); // avant toute création
    if (verdict.state !== 'available') return refused(availabilityMessage(verdict.state));
    let override = null;
    if (verdict.rush) {
      // Confirmation d'affluence existante, avec ses horaires alternatifs.
      const answer = await rush.confirm(candidate(request, request.time, verdict.best.numbers), reservations());
      if (answer && typeof answer === 'object' && answer.suggestedTime) return refused('', { suggestedTime: answer.suggestedTime });
      if (answer !== true) return refused('Réservation non enregistrée. Choisissez un autre horaire ou confirmez l’affluence.');
      const before = verdict.load;
      verdict = await check();
      if (verdict.state !== 'available' || verdict.load.current !== before.current || verdict.load.limit !== before.limit) return refused('La situation a changé. Vérifiez le créneau, puis confirmez à nouveau.');
      override = { confirmedAt: new Date().toISOString(), range: verdict.load.range };
    }
    const chosen = bridge.selected(request), allowed = verdict.choices.map(c => c.numbers.join(','));
    const numbers = chosen && allowed.includes(chosen.join(',')) ? chosen : verdict.best.numbers;
    const booking = {
      ...candidate(request, request.time, numbers), id: 'v3-' + crypto.randomUUID(),
      client: request.name || (request.kind === 'hotel' ? 'Chambre ' + request.room : ''),
      notes: request.notes, allergies: request.allergies ?? '', ...(override ? { rushOverride: override } : {}),
    };
    assertReady();
    const created = await bridge.create(booking);
    const result = { ok: true, booking };
    if (!owned()) return result;
    if (request.mentions) {
      // Les mentions n'accompagnent jamais la création : sans identifiant attesté, on le dit.
      try {
        if (mentions?.available !== true || typeof created?.id !== 'string') throw new Error('MENTIONS_NOT_PERSISTED');
        await mentions.write(created.id, request.mentions);
      } catch (error) { ports.diagnostic?.('add-client-mentions', error); result.notice = 'Réservation enregistrée, mais sans les mentions VIP, habitué ou occasion confirmées. Vérifiez la fiche de la réservation.'; }
    }
    try { await ports.refresh?.(); }
    catch (error) { ports.diagnostic?.('booking-refresh', error); result.notice ??= 'Réservation enregistrée. L’actualisation de la liste est en attente.'; }
    return result;
  }
  const availabilityMessage = state => ({
    fully_booked: 'Toutes les tables compatibles sont réservées sur ce créneau.', room_conflict: 'Cette chambre possède déjà une réservation sur ce créneau.',
    temporary_hold: 'Les tables compatibles sont maintenues par un autre collaborateur.', incompatible_capacity: 'Aucune table ouverte ne convient à ce nombre de couverts.',
    closed: 'Ce créneau n’est pas ouvert à la réservation.',
  }[state] ?? 'Disponibilité à revérifier. Réessayez dans un instant.');
  const blockedReason = () => {
    const recovery = bridge.recoveryState();
    if (recovery === 'committed') return 'La réservation précédente a déjà été enregistrée. Consultez la liste avant une nouvelle saisie.';
    if (recovery) return 'Une confirmation précédente reste à vérifier. Votre saisie est conservée ; patientez.';
    const state = access();
    return state === 'ready' ? '' : UNREADY[state] ?? UNREADY.NOT_SYNCED;
  };

  return {
    services: date => servicesForDate(date, engine).map(({ key, label: text, enabled }) => ({ key, label: text, enabled })),
    slotTimes: (date, service) => { const now = paris(); return date < now.date ? [] : serviceSlots({ date, service, engine, availability, today: now.date, now: now.time }); },
    evaluateSlots,
    async holdTable(q, { signal } = {}) { assertReady(); return proposal(await bridge.hold(q, { signal })); },
    // Capacité révisable (RM-RELEASE-05) : la table n'est qu'indicative, on ne la dit pas maintenue.
    isHeld: q => access() === 'ready' && bridge.provisional?.() !== true && Boolean(bridge.held(q)),
    // Pour l'affichage seulement : une synchronisation courte n'est ni un refus ni la fin d'un maintien.
    syncing: () => !bridge.recoveryState() && access() === 'NOT_SYNCED',
    heldLocally: q => bridge.provisional?.() !== true && Boolean(bridge.held(q)),
    // Résultat inconnu : aucune libération, la reprise existante décide.
    releaseTable: () => (owned() && !bridge.recoveryState() ? bridge.release() : Promise.resolve()),
    ...(bridge.choose ? { async chooseTable({ signal } = {}) { assertReady(); return proposal(await bridge.choose({ signal })); } } : {}),
    blocked: blockedReason,
    get mentions() { return mentions?.available === true ? { available: true, reason: '' } : { available: false, reason: mentions?.reason || MENTIONS_REASON }; },
    /** Un seul envoi à la fois : un second appel reçoit la réponse du premier. */
    submit(request) {
      inflight ??= save(request)
        .catch(error => { ports.diagnostic?.('booking-save', error); return refused(explain(error, UNREADY[error?.code] ?? 'Enregistrement non confirmé. Votre saisie est conservée ; vérifiez la connexion et la liste des réservations.')); })
        .finally(() => { inflight = null; });
      return inflight;
    },
  };
}

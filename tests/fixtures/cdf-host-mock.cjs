'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// MOCK D'HÔTE — B1 (tests uniquement, données fictives, aucun appel réseau).
// Reproduit la FORME des globaux réels lus par cdf-host-adapter.mjs :
//  • RestoNotificationContext : objet remplacé à chaque connexion (v3-connected-auth.js L9-15)
//  • RestoSharedReservations : lignes canoniques (id, status, editVersion, tableIds, tables…)
//  • RestoCommitSharedQuickRelease / RestoChangeSharedStatus : signatures de
//    v3-supabase-booking.js L261 et L296 (ici simulées, ENREGISTRENT les appels)
//  • RestoPlacement.capabilities(), RestoPlacementGateway.escortClaimsVerdict
// Ce n'est PAS l'hôte : aucune règle serveur n'est simulée au-delà de la valeur renvoyée.
// ─────────────────────────────────────────────────────────────────────────────

const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';
const T14 = 'aaaaaaaa-0000-4000-8000-000000000014';
const T8 = 'aaaaaaaa-0000-4000-8000-000000000008';

function seatedRow(over = {}) {
  return {id: 'res-a', client: 'Fictif A', guests: 2, date: '2027-01-01', time: '19:30', status: 'seated',
    seatedAt: '2027-01-01T18:40:00.000Z', duration: 90, tables: [14], tableIds: [T14], editVersion: V1, ...over};
}

function createHostMock({role = 'fb_admin', quick = true, online = true} = {}) {
  const listeners = new Map();
  const calls = [];
  const win = {
    navigator: {onLine: online},
    RestoNotificationContext: {role, restaurantId: 'tenant-a', userId: 'user-a'},
    RestoExpressSnapshotRestaurantId: 'tenant-a',
    RestoSharedDataLoaded: true,
    RestoSyncState: 'ok',
    RestoSupabaseReady: true,
    RestoServiceRevision: 'rev-1',
    RestoSharedReservations: [seatedRow(), seatedRow({id: 'res-b', client: 'Fictif B', tables: [8], tableIds: [T8], editVersion: 'v-b-1'})],
    RestoServiceCapabilities: quick ? {quick_release: 1} : {},
    RestoSharedHours: {duration: 90},
    ReservationEngine: {
      getShiftsForDate: () => ({dinner: {key: 'dinner', label: 'Dîner', enabled: true, start: '00:00', end: '23:59'}}),
      transition: () => ({valid: true})
    },
    RestoPlacement: {capabilities: () => ({seat: true, walkIn: true})},
    addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
    dispatch(name) { for (const fn of [...(listeners.get(name) ?? [])]) fn({type: name}); },
    listenerCount() { let n = 0; for (const s of listeners.values()) n += s.size; return n; }
  };
  win.quickResult = () => V2;
  win.RestoCommitSharedQuickRelease = async args => { calls.push(['quick', args]); return win.quickResult(args); };
  win.RestoChangeSharedStatus = async (row, status) => { calls.push(['status', row.id, status]); };
  /** Reconnexion : NOUVEL objet de contexte, comme setNotificationContext(). */
  win.login = (restaurantId = 'tenant-a', userId = 'user-a', r = 'fb_admin') => {
    win.RestoNotificationContext = {role: r, restaurantId, userId};
    win.RestoExpressSnapshotRestaurantId = restaurantId;
    win.dispatch('restomanager:notification-context');
  };
  win.setRow = (id, patch) => { win.RestoSharedReservations = win.RestoSharedReservations.map(r => r.id === id ? {...r, ...patch} : r); };
  const readPlan = () => ({rooms: [{id: 'room-1', name: 'Salle'}], tables: [
    {number: 14, capacity: 2, roomId: 'room-1'}, {number: 8, capacity: 4, roomId: 'room-1'}]});
  return {win, calls, readPlan, V1, V2, T14, T8, seatedRow};
}

module.exports = {createHostMock};

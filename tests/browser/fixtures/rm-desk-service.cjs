'use strict';
// LF414 — service Restaurant fictif en mémoire, partagé par plusieurs pages : mêmes refus que le contrat serveur
// (révision, version, salle ouverte, table occupée, prise en charge). Aucun réseau, aucune donnée réelle.
const ops05 = require('../../fixtures/rm-ops-05.cjs');
const no = (code, message, details) => ({ data: null, error: { code, message, details } });
const num = uuid => Number(uuid.slice(-12)) - 100;
const pad = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

function deskService({ clock = ops05.clock } = {}) {
  const V = { state: ops05.service(), states: {}, versions: new Map(), claims: new Set(), calls: [], pages: new Set(), seq: 0, next: 7000, lose: null, gate: null, ranks: null, roomsDown: false, capabilities: { express_operations: 1, quick_release: 1, escort_hold: 1 } };
  const roomId = id => pad(V.state.rooms.findIndex(r => r.id === id) + 1), row = id => V.state.reservations.find(r => r.id === id);
  const version = r => V.versions.get(r.id) ?? pad(8000 + Number(r.id.slice(-4)));
  const commit = r => { V.state.revision++; if (r) V.versions.set(r.id, pad(++V.next)); };
  const open = n => { const t = V.state.tables.find(x => x.number === n); return t && t.active !== false && (V.states[t.roomId] ?? 'open') === 'open' && V.state.rooms.find(r => r.id === t.roomId).active !== false; };
  const busy = (n, except) => V.state.reservations.some(r => r.id !== except && r.status === 'seated' && r.tables.includes(n));
  const now = () => new Date(clock).toISOString();
  V.row = client => V.state.reservations.find(r => r.client === client);
  V.snapshot = () => {
    const s = ops05.connectedSnapshot(V.state, 'fixture-ops-a', ++V.seq);
    Object.assign(s.capabilities, V.capabilities);
    for (const r of s.reservations) { r.edit_version = version(row(r.id)); if (row(r.id).notes) r.notes = row(r.id).notes; }
    return s;
  };
  V.push = () => Promise.all([...V.pages].map(p => p.evaluate(() => window.dispatchEvent(new Event('fixture:push'))).catch(() => {})));
  const WRITES = {
    express_placement_v3(a) {
      if (a.p_revision !== String(V.state.revision)) return no('40001', 'Service modifié', 'STALE_VERSION');
      const tables = a.p_tables.map(num);
      if ([a.p_target, ...a.p_changes.map(c => c.id)].some(id => V.claims.has(id))) return no('PT409', 'Client accompagné', 'CLAIMED_ELSEWHERE');
      if (!tables.every(open)) return no('22023', 'Salle non ouverte', 'INVALID_INPUT');
      for (const c of a.p_changes) if (version(row(c.id)) !== c.expected_version) return no('40001', 'Service modifié', 'STALE_VERSION');
      if (tables.some(n => busy(n, a.p_target))) return no('23P01', 'Table encore occupée');
      for (const c of a.p_changes) { const r = row(c.id); r.tables = [num(c.to_table)]; commit(r); }
      const r = row(a.p_target); Object.assign(r, { status: 'seated', seatedAt: now(), tables }); commit(r);
      return { data: { seated_at: r.seatedAt }, error: null };
    },
    express_named_walkin_v1(a) {
      if (a.p_revision !== String(V.state.revision)) return no('40001', 'Service modifié', 'STALE_VERSION');
      const tables = a.p_tables.map(num);
      if (!tables.every(open) || tables.some(n => busy(n))) return no('23P01', 'Table occupée', 'TABLE_CONFLICT');
      if (a.p_room && !a.p_confirmation) { const same = V.state.reservations.find(r => r.hotelRoom === a.p_room); if (same) return { data: { status: 'room_conflict', token: pad(9001), reservation_id: same.id, revision: a.p_revision }, error: null }; }
      const id = pad(++V.next), t = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(clock);
      V.state.reservations.push({ id, client: a.p_name || 'Client de passage', date: ops05.date, time: t, tables, guests: a.p_guests, status: 'seated', seatedAt: now(), walkIn: true, hotelRoom: a.p_room ?? '', duration: 90 }); commit(row(id));
      return { data: { status: 'seated', reservation_id: id }, error: null };
    },
    express_edit_installed_v1(a) {
      const r = row(a.p_id);
      if (a.p_revision !== String(V.state.revision) || version(r) !== a.p_version) return no('40001', 'Service modifié', 'STALE_VERSION');
      const tables = a.p_destination?.map(num) ?? r.tables;
      if (tables.some(n => busy(n, r.id)) || !tables.every(open)) return no('23P01', 'Table occupée', 'TABLE_CONFLICT');
      Object.assign(r, { tables, client: a.p_name || 'Client de passage', guests: a.p_guests }); commit(r);
      return { data: { status: 'updated', reservation_id: r.id }, error: null };
    },
    quick_release_v1(a) {
      const r = row(a.p_reservation_id), from = a.p_undo ? 'released' : 'seated';
      if (r.status !== from || version(r) !== a.p_expected_version) return no('40001', 'Ce client n’est plus installé sur ces tables. Vérifiez le plan.');
      r.status = a.p_undo ? 'seated' : 'released'; commit(r);
      return { data: version(r), error: null };
    },
    change_reservation_status_v3(a) {
      const r = row(a.p_reservation_id);
      if (r.status !== a.p_expected) return no('40001', 'Service modifié', 'STALE_VERSION');
      r.status = a.p_status; commit(r); return { data: r.id, error: null };
    },
  };
  V.writes = () => V.calls.filter(c => Object.hasOwn(WRITES, c.name)).map(c => c.name);
  V.rpc = async (name, args) => {
    V.calls.push({ name, args });
    if (name === 'rm384_room_states_v1') {
      if (V.roomsDown) return no('XX000', 'indisponible');
      const rooms = V.state.rooms.map(r => ({ room_id: roomId(r.id), active: r.active !== false, state: r.active === false ? 'closed' : V.states[r.id] ?? 'open' }));
      const seats = keep => V.state.tables.filter(t => t.active !== false && keep(rooms.find(r => r.room_id === roomId(t.roomId)))).reduce((n, t) => n + t.capacity, 0);
      return { data: { revision: String(V.state.revision), capacity: { physical_seats: seats(r => r.active), open_seats: seats(r => r.state === 'open') }, rooms }, error: null };
    }
    if (name === 'express_claims_v2') return { data: { revision: args.p_revision, observed_at: new Date(clock).toISOString(), valid_until: new Date(clock + 5000).toISOString(), claims: [...V.claims].map(id => ({ reservation_id: id, own: false })) }, error: null };
    if (!Object.hasOwn(WRITES, name)) return no('PGRST202', 'absent');
    if (V.gate) await V.gate;
    if (V.lose === 'before') return no('', 'Failed to fetch');
    const result = WRITES[name](args);
    void V.push(); // temps réel : les autres postes reçoivent le nouvel instantané
    return V.lose === 'after' ? no('', 'Failed to fetch') : result;
  };
  return V;
}
module.exports = { deskService, ops05, pad };

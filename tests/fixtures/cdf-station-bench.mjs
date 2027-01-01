// Banc d'essai local B2 — façade Poste de commande du POSTE SALARIÉ (cdf-station-adapter.mjs), OFF.
// L'hôte station est une DOUBLURE locale au format de l'objet que la station passe déjà à Express
// (openRush) ; droits et accompagnement calculés par les VRAIES fonctions readServerRights et
// employeeEscortDecision. Aucun réseau, aucune écriture : les gestes sont journalisés (__stationCalls).
// Paramètres : ?rank=assigned|reinforcement|none|off|off-nogrant|legacy  &release=0  &accompany=0
//   &walkin=1 (can.walkinExterior)  &flag=0 (drapeau RestoCdfB2 absent)  &stale=1  &theme=dark
//   B2R1 : &install=0  &escort=absent (marqueur serveur absent ⇒ legacy)  &unknown=<id> (accompagnement illisible)
import {rushSnapshot, parisISO} from './cdf-service-fixture.mjs';
import {mountStationPosteCommande} from '../../ui/coupdefeu/cdf-station-adapter.mjs';
import {mountCommandView} from '../../ui/coupdefeu/cdf-view.mjs';
import {readServerRights, employeeEscortDecision} from '../../ui/employee/rm-employee-ui.mjs';

const p = new URLSearchParams(location.search);
const rank = p.get('rank') ?? 'assigned';
const can = {release: p.get('release') !== '0', accompany: p.get('accompany') !== '0', install: p.get('install') !== '0'};
const escortHold = p.get('escort') === 'absent' ? undefined : 1;
const RANKS = {
  assigned: {rank: {id: 'rang-1', name: 'Rang 1', color: '#4f8a6b'}, scopes: ['mine'], defaultScope: 'mine'},
  reinforcement: {rank: {id: 'rang-3', name: 'Rang 3 · renfort', color: '#b5733b'}, scopes: ['mine'], defaultScope: 'mine'},
  none: {rank: null, scopes: [], defaultScope: null},
  off: {rank: null, scopes: ['all'], defaultScope: 'all'},
  'off-nogrant': {rank: null, scopes: [], defaultScope: null}
};
const payload = rank === 'legacy'
  ? {employeeId: 'emp-1', role: 'server', rank: {id: 'rang-1'}, scopes: ['mine'], defaultScope: 'mine', can}
  : {workPolicy: 1, employeeId: 'emp-1', role: 'server', ...RANKS[rank], can};
window.__stationCalls = [];
const log = text => { document.getElementById('bench-log').textContent = text; };

const base = rushSnapshot(p.get('stale') === '1' ? {fresh: false} : {});
// Format station réel : version / table_ids / starts_at ; une reprise (own_claim) fictive.
const reservations = base.reservations.map(r => {
  const {editVersion, tableIds, ...rest} = r;
  const row = {...rest, version: editVersion, table_ids: tableIds, starts_at: parisISO(r.date, r.time)};
  if (r.id === p.get('unknown')) return {...row, claimed: undefined};
  return r.id === 'res-ch318' ? {...row, claimed: true, own_claim: true} : row;
});
let fresh = base.fresh;
// B2R1 : comme la station — sceau opaque créé à l'ouverture PIN, horodatage de l'instantané.
let seal = 'seal-' + Math.random().toString(16).slice(2), at = Date.parse(parisISO(base.now.date, base.now.time));
// B2R2, contrat strict simulé : l'hôte ESTAMPILLE l'instantané à l'application {seal, scopeKey, generation}.
const scopeKeyOf = rights => rights.defaultScope ? JSON.stringify(['emp-1', 'policy1', base.now.date, 'dinner', rights.defaultScope, rights.rankId]) : null;
let generation = 1, applied = null, frozen = null, scopeOverride = null, previousSeal = null;
const apply = () => { generation++; applied = {seal, scopeKey: scopeKeyOf(readServerRights(payload)), generation, at}; frozen = null; };
// Comme la station réelle (openRush, read) : sans périmètre serveur ⇒ instantané vide (emptyRush).
const read = () => {
  if (frozen) return frozen;
  const rights = readServerRights(payload);
  if (!rights.defaultScope) return {scope: null, loaded: false, fresh: false, rooms: [], tables: [], reservations: [], now: base.now};
  return {...base, reservations, fresh, escortHold, employeeRights: rights, updatedAt: applied.at,
    applied: {seal: applied.seal, scopeKey: applied.scopeKey, generation: applied.generation},
    scope: scopeKeyOf(rights),
    scopeLabel: rights.defaultScope === 'all' ? 'Tout le service' : rights.rankName ? `Mon rang · ${rights.rankName}` : 'Mon rang',
    employeeScope: {start: Date.parse(parisISO(base.now.date, base.service.start)), end: Date.parse(parisISO(base.now.date, base.service.end))}};
};
const station = {
  read,
  escortDecision: row => employeeEscortDecision(escortHold, row, readServerRights(payload), fresh),
  session: () => seal,
  context: () => ({seal, scopeKey: scopeKeyOf(readServerRights(payload)), generation}),
  // Raccord B3 : 'none' quand le serveur ne donne aucun périmètre (station : notice « périmètre à définir »).
  scopeState: () => scopeOverride ?? (readServerRights(payload).defaultScope ? 'ok' : 'none'),
  openReservation: id => { window.__stationCalls.push(['fiche', id]); log(`Fiche station ouverte (chemin canonique existant) : ${id}`); return true; },
  walkinExterior: () => p.get('walkin') === '1',
  openPassage: () => { window.__stationCalls.push(['passage']); log('Formulaire de passage de la station ouvert (raccord B3)'); return true; }
};
if (p.get('flag') !== '0') window.RestoCdfB2 = 1;
const root = document.getElementById('cdf-root');
if (p.get('theme')) root.dataset.theme = p.get('theme');
apply();
const mount = () => mountStationPosteCommande(root, {win: window, station, enabled: true, mountView: mountCommandView,
  identity: {name: 'Jules B.', role: 'Salarié', initials: 'JB'},
  nav: [{label: 'Live Floor', href: '#floor', icon: 'map'}, {label: 'Coup de feu', href: '#rush', icon: 'zap', current: true}]});
let mounted = mount();
if (!mounted) root.innerHTML = '<p data-cdf-off style="padding:24px;font:16px system-ui">Poste de commande désactivé (OFF) — le Coup de feu existant reste utilisé.</p>';
window.__station = {
  mounted, payload,
  revoke(key) { payload.can = {...payload.can, [key]: false}; },
  setRank(next) { Object.assign(payload, RANKS[next]); apply(); mounted?.update(); },
  setFresh(v) { fresh = v; mounted?.update(); },
  /** Fermeture de session côté station (sessionSeal = null), sans nouvel instantané. */
  closeSeal() { previousSeal = seal ?? previousSeal; seal = null; mounted?.update(); },
  /** Nouvel instantané serveur appliqué (horodatage strictement plus récent, génération suivante). */
  snapshot() { at += 1000; apply(); mounted?.update(); },
  /** B2R2 : nouveau sceau (nouveau code) SANS nouvel instantané. */
  openSeal() { previousSeal = seal ?? previousSeal; seal = 'seal-' + Math.random().toString(16).slice(2); mounted?.update(); },
  /** B2R2 : le même sceau revient, sans nouvel instantané. */
  restoreSeal() { seal = previousSeal; mounted?.update(); },
  /** B2R2 : instantané régressif (horodatage plus ancien, même génération). */
  regress() { frozen = {...read(), updatedAt: applied.at - 60000}; mounted?.update(); },
  /** B2R2 : le serveur ne donne plus de périmètre, l'ancien instantané reste chargé. */
  scopeNone() { scopeOverride = 'none'; mounted?.update(); },
  /** B2R2 : A→B — autre rang côté serveur, projection ancienne NON réappliquée. */
  staleRank(next) { frozen = read(); Object.assign(payload, RANKS[next]); mounted?.update(); },
  /** B2R2 : démontage puis remontage dans la même fenêtre. */
  remount() { mounted?.destroy(); root.innerHTML = ''; mounted = mount(); this.mounted = mounted; }
};
window.__benchReady = true;

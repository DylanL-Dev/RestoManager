'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const G = require('./guard.cjs');
const uid = n => `6a760000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const origin = 'https://dev.livefloor.fr';
const edge = `${G.BACKEND}${G.EDGE}`;
const claims = `${G.BACKEND}/rest/v1/rpc/express_claims_v2`;
const data = {
  repository: 'DylanL-Dev/RestoManager', environment: 'rm-qa-render-dev', runnerRef: G.PROTECTED_REF,
  runnerSha: 'a'.repeat(40), approvedRunnerSha: 'a'.repeat(40), run: '123', attempt: '2',
  tenant: G.TENANT, backend: G.BACKEND, productTree: G.PRODUCT_TREE, base: G.DEV, candidate: G.CANDIDATE,
  address: '2026-12-26:dinner', ranks: ['qa-rank-a', 'qa-rank-b'], pins: ['0123', '4567', '8901'],
  reservations: {RA: uid(1), RB: uid(2), RC: uid(3)}, tables: {TA: uid(4), TA2: uid(5), TB: uid(6), TC: uid(7)}
};

function fixtures() {
  const scope = G.scopeFor(data);
  const [aName, bName, hName] = scope.profiles.keys();
  const [p1Name, p2Name] = scope.posts.keys();
  const observed = {ok: true, service: {day: '2026-12-26', key: 'dinner', open: true},
    autonomousEnrollment: true, station: `${G.STATION}/employee-station.html`, ranks: data.ranks.map(id => ({id})),
    profiles: [aName, bName, hName].map((name, i) => ({name, id: uid(11+i)})),
    posts: [p1Name, p2Name].map((name, i) => ({name, id: uid(14+i), postOrigin: 'native'}))};
  assert(G.observeManagerList(scope, observed));
  const a = scope.profiles.get(aName), h = scope.profiles.get(hName);
  const p1 = scope.posts.get(p1Name), p2 = scope.posts.get(p2Name);
  p1.code = 'c'.repeat(64);
  p2.code = 'd'.repeat(64);
  const manager = {scope: scope.prefix, role: 'fb_admin', uid: uid(20), authorization: 'in-memory-test', verified: true};
  return {scope, observed, a, h, p1, p2, manager};
}

test('fixe le dépôt, le projet, le tenant, la référence protégée, le candidat et la tentative', () => {
  const scope = G.scopeFor(data);
  assert.equal(scope.prefix, 'QA366-123-2');
  assert.equal(G.scopeFor({...data, attempt: '3'}).prefix, 'QA366-123-3');
  for (const [field, value] of Object.entries({repository: 'other/fork', environment: 'dev', runnerRef: 'refs/heads/main',
    approvedRunnerSha: 'b'.repeat(40), tenant: uid(50), backend: 'https://elsewhere.invalid', productTree: 'f'.repeat(40),
    base: 'c'.repeat(40), candidate: 'd'.repeat(40), attempt: '02', run: '0', address: '2026-02-31:dinner',
    ranks: ['a', 'a'], pins: ['1234', '1234', '5678'], reservations: {...data.reservations, RC: data.reservations.RA}})) {
    assert.throws(() => G.scopeFor({...data, [field]: value}));
  }
});

test('rejette identité étrangère, rôle différent, postes legacy et identifiants non exacts', () => {
  const {scope, observed, manager} = fixtures();
  const staff = {restaurant_id: G.TENANT, role: manager.role, active: true, user_id: manager.uid};
  assert(G.actorAllowed(scope, manager, {id: manager.uid}, [staff]));
  assert(!G.actorAllowed(scope, manager, {id: uid(99)}, [staff]));
  assert(!G.actorAllowed(scope, manager, {id: manager.uid}, [{...staff, restaurant_id: uid(99)}]));
  assert(!G.actorAllowed(scope, manager, {id: manager.uid}, [{...staff, role: 'reception'}]));
  assert(!G.observeManagerList(scope, {...observed, profiles: [{name: 'QA366-123-1-A', id: uid(77)}]}));
  assert(!G.observeManagerList(scope, {...observed, profiles: [{...observed.profiles[0], id: uid(78)}]}));
  assert(!G.observeManagerList(scope, {...observed, posts: [{...observed.posts[0], postOrigin: 'legacy_auth'}]}));
  assert(!G.observeManagerList(scope, {...observed, ranks: [{id: data.ranks[0]}]}));
  assert(!G.observeManagerList(scope, {...observed, service: {...observed.service, key: 'lunch'}}));
});

test('droits exacts et mutations uniques, bornés aux profils, rangs et service observés', () => {
  const {scope, a, h, manager} = fixtures();
  const operation = {operation: 'work-policy-set-permissions', id: a.id, settings: {workWithoutRank: true, allergiesAllowed: false}};
  const req = {method: 'POST', url: edge, origin, authorization: manager.authorization, body: operation};
  assert(!G.requestAllowed(req, scope, manager));
  manager.next = structuredClone(operation);
  assert(!G.requestAllowed({...req, url: `${edge}?other=1`}, scope, manager));
  assert(!G.requestAllowed({...req, origin: 'https://dev.livefloor.fr.example.com'}, scope, manager));
  assert(!G.requestAllowed({...req, authorization: 'wrong'}, scope, manager));
  assert(!G.requestAllowed({...req, body: {...operation, id: h.id}}, scope, manager));
  assert(!G.requestAllowed({...req, body: {...operation, settings: {...operation.settings, admin: true}}}, scope, manager));
  assert(G.requestAllowed(req, scope, manager));
  assert(!G.requestAllowed(req, scope, manager));
  assert(!G.managerAllowed(operation, scope, 'reception'));
  const read = {operation: 'work-policy-read', settings: {}};
  const reception = {...manager, role: 'reception', next: read};
  assert(G.requestAllowed({...req, body: read}, scope, reception));
  assert(!G.requestAllowed({...req, body: read}, scope, reception));
  assert(!G.managerAllowed({...operation, id: uid(50)}, scope, manager.role));
  const renfort = {operation: 'work-policy-set-reinforcement', id: a.id, settings: {rankId: data.ranks[1], service: data.address, minutes: 15}};
  assert(G.managerAllowed(renfort, scope, manager.role));
  assert(!G.managerAllowed({...renfort, id: h.id}, scope, manager.role));
  for (const settings of [{rankId: 'invented'}, {service: '2026-12-26:lunch'}, {minutes: 120}, {all: true}]) {
    assert(!G.managerAllowed({...renfort, settings: {...renfort.settings, ...settings}}, scope, manager.role));
  }
  assert(G.managerAllowed({operation: 'assign-rank', id: a.id, rank: null, address: data.address}, scope, manager.role));
  assert(!G.managerAllowed({operation: 'assign-rank', id: h.id, rank: data.ranks[0], address: data.address}, scope, manager.role));
});

test('lie un seul code et un seul poste, scope et version à une session, puis invalide les observations', () => {
  const {scope, a, p1, p2, manager} = fixtures();
  const principal = {scope: scope.prefix, post: p1};
  const req = {method: 'POST', url: edge, origin: G.STATION, body: {operation: 'pair', code: p1.code}};
  principal.next = req.body;
  assert(!G.requestAllowed({...req, body: {...req.body, code: p2.code}}, scope, principal));
  assert(G.requestAllowed(req, scope, principal));
  p1.credential = 'e'.repeat(64);
  p2.credential = 'f'.repeat(64);
  assert(!G.requestAllowed(req, scope, {...principal, next: req.body}));
  const token = 'a'.repeat(64), version = uid(30), target = data.reservations.RA;
  p1.tokens.add(token);
  p1.employeeByToken = new Map([[token, a.id]]);
  const row = {id: target, guest_name: scope.fixtureNames.get(target), version, service_notes: '', table_ids: [data.tables.TA]};
  const snapshot = {ok: true, at: '2026-12-26T19:00:00Z', escort_hold: 1, rights: {workPolicy: 1, employeeId: a.id},
    service: {day: '2026-12-26', key: 'dinner'}, tables: [{id: data.tables.TA}], reservations: [row]};
  const generation = scope.generation;
  assert(G.observeSnapshot(scope, p1, token, generation, snapshot));
  const action = {operation: 'action', action: 'accompany', post: p1.credential, session: token, reservation: target, version};
  assert(G.stationAllowed(action, scope, p1));
  assert(!G.stationAllowed(action, scope, p2));
  assert(!G.stationAllowed({...action, version: uid(31)}, scope, p1));
  assert(!G.stationAllowed({...action, reservation: data.reservations.RB}, scope, p1));
  const move = {operation: 'reassignment', post: p1.credential, session: token, reservation: target, version, destination: null};
  assert(G.stationAllowed(move, scope, p1));
  assert(!G.stationAllowed({...move, destination: data.tables.TB}, scope, p1));
  assert(!G.observeSnapshot(scope, p1, token, generation, {...snapshot, reservations: [{...row, service_notes: 'QA-HEALTH'}]}));
  assert(!G.stationAllowed(action, scope, p1));
  assert(G.observeSnapshot(scope, p1, token, generation, snapshot));
  const claimReq = {method: 'POST', url: claims, origin, authorization: manager.authorization, body: {p_revision: '42'}};
  assert(!G.requestAllowed(claimReq, scope, manager));
  assert(G.observeManagerRevision(scope, manager, generation, {capabilities: {escort_hold: 1}, revision: '42'}));
  assert(G.requestAllowed(claimReq, scope, manager));
  assert(!G.requestAllowed({...claimReq, body: {p_revision: '41'}}, scope, manager));
  G.invalidate(scope);
  assert(!G.stationAllowed(action, scope, p1));
  assert(!G.requestAllowed(claimReq, scope, manager));
  assert(!G.observeSnapshot(scope, p1, token, generation, snapshot));
  assert(!G.observeManagerRevision(scope, manager, generation, {capabilities: {escort_hold: 1}, revision: '42'}));
});

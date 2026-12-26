'use strict';

// Standalone QA policy. No I/O. The protected runner supplies observations
// from verified responses and binds this policy before any browser navigation.
const assert = require('node:assert/strict');
const {isDeepStrictEqual} = require('node:util');
const old = require('./qa407-guard.cjs');
const {BACKEND, TENANT, MANAGERS, STATION, EDGE, HEX, UUID} = old;
const DEV = 'dbda9a8a714ae0b9caf433e4cc290f00d20c2e06';
const CANDIDATE = 'b15cc6a072ce07b0539def16f9ab53331610e421';
const PRODUCT_TREE = '3bf8021adcf721ea1c751844bccbae5dc42307df';
const PROTECTED_REF = 'refs/heads/alfred/rm-release-04-hosted-dev';
const actions = new Set(['accompany', 'cancel-claim', 'install', 'release']);
const exact = (obj, keys) => Boolean(obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).sort().join(',') === [...keys].sort().join(','));
const id = value => typeof value === 'string' && value === value.toLowerCase() && UUID.test(value);
const rank = value => typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value);
const present = (value, matcher) => typeof value === 'string' && matcher.test(value);
const addressOf = value => `${value?.service?.day}:${value?.service?.key}`;

function scopeFor(input) {
  const {repository, environment, runnerRef, runnerSha, approvedRunnerSha, run, attempt,
    tenant, backend, productTree, base, candidate, address, ranks, pins, reservations, tables} = input;
  assert(repository === 'DylanL-Dev/RestoManager' && environment === 'rm-qa-render-dev' &&
    runnerRef === PROTECTED_REF && present(runnerSha, /^[a-f0-9]{40}$/) && runnerSha === approvedRunnerSha);
  assert(tenant === TENANT && backend === BACKEND && productTree === PRODUCT_TREE && base === DEV && candidate === CANDIDATE);
  assert(present(run, /^[1-9]\d{0,19}$/) && present(attempt, /^[1-9]\d{0,7}$/));
  assert(present(address, /^[1-9]\d{3}-\d{2}-\d{2}:(?:lunch|dinner)$/));
  const day = address.slice(0, 10), date = new Date(`${day}T12:00:00Z`);
  assert(Number.isFinite(+date) && date.toISOString().slice(0, 10) === day);
  assert(Array.isArray(ranks) && ranks.length === 2 && ranks.every(rank) && ranks[0] !== ranks[1]);
  assert(Array.isArray(pins) && pins.length === 3 && pins.every(pin => present(pin, /^\d{4}$/)) && new Set(pins).size === 3);
  assert(exact(reservations, ['RA', 'RB', 'RC']) && exact(tables, ['TA', 'TA2', 'TB', 'TC']));
  const ids = [...Object.values(reservations), ...Object.values(tables)];
  assert(ids.every(id) && new Set(ids).size === ids.length);
  const prefix = `QA366-${run}-${attempt}`;
  return {
    prefix, address, run, attempt, ranks: new Set(ranks), reservations: new Set(Object.values(reservations)),
    tables: new Set(Object.values(tables)),
    profiles: new Map(['A', 'B', 'H'].map((suffix, index) => [
      `${prefix}-${suffix}`, {role: suffix === 'H' ? 'host' : 'server', pin: pins[index]}
    ])),
    posts: new Map(['P1', 'P2'].map(suffix => [`${prefix}-${suffix}`, {tokens: new Set(), snapshots: new Map()}])),
    profileIds: new Set(), postIds: new Set(), managerRevisions: new Map(), generation: 0,
    fixtureNames: new Map(Object.entries(reservations).map(([suffix, key]) => [key, `${prefix}-${suffix}`]))
  };
}

// Use after GoTrue and a tenant-filtered staff lookup under the same bearer.
// A manager label on its own cannot bind a browser session to this run.
function actorAllowed(scope, actor, identity, staff) {
  return Boolean(actor?.scope === scope.prefix && id(actor.uid) && identity?.id === actor.uid &&
    ['fb_admin', 'reception'].includes(actor.role) && Array.isArray(staff) && staff.length === 1 &&
    staff[0]?.user_id === actor.uid && staff[0]?.restaurant_id === TENANT && staff[0]?.active === true &&
    staff[0]?.role === actor.role);
}

function observeManagerList(scope, value) {
  // Rebuild atomically. Never learn fixture IDs from an incomplete or foreign list.
  if (value?.ok !== true || addressOf(value) !== scope.address || value.service?.open !== true ||
    value.autonomousEnrollment !== true || value.station !== `${STATION}/employee-station.html` ||
    !Array.isArray(value.ranks) || [...scope.ranks].some(key => value.ranks.filter(x => x?.id === key).length !== 1) ||
    !Array.isArray(value.profiles) || !Array.isArray(value.posts)) return false;
  const profileIds = new Set(), postIds = new Set(), names = new Set();
  for (const [rows, expected, knownIds] of [[value.profiles, scope.profiles, profileIds], [value.posts, scope.posts, postIds]]) {
    for (const row of rows) {
      const entry = expected.get(row?.name);
      if (!entry || !id(row.id) || row.id === TENANT || (entry.id && row.id !== entry.id) ||
        names.has(row.name) || knownIds.has(row.id) || (expected === scope.posts && row.postOrigin !== 'native')) return false;
      names.add(row.name);
      knownIds.add(row.id);
    }
  }
  if ([...profileIds].some(key => postIds.has(key) || scope.tables.has(key) || scope.reservations.has(key)) ||
    [...postIds].some(key => scope.tables.has(key) || scope.reservations.has(key))) return false;
  for (const row of value.profiles) scope.profiles.get(row.name).id = row.id;
  for (const row of value.posts) scope.posts.get(row.name).id = row.id;
  scope.profileIds = profileIds;
  scope.postIds = postIds;
  return true;
}

function managerAllowed(body, scope, role) {
  if (role !== 'fb_admin' || !body) return false;
  const profile = [...scope.profiles.values()].find(entry => entry.id === body.id);
  switch (body.operation) {
    case 'work-policy-read':
      return exact(body, ['operation', 'settings']) && exact(body.settings, []);
    case 'work-policy-set-ranks':
      return exact(body, ['operation', 'settings']) && exact(body.settings, ['ranksEnabled']) &&
        typeof body.settings.ranksEnabled === 'boolean';
    case 'work-policy-set-permissions':
      return Boolean(scope.profileIds.has(body.id) && profile && exact(body, ['operation', 'id', 'settings']) &&
        exact(body.settings, ['workWithoutRank', 'allergiesAllowed']) &&
        typeof body.settings.workWithoutRank === 'boolean' && typeof body.settings.allergiesAllowed === 'boolean' &&
        (profile.role === 'server' || !body.settings.workWithoutRank));
    case 'work-policy-set-reinforcement':
      return Boolean(scope.profileIds.has(body.id) && profile?.role === 'server' && exact(body, ['operation', 'id', 'settings']) &&
        exact(body.settings, ['rankId', 'service', 'minutes']) && scope.ranks.has(body.settings.rankId) &&
        body.settings.service === scope.address && body.settings.minutes === 15);
    case 'work-policy-clear-reinforcement':
      return scope.profileIds.has(body.id) && profile?.role === 'server' &&
        exact(body, ['operation', 'id', 'settings']) && exact(body.settings, []);
    case 'assign-rank':
      return scope.profileIds.has(body.id) && profile?.role === 'server' &&
        exact(body, ['operation', 'id', 'rank', 'address']) && body.address === scope.address &&
        (body.rank === null || scope.ranks.has(body.rank));
    case 'create-profile':
      return !scope.profiles.get(body.name)?.id && old.managerAllowed(body, scope);
    case 'enroll':
      return !scope.posts.get(body.name)?.id && old.managerAllowed(body, scope);
    default:
      return old.managerAllowed(body, scope);
  }
}

function stationAllowed(body, scope, post) {
  if (!body || ![...scope.posts.values()].includes(post)) return false;
  if (body.operation === 'pair') {
    return scope.postIds.has(post.id) && !post.credential && present(post.code, HEX) && body.code === post.code &&
      old.stationAllowed(body, {...scope, codes: new Set([post.code])}, post);
  }
  if (!['action', 'reassignment'].includes(body.operation)) return old.stationAllowed(body, scope, post);
  if (body.post !== post.credential || !present(body.post, HEX) || !post.tokens.has(body.session) || !present(body.session, HEX)) return false;
  const snapshot = post.snapshots.get(body.session);
  if (!snapshot || snapshot.versions.get(body.reservation) !== body.version || !id(body.version)) return false;
  const keys = ['operation', 'post', 'session', 'reservation', 'version'];
  if (body.operation === 'action') return exact(body, [...keys, 'action']) && actions.has(body.action);
  return exact(body, [...keys, 'destination']) && (body.destination === null || snapshot.tables.has(body.destination));
}

function observeSnapshot(scope, post, token, generation, observed) {
  if (generation !== scope.generation) return false;
  post.snapshots.delete(token);
  if (!post.tokens.has(token) || !present(token, HEX) || observed?.ok !== true || addressOf(observed) !== scope.address ||
    observed.escort_hold !== 1 || observed.rights?.workPolicy !== 1 || !scope.profileIds.has(observed.rights?.employeeId) ||
    post.employeeByToken?.get(token) !== observed.rights.employeeId || !Array.isArray(observed.tables) ||
    !Array.isArray(observed.reservations) || typeof observed.at !== 'string' || !Number.isFinite(Date.parse(observed.at))) return false;
  const versions = new Map(), tables = new Set();
  for (const row of observed.tables) {
    if (!scope.tables.has(row?.id) || tables.has(row.id)) return false;
    tables.add(row.id);
  }
  for (const row of observed.reservations) {
    if (!scope.reservations.has(row?.id) || row.guest_name !== scope.fixtureNames.get(row.id) || !id(row.version) ||
      versions.has(row.id) || !Array.isArray(row.table_ids) || !row.table_ids.every(table => tables.has(table))) return false;
    if (observed.rights.can?.allergies !== true && row.service_notes !== '') return false;
    versions.set(row.id, row.version);
  }
  post.snapshots.set(token, {versions, tables});
  return true;
}

function observeManagerRevision(scope, manager, generation, value) {
  if (generation !== scope.generation) return false;
  scope.managerRevisions.delete(manager.uid);
  if (manager.role !== 'fb_admin' || !id(manager.uid) || value?.capabilities?.escort_hold !== 1 ||
    !present(value.revision, /^(0|[1-9]\d*)$/)) return false;
  scope.managerRevisions.set(manager.uid, value.revision);
  return true;
}

function requestAllowed({url, method, origin, authorization, body}, scope, principal) {
  // This guard only owns the Edge and narrow claim RPC. The protected adapter
  // must guard static files/Auth/other reads separately and abort every redirect.
  if (method !== 'POST' || principal?.scope !== scope.prefix) return false;
  if (origin === STATION && url === `${BACKEND}${EDGE}` && !authorization) {
    return stationAllowed(body, scope, principal.post) &&
      (['profiles', 'snapshot'].includes(body.operation) || consumeStep(principal, body));
  }
  if (!MANAGERS.has(origin) || !principal.verified || authorization !== principal.authorization || !authorization) return false;
  if (url === `${BACKEND}${EDGE}`) {
    // One protected read negative. Keep all Reception writes blocked locally.
    if (principal.role === 'reception' && exact(body, ['operation', 'settings']) &&
        body.operation === 'work-policy-read' && exact(body.settings, [])) return consumeStep(principal, body);
    return managerAllowed(body, scope, principal.role) &&
      (['list', 'work-policy-read'].includes(body.operation) || consumeStep(principal, body));
  }
  return url === `${BACKEND}/rest/v1/rpc/express_claims_v2` && principal.role === 'fb_admin' &&
    exact(body, ['p_revision']) && present(body.p_revision, /^(0|[1-9]\d*)$/) &&
    body.p_revision === scope.managerRevisions.get(principal.uid);
}

function consumeStep(principal, body) {
  if (!principal.next || !isDeepStrictEqual(principal.next, body)) return false;
  principal.next = null;
  return true;
}

function invalidate(scope) {
  scope.generation++;
  scope.managerRevisions.clear();
  for (const post of scope.posts.values()) post.snapshots.clear();
}

module.exports = {BACKEND, TENANT, MANAGERS, STATION, EDGE, DEV, CANDIDATE, PRODUCT_TREE, PROTECTED_REF, HEX, UUID,
  scopeFor, actorAllowed, observeManagerList, managerAllowed, stationAllowed, observeSnapshot, observeManagerRevision,
  requestAllowed, invalidate};

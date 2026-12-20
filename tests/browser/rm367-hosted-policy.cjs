'use strict';
const {execFileSync} = require('node:child_process');

const SHA = '51e300d9a24281579cbd42f6ae61e6e7803a22aa';
const LAB = '6a750000-0000-4000-8000-000000000001';
const MANAGER = 'https://restomanager-v3-supabase-integration.onrender.com';
const STATION = 'https://restomanager-employee-qa-dev.onrender.com';
const DEV = 'https://lykoybacslvmhtzftqsf.supabase.co';
const EMAIL = 'qa.restaurant.a@example.com';
const EDGE = '/functions/v1/rm-employee';
const READ_TABLES = new Set(['reservations', 'reservation_tables', 'restaurant_rooms',
  'restaurant_tables', 'table_holds', 'table_fusion_links', 'restaurant_hours',
  'restaurant_service_changes']);
const SHELL = '/v3-connected.html';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hex = /^[a-f0-9]{64}$/;

// Explicit candidate delta reachable by the Responsable. No station or workers.
const files = [
  SHELL, '/v3-connected-auth.js', '/rm-livefloor.js',
  '/scripts/live-floor/module/init.js', '/scripts/live-floor/module/modes.js',
  '/scripts/live-floor/module/plan-editor.js', '/scripts/live-floor/module/service.js',
  '/scripts/live-floor/module/tablet.js', '/service-v3-express-data.mjs',
  '/service-v3-express.mjs', '/service-v3-screens.js',
  '/ui/employee/rm-employee-api.mjs', '/ui/employee/rm-employee-manager.mjs', '/ui/employee/rm-employee-session.mjs',
  '/ui/employee/rm-employee-manager.css', '/ui/employee/rm-employee-station.css', '/ui/employee/rm-employee-ui.mjs',
];
function pinnedAssets(repo) {
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], {
    stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024,
  });
  if (git('rev-parse', 'HEAD').toString().trim() !== SHA) throw Error('Candidat non épinglé.');
  return new Map(files.map(file => [file, git('show', SHA + ':' + file.slice(1))]));
}

function identityOK(auth) {
  return auth?.email === EMAIL && uuid.test(auth.userId) &&
    auth.role === 'fb_admin' && auth.active === true && auth.restaurant === LAB;
}

function equal(a, b) {
  return !!a && !!b && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(b).every(key => Object.hasOwn(a, key) && a[key] === b[key]);
}

function fixtures(raw) {
  const f = JSON.parse(raw);
  const ranks = new Set();
  const ids = new Set();
  if (f?.restaurant !== LAB || !Array.isArray(f.ranks) || f.ranks.length !== 2 ||
      !Array.isArray(f.posts) || f.posts.length !== 2 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(f.service?.day) || !['lunch','dinner'].includes(f.service?.key)) throw Error('Fixtures non autorisées.');
  for (const rank of f.ranks) {
    if (!/^[a-z0-9_-]{1,64}$/i.test(rank.id) || ranks.has(rank.id) ||
        !Array.isArray(rank.reservations) || !rank.reservations.length ||
        !Number.isInteger(rank.seated) || rank.seated < 0 || rank.seated > rank.reservations.length ||
        !Array.isArray(rank.reservationsWithNotifications) || !rank.reservationsWithNotifications.length ||
        !rank.reservationsWithNotifications.every(id => rank.reservations.includes(id))) throw Error('Rang QA invalide.');
    ranks.add(rank.id);
    for (const id of rank.reservations) {
      if (!uuid.test(id) || ids.has(id)) throw Error('Réservation QA invalide.');
      ids.add(id);
    }
  }
  for (const [index, post] of f.posts.entries()) {
    if (!uuid.test(post.id) || ids.has(post.id) || post.name !== 'RM355-QA-Poste-' + (index + 1))
      throw Error('Poste QA invalide.');
    ids.add(post.id);
  }
  return f;
}

function decide({url, method, body, origin, redirect = false}, side, state = {}) {
  const u = new URL(url);
  if (redirect || u.username || u.password) return 'deny';
  if (u.origin === side) {
    if (method !== 'GET' || /\/(?:sw\.js|service-worker\.js)$/.test(u.pathname)) return 'deny';
    if (side === MANAGER && files.includes(u.pathname)) return 'asset';
    return 'pass';
  }
  if (u.origin !== DEV || (origin && origin !== side)) return 'deny';
  if (u.pathname === EDGE && !u.search) {
    if (method === 'OPTIONS') return 'pass';
    if (method !== 'POST') return 'deny';
    if (side === STATION) {
      if (body?.operation === 'pair' && equal(body, {operation:'pair', code:state.pairCode}) &&
          hex.test(state.pairCode)) return 'pass';
      if (!hex.test(state.post)) return 'deny';
      const expected = {operation:body?.operation, post:state.post};
      if (body?.operation === 'profiles') return equal(body, expected) ? 'pass' : 'deny';
      if (body?.operation === 'open')
        return state.open && equal(body, {...expected, ...state.open}) ? 'pass' : 'deny';
      if (body?.operation === 'action') {
        if (body.session !== state.token || !state.tokens?.has(body.session) ||
            body.reservation !== state.actionReservation || !uuid.test(body.reservation) ||
            !uuid.test(body.version) || !['accompany','install','release'].includes(body.action)) return 'deny';
        return state.armed && !state.armed.used && equal(body, state.armed.body) &&
          equal(body, {...expected, session:state.token, action:body.action,
            reservation:state.actionReservation, version:body.version}) ? 'once' : 'deny';
      }
      if (['close', 'snapshot'].includes(body?.operation) && state.tokens?.has(body.session))
        return equal(body, {...expected, session:body.session}) ? 'pass' : 'deny';
      return 'deny';
    }
    if (!identityOK(state.actor)) return 'deny';
    if (equal(body, {operation:'list'})) return 'pass';
    return state.armed && !state.armed.used && equal(body, state.armed.body) ? 'once' : 'deny';
  }
  if (side !== MANAGER) return 'deny';
  if (u.pathname === '/auth/v1/token' && u.search === '?grant_type=password' && !state.actor) {
    if (method === 'OPTIONS') return 'pass';
    if (method === 'POST' && !state.loginUsed && body?.email === EMAIL &&
        body.password === state.password && Object.keys(body).every(k =>
          ['email', 'password', 'gotrue_meta_security'].includes(k))) return 'login';
    return 'deny';
  }
  if (u.pathname === '/auth/v1/user' && !u.search) return ['GET','OPTIONS'].includes(method) ? 'pass' : 'deny';
  if (u.pathname === '/rest/v1/staff_profiles') {
    const filter = u.searchParams.get('user_id');
    const user = filter?.startsWith('eq.') ? filter.slice(3) : null;
    return ['GET','OPTIONS'].includes(method) && uuid.test(user) &&
      (!state.actor || user === state.actor.userId) ? 'pass' : 'deny';
  }
  if (!identityOK(state.actor)) return 'deny';
  if (u.pathname === '/auth/v1/logout' && u.search === '?scope=local' && state.logout) {
    if (method === 'OPTIONS') return 'pass';
    return method === 'POST' && !state.logoutUsed ? 'logout' : 'deny';
  }
  if (u.pathname === '/rest/v1/rpc/service_sync_state_v1' && !u.search)
    return method === 'OPTIONS' || (method === 'POST' && equal(body, {})) ? 'pass' : 'deny';
  if (u.pathname === '/rest/v1/restaurants')
    return ['GET','OPTIONS'].includes(method) && u.searchParams.get('id') === 'eq.' + LAB ? 'pass' : 'deny';
  if (u.pathname.startsWith('/rest/v1/') && READ_TABLES.has(u.pathname.slice(9)))
    return ['GET','OPTIONS'].includes(method) ? 'pass' : 'deny';
  return 'deny';
}

// These two background calls are outside the employee scenario. The caller must
// abort them; a match is never a network permission.
function excludedManagerBackground({url,method,body,origin,redirect}, side, state) {
  const u = new URL(url);
  if (side !== MANAGER || origin !== MANAGER || !identityOK(state.actor) ||
      method !== 'POST' || redirect || u.origin !== DEV || u.search || u.username || u.password)
    return null;
  if (u.pathname === '/rest/v1/rpc/rm012_services_v1' &&
      equal(body,{p_date:null,p_before:null,p_limit:30}))
    return 'RM012 · services à régulariser';
  if (u.pathname === '/rest/v1/rpc/rm015_staff_v1' &&
      equal(body,{p_action:'state',p_payload:body?.p_payload}) &&
      body.p_payload && !Array.isArray(body.p_payload) &&
      typeof body.p_payload === 'object' && equal(body.p_payload,{}))
    return 'RM015 · réservations en ligne';
  return null;
}

// Called only after a denial. The report retains no URL, headers or request contents.
function recordBlocked(state, url, method, body) {
  const edge = url.href === DEV + EDGE;
  if (!edge && (url.origin !== DEV || method !== 'POST')) return;
  state.blocked = true;
  if (state.blockedKind) return;
  if (edge) state.blockedKind = 'passerelle employé';
  else if (url.pathname === '/rest/v1/rpc/service_sync_state_v1')
    state.blockedKind = 'contrat de synchronisation';
  else if (url.pathname === '/rest/v1/rpc/rm012_services_v1')
    state.blockedKind = 'RM012 · lecture des services à régulariser';
  else if (url.pathname === '/rest/v1/rpc/rm015_staff_v1')
    state.blockedKind = body?.p_action === 'state'
      ? 'RM015 · état des réservations en ligne'
      : 'RM015 · autre opération du portail';
  else if (url.pathname === '/auth/v1/token')
    state.blockedKind = url.searchParams.get('grant_type') === 'refresh_token'
      ? 'Auth · renouvellement de session'
      : 'Auth · autre demande de jeton';
  else if (url.pathname === '/auth/v1/logout') state.blockedKind = 'Auth · déconnexion';
  else if (url.pathname.startsWith('/rest/v1/rpc/')) state.blockedKind = 'RPC DEV non identifié';
  else state.blockedKind = 'requête DEV non autorisée';
}

module.exports = {SHA, LAB, MANAGER, STATION, DEV, EMAIL, EDGE, SHELL, uuid, hex, files,
  pinnedAssets, identityOK, equal, fixtures, decide, recordBlocked, excludedManagerBackground};

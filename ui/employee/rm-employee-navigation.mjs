const MANAGER_DEV_ORIGINS = Object.freeze([
  'https://dev.livefloor.fr',
  'https://restomanager-v3-supabase-integration.onrender.com'
]);
const PAIR_QUERY = '?rm-poste=associer';
function managerPairIntent(loc, path, hash) {
  return MANAGER_DEV_ORIGINS.includes(loc?.origin)
    && loc.pathname === path && loc.search === PAIR_QUERY && loc.hash === hash;
}
export function managerLoginPath(loc) {
  return managerPairIntent(loc,'/v3-connected.html','#administration')
    ? 'login.html'+PAIR_QUERY : 'login.html';
}
export function managerAfterLoginPath(loc, role) {
  return role === 'fb_admin' && managerPairIntent(loc,'/login.html','')
    ? 'v3-connected.html'+PAIR_QUERY+'#administration' : 'v3-connected.html';
}

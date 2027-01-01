'use strict';
// LF-CDF-01 RACCORD (3/3) — nouvelles URL du Poste : relevées dans les sources (aucune liste recopiée), toutes
// précachées, servies hors ligne à l'identique, et JAMAIS remplacées par une version plus ancienne ou non datée.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SOURCES = ['lfcdfr2/service-v3-screens.js', 'lfcdfr3/service-v3-screens.js', 'lfcdfr3/service-v3-express.mjs', 'employee-station.html', 'service-v3-express.mjs', 'ui/employee/rm-employee-station.mjs',
  ...fs.readdirSync(path.join(ROOT, 'ui/coupdefeu')).filter(f => /\.mjs$/.test(f)).map(f => 'ui/coupdefeu/' + f)];
function refs() {
  const out = new Set();
  for (const file of SOURCES) for (const [, v] of read(file).matchAll(/['"(]((?:\.{0,2}\/)*(?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|css)\?v=(?:[\w.-]+-lfcdfr1(?:-lfcdfr3)?|lfcdf-r1))['"`)]/g)) {
    const rel = file.endsWith('.html') ? v.replace(/^\.\//, '') : path.posix.normalize(path.posix.join(path.posix.dirname(file), v));
    out.add(rel);
  }
  return [...out].sort();
}
test('RACCORD cache : chaque nouvelle URL du Poste est précachée, servie exacte hors ligne, sans repli ancien', async () => {
  const list = refs(), worker = read('sw.js');
  assert.deepEqual(list.map(r => r.split('?')[0]).sort(), ['lfcdfr3/service-v3-express.mjs', 'service-v3-express.mjs', 'service-v3-express.mjs', 'ui/coupdefeu/cdf-host-adapter.mjs', 'ui/coupdefeu/cdf-manager-resync.mjs',
    'ui/coupdefeu/cdf-manager-session.mjs', 'ui/coupdefeu/cdf-release.mjs', 'ui/coupdefeu/cdf-station-adapter.mjs', 'ui/coupdefeu/cdf-view.mjs', 'ui/coupdefeu/cdf.css', 'ui/employee/rm-employee-station.mjs']);
  for (const r of list) { assert.ok(worker.includes(JSON.stringify(r)), r); assert.ok(fs.existsSync(path.join(ROOT, r.split('?')[0])), r); }
  assert.match(worker, /const CACHE='[^']*-rm173off2-lfcdfr1-lfcdfr2-/);
  for (const scope of ['/', '/RestoManager/']) {
    const origin = 'http://localhost', on = new Map(), store = new Map(); let offline = false, pending;
    const key = x => new URL(typeof x === 'string' ? x : x.url, origin).href;
    vm.runInNewContext(worker, {URL, Response, caches: {open: async () => ({put: async (k, v) => store.set(key(k), v)}),
      match: async (k, o) => o?.cacheName ? store.get(key(k)) : (key(k).includes('?') ? undefined : {old: true})},
      self: {location: new URL(origin), registration: {scope: origin + scope}, addEventListener: (n, f) => on.set(n, f)},
      fetch: async u => { if (offline) throw Error('offline'); return {ok: true, status: 200, clone() { return this; }, source: key(u)}; }});
    on.get('install')({waitUntil: p => { pending = p; }}); await pending; offline = true;
    const get = async u => { pending = undefined; on.get('fetch')({request: {url: u, method: 'GET', mode: 'cors'}, respondWith: p => { pending = p; }}); return pending ? await pending : null; };
    for (const r of list) { const u = origin + scope + r; assert.equal((await get(u)).source, u, r); store.delete(u); assert.equal((await get(u)).type, 'error', 'jamais un ancien fichier : ' + r); }
  }
});

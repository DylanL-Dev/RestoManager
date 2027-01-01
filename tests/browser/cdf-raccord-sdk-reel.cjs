'use strict';
// LF-CDF-01 RACCORD — VRAI SDK local (vendor/supabase-js.mjs, via le vrai supabase-service-bridge.js), AUCUN réseau :
// toute requête hors de la page locale est REFUSÉE et comptée (attendu : 0). Session SYNTHÉTIQUE (jeton fictif non
// signé, identifiants fictifs) déposée dans le stockage local de la page de test. Aucun mock du SDK ici.
// Vérifie : même URL ⇒ même instance pour l'Auth hôte, la garde Manager et le commit lié ; enveloppe réelle de
// getSession acceptée par la lecture stricte ; abonnement réel ; déconnexion locale ⇒ garde perdue.
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('playwright');
const ROOT = path.resolve(__dirname, '../..');
const TYPES = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json'};
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') return res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><title>sdk</title>');
  const f = path.join(ROOT, p); if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream'}).end(fs.readFileSync(f));
});
const results = []; let failures = 0;
async function check(name, fn) { try { await fn(); results.push('ok - ' + name); } catch (e) { failures++; results.push('not ok - ' + name + '\n  ' + String(e.stack || e).split('\n').slice(0, 5).join('\n  ')); } }
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://localhost:${server.address().port}`;
  const browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {})});
  const page = await browser.newPage(), refused = [];
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : (refused.push(route.request().url()), route.abort()));
  await page.goto(origin + '/');
  const auth = fs.readFileSync(path.join(ROOT, 'v3-connected-auth.js'), 'utf8').match(/from '\.\/(supabase-service-bridge\.js\?v=[^']+)'/)[1];
  const out = await page.evaluate(async ({auth}) => {
    const b64 = o => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    const sub = '00000000-0000-4000-8000-0000000000a1', sid = '00000000-0000-4000-8000-0000000000b1', exp = Math.floor(Date.now() / 1000) + 3600;
    const token = `${b64({alg: 'HS256', typ: 'JWT'})}.${b64({sub, session_id: sid, exp, role: 'authenticated', aud: 'authenticated'})}.signature-fictive`;
    localStorage.setItem('sb-lykoybacslvmhtzftqsf-auth-token', JSON.stringify({access_token: token, refresh_token: 'fictif', token_type: 'bearer',
      expires_in: 3600, expires_at: exp, user: {id: sub, aud: 'authenticated', role: 'authenticated', email: 'fictif@example.invalid'}}));
    const bridge = await import('/' + auth), S = await import('/ui/coupdefeu/cdf-manager-session.mjs?v=lfcdf-r1');
    const again = await import('/' + auth), hostAuth = await S.hostAuth();
    const r = await bridge.supabase.auth.getSession();
    const envelope = {errorIsNull: r.error === null, dataObject: !!r.data && typeof r.data === 'object' && !Array.isArray(r.data), keys: Object.keys(r).sort()};
    const events = []; let lost = 0;
    const guard = await S.createSessionGuard({auth: hostAuth, userId: sub, onLost: () => lost++});
    const probe = bridge.supabase.auth.onAuthStateChange(e => events.push(e));
    await new Promise(res => setTimeout(res, 50));
    const before = {valid: guard?.valid(), key: guard?.key()};
    await bridge.supabase.auth.signOut({scope: 'local'});
    await new Promise(res => setTimeout(res, 50));
    probe.data.subscription.unsubscribe();
    const after = {valid: guard?.valid(), key: guard?.key(), lost, session: await S.readSession(hostAuth)};
    return {same: bridge.supabase === again.supabase && hostAuth === bridge.supabase.auth, envelope, sidRead: S.sessionIdOf(r.data.session) === sid,
      before, after, events, sid};
  }, {auth});
  await check('Même URL du pont ⇒ même instance du SDK (Auth hôte = garde Manager = commit lié)', () => {
    assert.equal(out.same, true);
    // Raccord : le commit lié vit dans lfcdfr2/v3-supabase-booking.js ; '../' y désigne la même URL absolue du pont.
    const booking = fs.readFileSync(path.join(ROOT, 'lfcdfr2/v3-supabase-booking.js'), 'utf8');
    assert.ok(booking.includes(`const RM_AUTH_BRIDGE='../${auth}';`));
  });
  await check('Enveloppe RÉELLE de getSession : { data: objet, error: null } ⇒ acceptée par la lecture stricte', () => {
    assert.deepEqual(out.envelope, {errorIsNull: true, dataObject: true, keys: ['data', 'error']});
    assert.equal(out.sidRead, true, 'session_id lu dans le jeton (synthétique)');
  });
  await check('Abonnement RÉEL : garde valide avec la session ; déconnexion locale ⇒ garde perdue (clé nulle), plus de session', () => {
    assert.deepEqual(out.before, {valid: true, key: out.sid});
    assert.deepEqual(out.after, {valid: false, key: null, lost: 1, session: null});
    assert.ok(out.events.includes('SIGNED_OUT'), JSON.stringify(out.events));
  });
  // Le vrai SDK TENTE un appel de déconnexion même en portée locale : il est intercepté et REFUSÉ dans le navigateur
  // (route.abort), donc rien ne sort. Toute AUTRE tentative (jeton, lecture, RPC) échoue ce test.
  await check('Aucune requête ne sort : seule tentative hors page = déconnexion locale du SDK, refusée dans le navigateur', () =>
    assert.deepEqual(refused, ['https://lykoybacslvmhtzftqsf.supabase.co/auth/v1/logout?scope=local']));
  await browser.close(); server.close();
  console.log(results.join('\n')); console.log(`# ok ${results.length - failures} · échecs ${failures}`);
  process.exitCode = failures ? 1 : 0;
})();

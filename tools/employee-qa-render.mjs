// Temporary RM-RELEASE-05 employee QA origin. No admin pages, proxy, or writes.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';

const assets = new Set(`employee-station.html
lucide-local.js
placement-express-adapter.mjs
reservation-details.js
reservation-engine.js
rm-livefloor-data.mjs
rm-livefloor.js
service-rooms/employee-placement-projection.mjs
service-rooms/placement-scope.mjs
service-v3-express-data.mjs
service-v3-express-simulation.mjs
service-v3-express.css
service-v3-express.mjs
smart-placement-engine.js
ui/employee/rm-employee-api.mjs
ui/employee/rm-employee-floor.mjs
ui/employee/rm-employee-session.mjs
ui/employee/rm-employee-station.css
ui/employee/rm-employee-station.mjs
ui/employee/rm-employee-ui.css
ui/employee/rm-employee-ui.mjs
ui/live-floor/lf-expected-panel.mjs
ui/live-floor/lf-guest-mentions-ui.mjs
ui/live-floor/lf-guest-mentions.mjs
ui/live-floor/lf-icons.mjs
ui/live-floor/lf-passage.mjs
ui/live-floor/lf-toolbar.mjs
ui/tokens.css`.split('\n'));
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};
const types = {'.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript'};
const hex = process.env.RM_QA_BASIC_SHA256 || '';
const expected = /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
const files = new Map(await Promise.all([...assets].map(async name => [name, await readFile(new URL('../' + name, import.meta.url))])));

createServer((req, res) => {
  const end = (status, data, extra = {}) => {
    res.writeHead(status, {...headers,...extra});
    res.end(req.method === 'HEAD' ? undefined : data);
  };
  if (!['GET','HEAD'].includes(req.method)) return end(405, '', {Allow:'GET, HEAD'});
  const path = (req.url || '').split('?')[0];
  if (path === '/healthz') return end(200,'ok',{'Content-Type':'text/plain; charset=utf-8'});
  const name = path === '/' ? 'employee-station.html' : path.slice(1);
  if (!files.has(name)) return end(404,'');
  if (!expected) return end(503,'');
  const auth = req.headers.authorization || '';
  const token = /^Basic ([A-Za-z0-9+/]{1,512}={0,2})$/i.exec(auth)?.[1];
  if (!token || !timingSafeEqual(expected, createHash('sha256').update(Buffer.from(token,'base64')).digest())) {
    return end(401,'',{'WWW-Authenticate':'Basic realm="RestoManager DEV QA", charset="UTF-8"'});
  }
  return end(200, files.get(name), {'Content-Type':types[extname(name)] + '; charset=utf-8'});
}).listen(Number(process.env.PORT || 10000), '0.0.0.0');

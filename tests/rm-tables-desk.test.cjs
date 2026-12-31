'use strict';
// LF414 — règles de l'écran Tables complet hors navigateur : choix de l'écran, rangs, versions, gestes autorisés.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.join(__dirname, '..'), read = file => fs.readFileSync(path.join(root, file), 'utf8'), load = file => import(pathToFileURL(path.join(root, file)).href);
const FILES = fs.readdirSync(path.join(root, 'ui/tables-v2')).filter(f => f.startsWith('desk'));

test('un seul écran : « desk » sur DEV, jamais par l’adresse, repli historique respecté', async () => {
  const { deskRequested } = await load('ui/tables-v2/desk-entry.mjs'), { approvedByPage } = await load('ui/tables-v2/tables-entry.mjs');
  const page = (channel, flag, search = '') => ({ location: { href: 'https://dev.livefloor.fr/v3-connected.html' + search }, document: { querySelector: s => ({ 'meta[name="restomanager-channel"]': { content: channel }, 'meta[name="restomanager-tables-v2"]': flag && { content: flag } })[s] ?? null } });
  assert.deepEqual([page('dev', 'desk'), page('dev', 'on'), page('dev', 'off'), page('dev', null), page('main', 'desk'), page('dev', 'on', '?tables=desk'), page('dev', 'desk', '?tables=historique')].map(deskRequested), [true, false, false, false, false, false, false]);
  assert.equal(approvedByPage(page('dev', 'desk').document), false, 'la V2 de consultation ne se monte pas en même temps');
});
test('le dépôt DEV livre le dashboard complet avec raccord explicite', () => {
  const html = read('v3-connected.html'); assert.match(html, /name="restomanager-tables-v2" content="desk"/);
});
test('rangs : seule une attribution lisible est affichée', async () => {
  const { ranksByTable } = await load('ui/tables-v2/desk-ranks.mjs');
  for (const bad of [null, {}, { sections: 'x' }, { sections: [null, { name: '', tables: ['a'] }, { name: 'A', tables: 'a' }] }]) assert.equal(ranksByTable(bad).size, 0);
  const found = ranksByTable({ sections: [{ name: ' Rang A ', color: '#e8b86d', tables: ['t1'] }, { name: 'B', color: 'url(x)', tables: ['t2'] }] });
  assert.deepEqual([found.get('t1'), found.get('t2'), found.get('t3')], [{ name: 'Rang A', color: '#e8b86d' }, { name: 'B', color: null }, undefined]);
});
test('aucune commande serveur propre à l’écran, aucune prolongation, aucun stockage', () => {
  for (const file of FILES.filter(f => f.endsWith('.mjs'))) {
    const code = read('ui/tables-v2/' + file).replace(/^\s*(\/\/|\/?\*).*$/gm, '');
    assert.doesNotMatch(code, /\.rpc\(|\.(insert|update|upsert|delete)\(\{|localStorage|sessionStorage|fetch\(/, file);
  }
  assert.doesNotMatch(read('ui/tables-v2/desk-view.mjs').replace(/^\s*(\/\/|\/?\*).*$/gm, ''), /prolong/i);
});
test('une seule version par fichier, celle de la page pour les modules partagés', () => {
  const seen = new Map(), pin = /([\w.-]+\.(?:mjs|js|css))\?v=([\w.-]+)/g;
  for (const file of ['ui/tables-v2/tables-sources.mjs', 'ui/tables-v2/tables-view.mjs', 'ui/tables-v2/tables-mount.mjs', 'service-v3-express.mjs', 'rm-livefloor-connection.mjs']) for (const [, name, v] of read(file).matchAll(pin)) seen.set(name, new Set([...(seen.get(name) ?? []), v]));
  for (const file of FILES) for (const [, name, v] of read('ui/tables-v2/' + file).matchAll(pin)) { if (name.startsWith('desk')) assert.equal(v, /^desk(?:-connect|-view)?\.(?:mjs|css)$/.test(name) ? 'lf414desk5-lf454fs1' : 'lf414desk5', file + name); else assert.ok(!seen.has(name) || seen.get(name).has(v), `${file} : ${name}?v=${v}`); }
});

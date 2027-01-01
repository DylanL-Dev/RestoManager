'use strict';
// LF-CDF-01 MINI-DELTA MANAGER — portée : l'Express du Manager vit sous lfcdfr3/ ; celui de la racine (station et
// anciens onglets) reste aux octets #468. La copie ne peut pas diverger en silence : seules ces lignes changent.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const ROOT = path.resolve(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex');
const KEPT = {
  'service-v3-express.mjs': '5d9aebd7576bdde71b6ec162fa3bc1b57f5167148371cef8fe43fd386a513505',
  'service-v3-screens.js': '3b348b194e34daa795484503801336a85923e2b572004d948bdd9bde0f3a9d98',
  'lfcdfr2/service-v3-screens.js': '40ebf9c23f7844e57cdf06f51fe69c277cad6587f75a4d66f8a665d6dea66c15',
  'lfcdfr2/v3-connected-auth.js': '55cab1f4da89eba61bf6be6b7253e572442c585c3529df72dac9e3b7747b942f',
  'lfcdfr2/v3-supabase-booking.js': 'ce514b53f6002ebe82340b89903c651edc78a49793f33e7e93eb7e533070904a',
  'employee-station.html': '58d990c03e233d5f59a7ff56feaa8a066f77a445515096f14b458699033ba68f',
  'ui/employee/rm-employee-station.mjs': '5225f38ab2b01eabb520638714760df4029b4518bf0566075a71a0a6a030b247',
  'ui/coupdefeu/cdf-host-adapter.mjs': '1da1bba4912f680543773f49d76dcbaef976b36eeeb4eefca53090cd2a483962',
  'ui/coupdefeu/cdf-manager-resync.mjs': 'ff9b2802557f7f94f081703922937833bcb5fb36e8388b755792b1fd2f82c0da',
  'ui/coupdefeu/cdf-manager-session.mjs': '48be2b62df7ea0f280e1aa07bbc492098019defd9ce74f6089b616b0bf344501',
  'ui/coupdefeu/cdf-model.mjs': 'fa3527b3c47948b52814f22777e0d10365b8f1513027fc600d6e873394adfe8e',
  'ui/coupdefeu/cdf-release.mjs': '50771ff812896eb85317e4270290811eb6b6bedb5457b7d104af780b7b79b11e',
  'ui/coupdefeu/cdf-station-adapter.mjs': '4933c93437c2fb0162ae43588d89be12c994a6ddc29c838c8255f8b13e1a9812',
  'ui/coupdefeu/cdf-view.mjs': '09c9cc7297b599c4db6de488d8732342dcec80470a6cc04d2f98adc731bc5194',
  'ui/coupdefeu/cdf.css': '4b47216289d5ebec33c2745cf2121ba7825db03a7b9ac0bacd78d406bd066dd0'
};
test('octets #468 conservés : Express racine, station, écrans lfcdfr2 et modules du Poste', () => { for (const [f, h] of Object.entries(KEPT)) assert.equal(sha(f), h, f); });
test('station : importe toujours l’Express racine, jamais lfcdfr3/', () => {
  for (const f of ['employee-station.html', 'ui/employee/rm-employee-station.mjs', 'scripts/build-rm366-station.cjs']) assert.ok(!read(f).includes('lfcdfr3'), f);
});
test('copie Manager : racine + mini-delta, rien d’autre de retiré', () => {
  const base = read('service-v3-express.mjs').split('\n'), copy = read('lfcdfr3/service-v3-express.mjs').replace(/(['"`])\.\.\//g, '$1./').split('\n');
  const removed = []; let at = 0;
  for (const line of base) { const i = copy.indexOf(line, at); if (i < 0) removed.push(line.trim()); else at = i + 1; }
  assert.equal(removed.length, 8, removed.join('\n'));
  assert.ok(removed.every(l => /cdf|CDF|let mounted=null|resyncProof|addEventListener\('click',async event|const \{action,value\}=target\.dataset|closest\('button\[data-action\]'\)|^\}\);$|mountView/.test(l)), removed.join('\n'));
});
test('mini-delta : ni écriture, ni moteur, ni attente entre contrôle et ouverture ; OFF par défaut', () => {
  const s = read('lfcdfr3/service-v3-express.mjs'), body = /\n function cdfDelegate\([\s\S]*?\n \}\n/.exec(s)[0];
  assert.doesNotMatch(body, /await|fetch|rpc|\.seat\(|\.walkIn\(|RestoCommit|RestoChange|setTimeout/);
  assert.equal(body.match(/expressAction\(/g).length, 1);
  assert.doesNotMatch(read('v3-connected.html'), /rm-manager-cdf|RestoCdfB1/);
});

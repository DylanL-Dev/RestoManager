'use strict';
// LF-CDF-01 B3aR2 — demande initiale de Coup de feu (source réelle de la station). Preuves de comportement :
// tests/browser/cdf-b3ar2-demande-initiale.cjs (vraie station V2 et classique).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const text = fs.readFileSync(process.env.STATION_B || path.join(__dirname, '../ui/employee/rm-employee-station.mjs'), 'utf8');
const draw = text.slice(text.indexOf('function draw()'), text.indexOf('function repaintSnapshot()'));
const noScope = draw.slice(draw.indexOf('if (!scope) {'), draw.indexOf('paint((skin?.notice'));
test('B3aR2 premier instantané réel SANS périmètre ⇒ demande initiale annulée avant tout retour', () => {
  assert.match(noScope, /rushDemand = false;/);
});
test('B3aR2 V2 sans périmètre ⇒ pas de mode Coup de feu orphelin (retour Live Floor)', () => {
  assert.match(noScope, /if \(skin && mode === 'rush'\) \{mode = 'floor';/);
});
test('B3aR2 périmètre encore inconnu (aucun instantané) ⇒ draw() sort AVANT toute annulation (demande conservée)', () => {
  assert.ok(draw.indexOf('if (!snapshot) return;') < draw.indexOf('rushDemand = false'));
});
test('B3aR2 hors présentation V2 ⇒ demande consommée, aucune ouverture automatique', () => {
  assert.match(draw, /if \(!\(skin && rights\.workPolicy === 1\)\) rushDemand = false;/);
});
test('B3aR2 reprise conservée : déverrouillage PIN repose la demande du mode courant', () => {
  assert.match(text, /rushDemand = mode === 'rush';\s+\/\/ déverrouillage PIN/);
});

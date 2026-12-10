'use strict';
// RM-CLAUDE-UI-01 — structure du panneau d'actions de l'éditeur Live Floor (aucune donnée réelle).
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const built = fs.readFileSync(path.join(root, 'rm-livefloor.js'), 'utf8');

test('rm-livefloor.js est bien généré depuis les sources', () => {
  execFileSync('python3', [path.join(root, 'scripts/live-floor/build.py'), '--check']);
});
test('toutes les actions de persistance restent présentes avec leurs identifiants', () => {
  for (const a of ['save', 'publish', 'reload', 'export', 'history']) assert.ok(built.includes('data-floor-action="' + a + '"'), a);
  for (const t of ['Publier', 'Enregistrer le brouillon', 'Recharger le brouillon serveur', 'Exporter la copie', 'Importer un brouillon', 'Historique des publications'])
    assert.ok(built.includes('<span>' + t + '</span>'), t);
  assert.ok(built.includes('id="floorImport"') && built.includes('id="eUndo"') && built.includes('id="eRedo"'));
});
test('Annuler/Rétablir : noms accessibles et gestionnaire robuste aux icônes', () => {
  assert.match(built, /id="eUndo"[^>]*aria-label="Annuler"/);
  assert.match(built, /id="eRedo"[^>]*aria-label="Rétablir"/);
  assert.ok(built.includes("t.closest('#eUndo')") && built.includes("t.closest('#eRedo')"));
});
test('la logique de désactivation et de confirmation est inchangée', () => {
  assert.ok(built.includes("!navigator.onLine || staleCatalog || s.conflict || s.dirty || s.busy || !s.ready || !s.version"));
  assert.ok(built.includes("window.confirm('Publier le brouillon enregistré v'"));
});

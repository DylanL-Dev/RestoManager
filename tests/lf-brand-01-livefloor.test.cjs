'use strict';
// LF-BRAND-01 : Live Floor porte le symbole LiveFloor du kit ; seul le dessin change.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
test('LF-BRAND-01: symbole officiel dans la barre Live Floor, décoratif, sans l’ancienne toque',()=>{
 const live=read('rm-livefloor.js');
 assert.ok(live.includes('<div class=\\"logo\\" aria-hidden=\\"true\\"><svg viewBox=\\"32 32 192 192\\"><path fill=\\"#F3F6F1\\" d=\\"M46 32H78A14 14'));
 assert.ok(live.includes('<circle fill=\\"#3DDC97\\" cx=\\"168\\" cy=\\"88\\" r=\\"56\\"/>'));
 assert.doesNotMatch(live,/13\.87A4/);
});
test('LF-BRAND-01: le fichier livré correspond à ses sources',()=>{
 const run=spawnSync('python3',['scripts/live-floor/build.py','--check'],{cwd:root,encoding:'utf8'});assert.equal(run.status,0,run.stderr);
});

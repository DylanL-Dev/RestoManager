'use strict';
// LF-LEGAL-02 : les pages juridiques et la liste de publication officielle. Contrôle seul : la liste partagée n'est pas modifiée ici.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const LEGAL=['legal.html','mentions-legales.html','cgu.html','cgv.html','confidentialite.html','cookies.html','dpa.html','legal.css'];
const listed=JSON.parse(read('deployment/rm015-site-files.json'));
const references=file=>[...read(file).matchAll(/\b(?:href|src|srcset)="([^"#?:]+)(?:[?#][^"]*)?"/g)].map(m=>path.posix.normalize(path.posix.join(path.posix.dirname(file),m[1])));
test('LF-LEGAL-02 : les huit ressources entrent ensemble dans la publication officielle, jamais en partie',()=>{
 for(const file of LEGAL)assert.ok(fs.existsSync(path.join(root,file)),file);
 const present=LEGAL.filter(file=>listed.includes(file));
 assert.ok(present.length===0||present.length===LEGAL.length,'Liste incomplète, manquent : '+LEGAL.filter(file=>!present.includes(file)).join(', '));
});
test('LF-LEGAL-02 : avec ces huit ressources, aucun fichier ou lien des pages juridiques ne manque',()=>{
 const planned=new Set([...listed,...LEGAL]);assert.equal(new Set(listed).size,listed.length);
 for(const file of LEGAL.filter(name=>name.endsWith('.html')))assert.deepEqual(references(file).filter(target=>!planned.has(target)),[],file);
 for(const file of ['login.html','v3-connected.html','creator.html','reservation/index.html']){
  const legal=references(file).filter(target=>LEGAL.includes(target));assert.ok(legal.length>0,file);
  assert.deepEqual(legal.filter(target=>!planned.has(target)),[],file);
 }
});
test('LF-LEGAL-02 : un projet non contractuel ne peut pas partir en publication officielle',()=>{
 for(const file of LEGAL.filter(name=>name.endsWith('.html')&&listed.includes(name)))assert.doesNotMatch(read(file),/PROJET DEV NON CONTRACTUEL|class="pending"/,file+' : textes à valider par Dylan et par un juriste avant ajout');
});

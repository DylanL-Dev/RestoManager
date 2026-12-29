'use strict';
// LF-BRAND-01 (#394) : logo du kit du 29/12/2026, à l'octet près ; adresses et identité technique de l'application inchangées.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
const KIT={
 "apple-touch-icon.png": "0c6d8f69dca8148c1d5ddefe1449ebfa1d3813efafdf322c982c3ee40892829b",
 "favicon-32.png": "8335cdd1e2f672bb13b4601188310fc7fb1645c19ca4e63796dc0b3a069fc6f5",
 "favicon.svg": "1550d61a8816a4df30788663bc0fd355ea86d2ef722dc73b4f5842174e22b30c",
 "icon-192.png": "393202a8ed619bbeaacc06917e64a97b2783ab393063dac23481ba5cd5134535",
 "icon-512.png": "810e3b89224dedc4ae3cb63cbbbd6bc04eae7f2e3242fb86456ae5f848f1dbdf",
 "livefloor-horizontal-couleur-fond-clair.svg": "010fdffa49c6301fe0b90bacade5823a6e1e6721060a6fb59cf1582fbdfe79e9",
 "livefloor-horizontal-couleur-fond-sombre.svg": "2df8ad54eaecafbd0a7e23d390d386d380c7fdd26bf5f9e6e97a086059c58a22",
 "maskable-512.png": "66b780f7713e8a72090e287fdbbbd70568111e957f081b238eb172d8b58b0631"
};
test('LF-BRAND-01: les fichiers du kit sont exacts et aux bonnes dimensions',()=>{
 assert.deepEqual(fs.readdirSync(path.join(root,'asset/brand')).sort(),Object.keys(KIT));
 for(const [file,hash] of Object.entries(KIT)){
  const data=fs.readFileSync(path.join(root,'asset/brand',file));assert.equal(createHash('sha256').update(data).digest('hex'),hash,file);
  if(file.endsWith('.svg'))assert.doesNotMatch(data.toString(),/<script|href=|url\(/i,file);
  const size={'favicon-32.png':32,'apple-touch-icon.png':180,'icon-192.png':192,'icon-512.png':512,'maskable-512.png':512}[file];
  if(size)assert.deepEqual([data.readUInt32BE(16),data.readUInt32BE(20)],[size,size],file);
 }
});
test('LF-BRAND-01: manifest visuel seulement, installation existante préservée',()=>{
 const m=JSON.parse(read('manifest.json'));
 assert.deepEqual([m.id,m.start_url,m.scope,m.display,m.lang],['./','./v3-connected.html','./','standalone','fr']);
 assert.equal(m.short_name,'LiveFloor');assert.deepEqual(m.icons.map(i=>i.purpose),['any','any','maskable','any']);
 for(const icon of m.icons)assert.ok(fs.existsSync(path.join(root,icon.src)),icon.src);
 const old=JSON.parse(read('manifest.webmanifest'));assert.deepEqual([old.id,old.start_url,old.scope],['/RestoManager/','/RestoManager/?source=pwa','/RestoManager/']);
});
test('LF-BRAND-01: références livrées avec l’application, anciens fichiers conservés',()=>{
 const worker=read('sw.js'),site=JSON.parse(read('deployment/rm015-site-files.json')),login=read('login.html'),app=read('v3-connected.html');
 for(const file of [...Object.keys(KIT).map(f=>'asset/brand/'+f),'ui/brand/livefloor-brand.css'])assert.ok(site.includes(file),file);
 for(const url of [...app.matchAll(/(?:href|src)="((?:asset|ui)\/brand\/[^"]+)"/g)].map(m=>m[1]))assert.ok(worker.includes(JSON.stringify(url.split('?')[0])),'hors ligne : '+url);
 assert.match(worker,/const CACHE='[^']*-startup1-lfboot2-lfbrand1-/);
 for(const file of ['asset/img/restomanager-chef-white.svg','asset/img/logo.png','pwa-icon.svg','pwa-icon-192.png','pwa-icon-512.png'])assert.ok(fs.existsSync(path.join(root,file))&&site.includes(file),file);
 for(const page of [login,app])assert.doesNotMatch(page,/restomanager-chef|href="pwa-icon|img\/logo\.png/);
 // Le parcours de connexion ne bouge pas.
 for(const kept of ['id="login"','id="username"','id="password"','id="submit"','id="forgot"','id="environmentLabel"','href="inscription.html"','href="creator.html"','supabase-login.js?v=20261128-rmb4-staff-email-rm366-nav1','login-ui.js?v=20261125-rmsec04'])assert.ok(login.includes(kept),kept);
});

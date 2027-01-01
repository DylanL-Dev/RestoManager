'use strict';
// LF454 — chaque référence versionnée du lot est exacte : écrite telle quelle dans le précache, servie hors ligne
// depuis un cache neuf, et jamais remplacée par une version plus ancienne. Aucune liste recopiée : tout est relevé dans les sources.
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8'),LOT=/-lf454ux1(?:-lfexpressfocus1)?(?:-lf440future1)?(?:-lfcdfr2)?(?:-lfcdfr3)?$|(?:^|-)lf414desk5$|(?:^|-)lf454fs1(?:-lffiche1)?(?:-lfcdfr1)?$|-lffiche1(?:-lfcdfr1)?$/;
function graph(entry){
 const refs=new Set(),seen=new Set(),queue=[entry];
 while(queue.length){
  const file=queue.pop();if(seen.has(file))continue;seen.add(file);
  for(const [,ref] of read(file).matchAll(/["'`(]((?:\.{0,2}\/)?(?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|css)(?:\?v=[\w.-]+)?)["'`)]/g)){
   const [name,query]=ref.split('?'),base=/^\.{1,2}\//.test(name)?path.posix.dirname(file):'.';
   const target=[path.posix.join(base,name),path.posix.join(path.posix.dirname(file),name)].find(item=>!item.startsWith('..')&&fs.existsSync(path.join(root,item)));
   if(!target)continue;if(query&&LOT.test(query.slice(2)))refs.add(target+'?'+query);
   if(target!=='sw.js')queue.push(target);
  }
 }
 return [...refs].sort();
}
const refs=graph('v3-connected.html');
test('LF454 : le lot plein écran, et lui seul, porte lf454fs1 en plus de sa version précédente',()=>{
 const lot=[...new Set([...refs,...graph('employee-station.html')])].filter(ref=>/(?:^|[-=])lf454fs1(?:-lffiche1)?(?:-lfcdfr1)?$/.test(ref)).map(ref=>ref.replace(/^(?:.*\/)?/,'')).sort();
 assert.deepEqual(lot,['desk-connect.mjs?v=lf414desk5-lf454fs1','desk-entry.mjs?v=lf414desk5-lf454fs1','desk-view.mjs?v=lf414desk5-lf454fs1','desk.css?v=lf414desk5-lf454fs1','native-fullscreen.mjs?v=lf454fs1',
  'rm-employee-floor.mjs?v=rm384r2-lf405-claim1-lf366-policy1-lf440future1-lf454fs1-lffiche1','rm-employee-station.mjs?v=sess2-rm364-rm384r2-rm366-lock1-rmtv1-lf405-claim1-lf366-policy1-lfexpressfocus1-lf440future1-lf454fs1-lffiche1-lfcdfr1',
  'rm-livefloor-connection.mjs?v=2027.5-lf19-passage1-rm05c1-rm05b1-occ1-focus1-menualias1-lf382-rm384r2-roomsraccord2-lf405-claim1-lf366-policy1-lf454ux1-lf440future1-lf454fs1-lffiche1',
  'rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-lf405-claim1-lf366-policy1-lf454ux1-lf440future1-lf454fs1-lffiche1','rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-roomsraccord2-lf405-claim1-lf366-policy1-lf454ux1-lf440future1-lf454fs1-lffiche1']);
 assert.match(read('sw.js'),/const CACHE='[^']*-lf366resp1-lf440future1-lf454ux1-lf454fs1-lf391desk3-/);
});
test('LF-FICHE-01 : nouvelles références et références précédentes toutes conservées dans le précache',()=>{
 const worker=read('sw.js'),fresh=[...new Set([...refs,...graph('employee-station.html')])].filter(ref=>/-lffiche1(?:-lfcdfr1)?$/.test(ref));
 assert.deepEqual(fresh.map(ref=>ref.split('?')[0]).sort(),['rm-livefloor-connection.mjs','rm-livefloor.js','rm-livefloor.js','ui/employee/rm-employee-floor.mjs','ui/employee/rm-employee-station.mjs','ui/live-floor/lf-expected-panel.mjs']);
 for(const ref of fresh)for(const kept of [ref,ref.replace(/-lfcdfr1$/,''),ref.replace(/-lffiche1(?:-lfcdfr1)?$/,'')])assert.ok(worker.includes(JSON.stringify(kept)),kept);
 assert.match(worker,/const CACHE='[^']*-rmac7-lffiche1-/);
});
test('LF454 : les scripts de page corrigés portent la version du lot',()=>{
 for(const name of ['fusions','report-download','portal-photo','theme','app-release','public-booking','screens'])assert.equal(refs.filter(ref=>ref.replace(/^lfcdfr[23]\//,'').startsWith(`service-v3-${name}.js?`)).length,1,name);
 for(const file of new Set(refs.map(ref=>ref.split('?')[0]))){
  // Une seule URL par fichier depuis la page : deux versions chargeraient deux fois le même module.
  const urls=[...read('v3-connected.html').matchAll(/(?:src|href)="([^"]+)"/g)].map(m=>m[1]).filter(url=>url.split('?')[0]===file);assert.ok(urls.length<=1,file);
 }
});
for(const scope of ['/','/RestoManager/'])test('LF454 : cache neuf, hors ligne et sans repli ancien sous '+scope,async()=>{
 const origin='http://localhost',listeners=new Map(),stores=new Map();let offline=false,pending;
 const key=item=>new URL(typeof item==='string'?item:item.url,origin).href;
 const open=async name=>{if(!stores.has(name))stores.set(name,new Map());const store=stores.get(name);return {put:async(k,v)=>void store.set(key(k),v)}};
 const match=async(k,o)=>{for(const [name,store] of stores)if((!o?.cacheName||o.cacheName===name)&&store.has(key(k)))return store.get(key(k))};
 vm.runInNewContext(read('sw.js'),{URL,Response,caches:{open,match},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>listeners.set(n,f)},
  fetch:async item=>{if(offline)throw Error('offline');const url=new URL(key(item));assert.ok(fs.existsSync(path.join(root,url.pathname.slice(scope.length))),url.pathname);return {ok:true,source:url.href,clone(){return this}}}});
 listeners.get('install')({waitUntil:p=>{pending=p}});await pending;assert.equal(stores.size,1,'un seul cache neuf');offline=true;
 const current=[...stores.values()][0];
 const get=async url=>{listeners.get('fetch')({request:{url,method:'GET',mode:'cors'},respondWith:p=>{pending=p},waitUntil(){}});return pending};
 assert.ok(refs.length>=12,'relevé des sources');
 for(const ref of refs){
  const url=origin+scope+ref;assert.equal((await get(url)).source,url,ref+' absente du précache');
  // Version exacte retirée, ancienne version présente dans un autre cache et sous l'URL nue : refus, jamais l'ancienne.
  const kept=current.get(url),bare=url.split('?')[0],old=new Map([[bare,{old:true}]]);current.delete(url);stores.set('restomanager-shell-ancien',old);
  assert.equal((await get(url)).type,'error',ref+' servie depuis une ancienne version');current.set(url,kept);stores.delete('restomanager-shell-ancien');
 }
});

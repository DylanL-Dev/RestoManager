const test=require('node:test'); const assert=require('node:assert/strict'); const fs=require('node:fs'); const path=require('node:path'); const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const css='rm-coupdefeu.css?v=2027.4-minuit3-lfcontrast1-lfcftouch1';
function worker(origin,scope,hit=false){
 const listeners={},fetched=[],stored=[],names=[],lookups=[]; const exact={ok:true,tag:'exact'},old={ok:true,tag:'old'};
 const response={ok:true,clone(){return this}};
 vm.runInNewContext(read('sw.js'),{self:{registration:{scope:origin+scope},location:new URL(origin+scope),addEventListener(type,fn){listeners[type]=fn}},URL,Response,fetch:async(url)=>{if(typeof url==='string'){fetched.push(url);return response}throw Error('offline')},caches:{open:async(name)=>{names.push(name);return{put:async(url)=>stored.push(url)}},match:async(req)=>{lookups.push(req.url||req);return typeof req==='string'?old:hit?exact:undefined}}});
 return {listeners,fetched,stored,names,lookups,exact};
}
test('Coup de feu: nouvelle feuille CSS versionnée dans le shell et dans le cache DEV',async()=>{
 assert.ok(read('v3-connected.html').includes('href="'+css+'"'));
 for(const [origin,scope] of [['https://dev.livefloor.fr','/'],['https://restomanager-v3-supabase-integration.onrender.com','/'],['http://localhost','/RestoManager/']]){
  const w=worker(origin,scope);let pending;w.listeners.install({waitUntil(p){pending=p}});await pending;
  assert.ok(w.fetched.includes(scope+css));assert.ok(w.stored.includes(scope+css));assert.ok(w.names.every(n=>n.includes('-lfcontrast1-')&&n.includes('-lfcftouch1-')));
  // Onglet déjà ouvert : son ancienne adresse reste servie hors connexion.
  assert.ok(w.stored.includes(scope+css.replace(/-lfcftouch1$/,'')));
 }
});
test('Une version CSS exacte manquante ne récupère pas l’ancien style à faible contraste hors connexion',async()=>{
 for(const [origin,scope] of [['https://dev.livefloor.fr','/'],['http://localhost','/RestoManager/']]){
  const request={url:origin+scope+css,method:'GET',mode:'cors'};let pending;
  const w=worker(origin,scope);w.listeners.fetch({request,respondWith(p){pending=p}});assert.equal((await pending).type,'error');assert.ok(w.lookups.every(url=>url.includes('?v=')));
  const cached=worker(origin,scope,true);cached.listeners.fetch({request,respondWith(p){pending=p}});assert.equal(await pending,cached.exact);
 }
});

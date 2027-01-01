'use strict';
// #173 lot 5 — raccord de la carte du jour, éteint. Gestion : v3-connected-auth.js. Page client : reservation/menu-start.mjs.
// Le comportement dans les vraies pages est prouvé par tests/browser/rm-daily-menu-raccord.cjs et rm-daily-menu-public.cjs.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8'),load=f=>import(pathToFileURL(path.join(root,f)).href);
const DEV=['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com'];
const FLAG=/^const RM173_DAILY_MENU_RACCORD=(true|false);$/gm,MODULES=['daily-menu-host.mjs','daily-menu.mjs','daily-menu-model.mjs','daily-menu-icons.mjs','daily-menu.css'].map(f=>'ui/daily-menu/'+f+'?v='+(/host|css/.test(f)?'rm173-lot2c4':'rm173-lot2c3'));
const START='reservation/menu-start.mjs',PARTS=['menu.css','menu.mjs','menu-model.mjs'];

test('Gestion : un seul drapeau, constant et éteint ; origine, canal et rôle exacts avant tout chargement',()=>{
 const auth=read('v3-connected-auth.js');assert.deepEqual([...auth.matchAll(FLAG)].map(m=>m[1]),['false']);
 assert.equal(auth.split('ui/daily-menu/').length,2,'un seul point de chargement');assert.doesNotMatch(auth,/^import[^;]*daily-menu/m,'jamais chargé d’office');
 const at=auth.indexOf("import('./ui/daily-menu/daily-menu-host.mjs?v=rm173-lot2c4')"),from=auth.lastIndexOf('if(dailyMenuAllowed()){',at);assert.ok(at>0&&from>0&&at-from<250,'rien n’est chargé avant le contrôle complet');
 const origins=/const RM173_DAILY_MENU_ORIGINS=Object\.freeze\((\[[^\]]+\])\);/.exec(auth);assert.deepEqual(JSON.parse(origins[1].replaceAll("'",'"')),DEV);
 assert.doesNotMatch(auth,/service_role/);
});
// Le bloc du menu, tel qu'il est livré, exécuté avec une page, une horloge et un client Auth pilotés. Seul le drapeau change.
const ME=Object.freeze({userId:'u1',restaurantId:'r1',role:'fb_admin'}),SID='11111111-1111-4111-8111-111111111111',SID2='22222222-2222-4222-8222-222222222222';
const token=(claims,n=1)=>['e30',Buffer.from(JSON.stringify({n,name:'Zoé Éclair ✓',...claims})).toString('base64url'),'s'].join('.');
const signed=(id='u1',session_id=SID,n=1,exp=Math.floor(Date.now()/1000)+3600,o={})=>({user:{id},access_token:token({sub:id,session_id,exp},n),expires_at:exp,...o});
// Chaque session qui n'est pas exactement celle du branchement, y compris quand son identité ne peut pas être prouvée.
const OTHERS=[['autre personne',signed('u2')],['aucune session',null],['même compte reconnecté',signed('u1',SID2)],['sans identifiant de session',{user:{id:'u1'},access_token:token({sub:'u1'})}],['identifiant de session invalide',signed('u1','x')],['jeton illisible',{user:{id:'u1'},access_token:'abc'}],['jeton absent',{user:{id:'u1'}}],['jeton d’une autre personne',{user:{id:'u1'},access_token:token({sub:'u2',session_id:SID})}]];
function wired({on=true,origin=DEV[0],channel='dev',connect=true}={}){
 const auth=read('v3-connected-auth.js'),from=auth.indexOf('const RM173_DAILY_MENU_RACCORD='),to=auth.indexOf('function setNotificationContext(');assert.ok(from>0&&to>from);
 const code=auth.slice(from,to).replace('RACCORD=false;','RACCORD='+on+';'),log=[],jobs=new Map();let now=5000,n=0;
 const heard=[],hear=target=>({addEventListener:(name,f,o)=>{const x={target,name,f};heard.push(x);o?.signal?.addEventListener('abort',()=>{const i=heard.indexOf(x);if(i>=0)heard.splice(i,1)})}});
 const w={RestoNotificationContext:ME,RestoReception:false,...hear('window')},page={session:signed(),hold:null,hidden:false,reads:0,veils:[],now:()=>now};
 // Ce que l'onglet lit sur place : la session rangée par le client Auth. Par défaut, celle du branchement.
 const storage={getItem:k=>{assert.equal(k,'cle-auth');page.reads++;if(page.stored instanceof Error)throw page.stored;return page.stored===undefined?JSON.stringify(signed()):page.stored}};
 const supabase={rpc:(name,args)=>{const c={name,args,headers:{}},q={setHeader(k,v){c.headers[k]=v;return q},abortSignal(x){c.signal=x;return q},then(yes,no){if(!c.signal?.aborted){log.push(['rpc',now]);page.sent=c}return Promise.resolve(page.reply).then(()=>c.signal?.aborted?{error:Error('annulé')}:{data:'ok'}).then(yes,no)}};return q},auth:{storageKey:'cle-auth',storage,getSession:async()=>{log.push(['session',now]);page.onSession?.();await page.hold;if(page.broken==='lancée')throw Error('réseau');return page.broken?{data:{session:null},error:Error('renouvellement écarté')}:{data:{session:page.session},error:null}}}};
 const api=new Function('window','document','location','supabase','performance','setTimeout','clearTimeout','atob',code+'\nreturn {rpc:dailyMenuRpc,open:openDailyMenu,watch:watchDailyMenu,verify:verifyDailyMenuSession,allowed:dailyMenuAllowed,ready:dailyMenuReady,connect:connectDailyMenu,recheck:scheduleDailyMenuRecheck,revoke:revokeDailyMenu}')
  (w,{get hidden(){return page.hidden},...hear('document'),querySelector:q=>q==='meta[name="restomanager-channel"]'?{content:channel}:null},{origin},supabase,{now:()=>now},(f,ms=0)=>{jobs.set(++n,{f,t:now+ms});return n},id=>jobs.delete(id),atob);
 const host={recheck:()=>{log.push(['recheck',now]);page.onRecheck?.()},revoke:()=>log.push(['purge',now]),veil:x=>{if(page.veils.at(-1)!==x)page.veils.push(x)}};page.host=host;if(connect)api.connect(host,ME,SID);
 const flush=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r))};
 return {...api,w,page,log,jobs,flush,heard,emit:(name,e={})=>{for(const x of heard.filter(x=>x.name===name))x.f(e)},count:k=>log.filter(x=>x[0]===k).length,async run(ms=0){const end=now+ms;for(;;){const next=[...jobs].sort((a,b)=>a[1].t-b[1].t)[0];if(!next||next[1].t>end)break;now=Math.max(now,next[1].t);jobs.delete(next[0]);next[1].f();await flush()}now=end}};
}
const REFUSED=[['drapeau éteint',{on:false}],['origine publique',{origin:'https://livefloor.fr'}],['origine ressemblante',{origin:DEV[0]+'.example.test'}],['sans HTTPS',{origin:'http://dev.livefloor.fr'}],['canal principal',{channel:'main'}]];
const CHANGED=[['Réception',w=>{w.RestoReception=true}],['rôle changé',w=>{w.RestoNotificationContext={...ME,role:'reception'}}],['autre personne',w=>{w.RestoNotificationContext={...ME,userId:'u2'}}],['autre établissement',w=>{w.RestoNotificationContext={...ME,restaurantId:'r2'}}],['contexte recréé à l’identique',w=>{w.RestoNotificationContext={...ME}}],['déconnexion',w=>{w.RestoNotificationContext=null}]];
test('Garde des formulaires : drapeau, menu branché, rôle, origine, canal et contexte exacts, sinon refus',()=>{
 const line=/const permittedMenu=([^;]+);/.exec(read('v3-connected-auth.js'))[1],form=(c='rmdm-quick',at='#manageDailyMenu')=>({classList:{contains:x=>x===c},closest:q=>q===at?{}:null}),pass=(p,f)=>Boolean(new Function('form','window','dailyMenuReady',`return (${line})`)(f,p.w,p.ready));
 assert.equal(pass(wired(),form()),true);assert.equal(pass(wired(),form('autre')),false);assert.equal(pass(wired(),form('rmdm-quick','#autre')),false);assert.equal(pass(wired(),null),false);
 for(const [why,o] of REFUSED){const p=wired(o);assert.equal(p.allowed(),false,why);assert.equal(pass(p,form()),false,why)}
 const alone=wired({connect:false});assert.equal(alone.allowed(),true);assert.equal(pass(alone,form()),false,'menu non branché');alone.connect(null,ME,SID);assert.equal(pass(alone,form()),false,'branchement refusé');
 for(const [why,change] of CHANGED){const p=wired();change(p.w);assert.equal(pass(p,form()),false,why)}
 for(const [why,change] of CHANGED.filter(([why])=>/Réception|rôle|déconnexion/.test(why))){const p=wired();change(p.w);assert.equal(p.allowed(),false,why+', avant chargement')}
});
test('Jeton renouvelé : rien ne part pendant le rappel Auth ; une seule vérification ensuite, après relecture de la session',async()=>{
 const p=wired();p.recheck();p.recheck();p.recheck();await p.flush();assert.deepEqual(p.log,[],'rappel Auth : ni session, ni appel');
 await p.run();assert.deepEqual(p.log.map(x=>x[0]),['session','recheck']);
 for(const [why,o] of REFUSED){const q=wired(o);q.recheck();await q.run(120000);assert.deepEqual(q.log,[],why)}
 const alone=wired({connect:false});alone.recheck();await alone.run(120000);assert.deepEqual(alone.log,[],'menu non branché');
});
test('Contexte de la page : tout changement annule la vérification en attente, avant même d’être annoncé',()=>{
 const body=/function setNotificationContext\(context\)\{([\s\S]*?)\n\}/.exec(read('v3-connected-auth.js'))[1];assert.ok(body.trimStart().startsWith('revokeDailyMenu();'));
 const p=wired();p.recheck();assert.equal(p.jobs.size,1);const order=[];
 new Function('document','window','Event','revokeDailyMenu','context',body)({getElementById:()=>null},{dispatchEvent:()=>order.push(['annonce',p.jobs.size])},class{},p.revoke,null);assert.deepEqual(order,[['annonce',0]]);
});
test('Interstice : tout changement entre le rappel et la vérification l’annule, avant comme pendant la relecture',async()=>{
 const cases=[...CHANGED.map(([why,f])=>[why,p=>f(p.w)]),['révocation Auth',p=>p.revoke()]];
 for(const [why,change] of cases){
  const before=wired();before.recheck();change(before);await before.run(120000);assert.deepEqual(before.log,[],why+', avant');
  const during=wired();let free;during.page.hold=new Promise(r=>{free=r});during.recheck();await during.run();assert.equal(during.count('session'),1);change(during);free();await during.flush();await during.run(120000);assert.equal(during.count('recheck'),0,why+', pendant');
 }
 for(const [why,set] of OTHERS){const p=wired();p.page.session=set;p.recheck();await p.run(120000);assert.equal(p.count('recheck'),0,why);assert.equal(p.count('purge'),1,why+' : menu effacé');assert.equal(p.ready(),false,why)}
});
test('Chaque appel du menu : session relue juste avant, jeton vérifié lié à l’appel, sinon aucun appel et menu effacé',async()=>{
 const ok=wired();assert.equal((await ok.rpc('rm_menu_staff_v1',{a:1})).data,'ok');assert.deepEqual(ok.log.map(x=>x[0]),['session','rpc']);assert.equal(ok.page.sent.headers.Authorization,'Bearer '+ok.page.session.access_token);assert.deepEqual(ok.page.sent.args,{a:1});
 ok.page.session=signed('u1',SID,2);await ok.rpc('rm_menu_staff_v1',{});assert.equal(ok.page.sent.headers.Authorization,'Bearer '+ok.page.session.access_token,'même session renouvelée : nouveau jeton');
 for(const [why,s] of OTHERS){const p=wired();p.page.session=s;await assert.rejects(p.rpc('rm_menu_staff_v1',{}),{code:'GONE'},why);assert.deepEqual(p.log.map(x=>x[0]),['session','purge'],why);await assert.rejects(p.rpc('rm_menu_staff_v1',{}),{code:'GONE'});assert.equal(p.count('session'),1,why+' : plus rien ensuite');assert.equal(p.w.RestoNotificationContext,ME,'contexte commun intact')}
 for(const [why,o] of REFUSED){const p=wired(o);await assert.rejects(p.rpc('x',{}),{code:'GONE'},why);assert.deepEqual(p.log,[],why)}
 for(const [why,change] of CHANGED){const p=wired();let free;p.page.hold=new Promise(r=>{free=r});const call=assert.rejects(p.rpc('x',{}),{code:'GONE'},why);change(p.w);free();await call;assert.equal(p.count('rpc'),0,why)}
 // Session illisible un instant : pas d'appel, mais la saisie reste. Le code dit que rien n'est parti.
 for(const broken of ['rendue','lancée']){const p=wired();p.page.broken=broken;await assert.rejects(p.rpc('x',{}),{code:'OFFLINE'});assert.deepEqual(p.log.map(x=>x[0]),['session']);assert.equal(p.ready(),true)}
 // Fermeture après la vérification, avant que le client n'envoie : l'appel est annulé.
 const late=wired();late.page.hold=Promise.resolve();await late.rpc('x',{});const signal=late.page.sent.signal;assert.equal(signal.aborted,false);late.revoke();assert.equal(signal.aborted,true);
});
test('Vérification après renouvellement : une seule lecture de session, réservée à l’appel de la même tâche',async()=>{
 const p=wired();let first;p.page.onRecheck=()=>{first=p.rpc('x',{})};p.recheck();await p.run();await first;assert.deepEqual(p.log.map(x=>x[0]),['session','recheck','rpc']);assert.equal(p.page.sent.headers.Authorization,'Bearer '+p.page.session.access_token);
 p.page.session=signed('u1',SID2);await assert.rejects(p.rpc('x',{}),{code:'GONE'},'le jeton n’est jamais gardé pour l’appel suivant');assert.equal(p.count('session'),2);assert.equal(p.count('rpc'),1);
 const q=wired();q.page.onRecheck=()=>{throw Error('panne')};q.recheck();await q.run();q.page.session=null;await assert.rejects(q.rpc('x',{}),{code:'GONE'},'effacé même en cas de panne');
});
test('Évènement Auth : même session gardée, même compte reconnecté ou session non prouvable refusés, sans rien demander à Auth',async()=>{
 const ok=wired();ok.verify(signed('u1',SID,9));assert.deepEqual(ok.log,[]);assert.equal(ok.ready(),true);for(const [why,s] of OTHERS){const p=wired();p.verify(s);assert.deepEqual(p.log.map(x=>x[0]),['purge'],why);assert.equal(p.ready(),false);p.verify(s);assert.equal(p.count('purge'),1)}
 const off=wired({connect:false});off.verify(null);assert.deepEqual(off.log,[]);
 const auth=read('v3-connected-auth.js'),from=auth.indexOf('onAuthStateChange?.('),body=auth.slice(from,auth.indexOf('\n });',from));assert.match(body,/verifyDailyMenuSession\(session\)/);assert.doesNotMatch(body,/getSession|\.rpc\(|await/);
 // Le vrai rappel livré, exécuté : pendant et juste après lui, aucune lecture de session, aucun appel ; seulement une vérification notée.
 const run=new Function('event','session','authUser','setNotificationContext','verifyDailyMenuSession','scheduleDailyMenuRecheck','dailyMenuHost',body.slice(body.indexOf('{')+1));
 const fire=async(event,session)=>{const p=wired(),left=[];run(event,session,{id:'u1'},x=>left.push(x),p.verify,p.recheck,{recheck:()=>p.rpc('x',{}).catch(()=>{}),revoke(){}});await p.flush();return [p.log.map(x=>x[0]),p.jobs.size,left]};
 assert.deepEqual(await fire('TOKEN_REFRESHED',signed('u1',SID,2)),[[],1,[]]);assert.deepEqual(await fire('SIGNED_IN',signed()),[[],0,[]]);assert.deepEqual(await fire('SIGNED_IN',signed('u1',SID2)),[['purge'],0,[]]);
 assert.deepEqual(await fire('TOKEN_REFRESHED',signed('u1',SID2)),[['purge'],0,[]]);assert.deepEqual(await fire('SIGNED_OUT',null),[[],0,[null]]);assert.deepEqual(await fire('SIGNED_IN',signed('u2')),[[],0,[null]]);
});
test('Ouverture : la session est capturée avant d’afficher la rubrique ; non prouvable, rien n’apparaît',async()=>{
 const make=()=>{const seen=[];return [seen,o=>{seen.push(o);return {recheck(){},revoke(){},veil(){}}}]};
 {const p=wired({connect:false}),[seen,connect]=make();await p.open(connect,ME);assert.equal(seen.length,1);assert.deepEqual(seen[0].identity,{restaurantId:'r1',userId:'u1'});assert.equal(seen[0].enabled,true);assert.equal(p.ready(),true);await seen[0].rpc('x',{});assert.equal(p.count('rpc'),1);p.verify(signed('u1',SID2));assert.equal(p.ready(),false)}
 // Rien n'a encore été lu : une autre session valable du même compte devient simplement celle du branchement.
 for(const [why,s] of OTHERS){const p=wired({connect:false}),[seen,connect]=make(),same=why==='même compte reconnecté';p.page.session=s;if(same)p.page.stored=JSON.stringify(s);await p.open(connect,ME);assert.equal(seen.length,same?1:0,why);if(same){p.verify(signed('u1',SID));assert.equal(p.ready(),false)}}
 for(const [why,change] of CHANGED){const p=wired({connect:false}),[seen,connect]=make();let free;p.page.hold=new Promise(r=>{free=r});const job=p.open(connect,ME);change(p.w);free();await job;assert.equal(seen.length,0,why)}
 const p=wired({connect:false}),[seen,connect]=make();p.page.broken='rendue';await p.open(connect,ME);assert.equal(seen.length,0);
});
test('Vérification en attente toujours libérée, même si l’écran n’était plus valable au moment de la faire',async()=>{
 const p=wired();p.recheck();p.w.RestoReception=true;await p.run();assert.deepEqual(p.log,[]);p.w.RestoReception=false;p.recheck();await p.run(120000);assert.equal(p.count('recheck'),1);
});
test('Renouvellements en chaîne : au plus une vérification par minute, et la dernière n’est jamais perdue',async()=>{
 // Horloge du poste en avance : chaque lecture de session renouvelle le jeton, donc relance le rappel.
 const p=wired();p.page.onSession=()=>p.recheck();p.page.onRecheck=()=>setImmediate(p.recheck);p.recheck();await p.run(299000);assert.equal(p.count('recheck'),5,JSON.stringify(p.log));
 const q=wired();q.recheck();await q.run(1000);q.recheck();await q.run(1000);assert.equal(q.count('recheck'),1);await q.run(60000);assert.equal(q.count('recheck'),2);await q.run(600000);assert.equal(q.count('recheck'),2);
 // Deux renouvellements simultanés : le client Auth écarte l'un des deux. La vérification est reportée, pas perdue.
 for(const broken of ['rendue','lancée']){
  const r=wired();r.page.broken=broken;r.recheck();await r.run();assert.equal(r.count('recheck'),0);r.page.broken=false;await r.run(60000);assert.equal(r.count('recheck'),1,'erreur '+broken);await r.run(600000);assert.equal(r.count('recheck'),1);
  const s=wired();s.page.broken=broken;s.recheck();await s.run();s.revoke();s.w.RestoNotificationContext=null;s.page.broken=false;await s.run(600000);assert.deepEqual(s.log.map(x=>x[0]),['session'],'révocation : plus de report');
 }
});
// ---------- R3 : aucun évènement Auth, aucune action ----------
const AGO=s=>Math.floor(Date.now()/1000)-s,stored=x=>x===null?null:JSON.stringify(x),GONE=[['autre personne',stored(signed('u2'))],['aucune session',null],['même compte reconnecté',stored(signed('u1',SID2))],['autre personne, expirée',stored(signed('u2',SID2,1,AGO(86400)))],['même compte reconnecté, expirée',stored(signed('u1',SID2,1,AGO(86400)))]];
const UNSURE=[['emplacement refusé',Error('accès refusé')],['contenu illisible','{coupé'],['contenu vide',''],['jeton illisible',stored({user:{id:'u1'},access_token:'abc'})],['sans identifiant de session',stored({user:{id:'u1'},access_token:token({sub:'u1'})})],['lecture différée',Promise.resolve('x')],
 // R4 : bonne personne et bonne session, mais validité passée ou impossible à établir.
 ['expirée depuis 24 h',stored(signed('u1',SID,1,AGO(86400)))],['expirée à l’instant',stored(signed('u1',SID,1,AGO(1)))],['jeton sans échéance',stored(signed('u1',SID,1,undefined,{access_token:token({sub:'u1',session_id:SID})}))],
 ['échéance du jeton en texte',stored(signed('u1',SID,1,String(AGO(-3600)),{expires_at:AGO(-3600)}))],['échéance rangée absente',stored(signed('u1',SID,1,undefined,{expires_at:undefined}))],['échéance rangée nulle',stored(signed('u1',SID,1,undefined,{expires_at:null}))],['échéance rangée en texte',stored(signed('u1',SID,1,undefined,{expires_at:String(AGO(-3600))}))],
 ['échéance rangée plus lointaine que celle du jeton',stored(signed('u1',SID,1,undefined,{expires_at:AGO(-7200)}))],['échéance rangée passée',stored(signed('u1',SID,1,undefined,{expires_at:AGO(60)}))]];
const watched=async(o={})=>{const p=wired({connect:false,...o});await p.open(()=>p.page.host,ME);p.log.length=0;p.page.reads=0;return p};
test('Réponse tardive : session échangée en silence pendant l’attente, rien n’en sort et le menu est effacé, sans attendre la minuterie',async()=>{
 for(const [why,s] of GONE)for(const failed of [false,true]){
  const p=await watched();let free,fail;p.page.reply=new Promise((y,n)=>{free=y;fail=n});const call=assert.rejects(p.rpc('rm_menu_staff_v1',{}),{code:'GONE'},why);await p.flush();assert.equal(p.count('rpc'),1,'déjà partie, avec le bon jeton');
  p.page.stored=s;if(failed)fail(Error('coupure'));else free();await call;assert.equal(p.count('purge'),1,why);assert.equal(p.ready(),false);assert.equal(p.count('session'),1);assert.equal(p.jobs.size,0,'plus aucune minuterie')}
 {const p=await watched();let free;p.page.reply=new Promise(r=>{free=r});const call=p.rpc('x',{});await p.flush();p.page.stored=stored(signed('u1',SID,7));free();assert.equal((await call).data,'ok','même session renouvelée pendant l’attente');assert.equal(p.count('purge'),0)}
 // Preuve impossible à la réception : rien n'est lu, l'issue reste « à vérifier » (ni « refusée », ni « jamais partie »), et rien n'est détruit.
 for(const [why,s] of UNSURE){const p=await watched();let free;p.page.reply=new Promise(r=>{free=r});const call=assert.rejects(p.rpc('x',{}),{code:'NETWORK'},why);await p.flush();p.page.stored=s;free();await call;assert.equal(p.count('purge'),0,why);assert.equal(p.page.veils.at(-1),'unproven',why)}
 {const p=await watched();let free;p.page.reply=new Promise(r=>{free=r});const call=assert.rejects(p.rpc('x',{}),{code:'GONE'});await p.flush();p.w.RestoNotificationContext=null;free();await call}
 // Réponse d'un ancien branchement, alors qu'un nouveau est déjà en place pour la même session : elle ne sert plus à personne.
 {const p=await watched();let free;p.page.reply=new Promise(r=>{free=r});const call=assert.rejects(p.rpc('x',{}),{code:'GONE'});await p.flush();p.revoke();p.connect(p.page.host,ME,SID);free();await call;assert.equal(p.count('purge'),0);assert.equal(p.ready(),true)}
});
test('Page ouverte sans action ni évènement : session relue sur place en 30 s au plus, sans réseau ni renouvellement',async()=>{
 for(const [why,s] of GONE){const p=await watched();p.page.stored=s;await p.run(30000);assert.deepEqual(p.log.map(x=>x[0]),['purge'],why);const n=p.page.reads;await p.run(600000);assert.equal(p.page.reads,n,'arrêt après effacement');assert.equal(p.heard.length,0,'plus aucune écoute')}
 const p=await watched();p.page.veils.length=0;await p.run(600000);assert.deepEqual(p.log,[],'même session : ni Auth, ni appel');assert.ok(p.page.reads>=20&&p.page.reads<=30,'lectures en dix minutes : '+p.page.reads);assert.ok(p.page.veils.every(x=>x===''));assert.equal(p.jobs.size,1);
 for(let i=0;i<50;i++)p.emit('focus');assert.equal(p.jobs.size,1,'une seule minuterie, même après cinquante retours');assert.deepEqual(p.log,[]);
});
test('Onglet caché : aucune lecture périodique ; au retour, relecture immédiate avant de remontrer',async()=>{
 for(const back of ['visibilitychange','pageshow'])for(const [why,s] of [['même session',undefined],...GONE]){
  const p=await watched();if(back==='pageshow')p.emit('pagehide');else{p.page.hidden=true;p.emit('visibilitychange')}assert.equal(p.page.veils.at(-1),'hidden');p.page.reads=0;await p.run(900000);assert.equal(p.page.reads,0,'caché');
  p.page.stored=s;p.page.hidden=false;const seen=p.page.veils.length;p.emit(back);// Tout est décidé dans la même tâche, avant que le navigateur ne dessine.
  if(s===undefined){assert.deepEqual(p.page.veils.slice(seen),['']);assert.deepEqual(p.log,[]);assert.equal(p.jobs.size,1)}else{assert.deepEqual(p.log.map(x=>x[0]),['purge'],why);assert.deepEqual(p.page.veils.slice(seen),[],'jamais remontré')}}
});
test('Autre onglet : un changement de la session est vu tout de suite, même caché ; les autres réglages sont ignorés',async()=>{
 for(const key of ['cle-auth',null]){const p=await watched();p.page.stored=null;p.emit('storage',{key});assert.deepEqual(p.log.map(x=>x[0]),['purge'])}
 {const p=await watched();p.page.hidden=true;p.emit('visibilitychange');p.page.stored=null;p.emit('storage',{key:'cle-auth'});assert.deepEqual(p.log.map(x=>x[0]),['purge'])}
 const p=await watched();p.page.reads=0;p.emit('storage',{key:'theme'});assert.equal(p.page.reads,0);p.emit('focus');assert.equal(p.page.reads,1);
});
test('Preuve impossible : menu voilé et aucun appel, rien n’est détruit ; rendu à la même session seulement',async()=>{
 for(const [why,s] of UNSURE){
  const p=await watched();p.page.stored=s;await p.run(30000);assert.equal(p.page.veils.at(-1),'unproven',why);assert.deepEqual(p.log,[],why);await assert.rejects(p.rpc('x',{}),{code:'OFFLINE'},why);assert.deepEqual(p.log,[],'ni Auth ni appel');
  p.page.stored=undefined;await p.run(30000);assert.equal(p.page.veils.at(-1),'',why+' : retour');assert.equal((await p.rpc('x',{})).data,'ok');
  p.page.stored=s;p.emit('focus');const n=p.page.veils.length;p.page.stored=stored(signed('u1',SID2));await p.run(30000);assert.equal(p.count('purge'),1,why);assert.deepEqual(p.page.veils.slice(n),[],'aucune réapparition')}
 for(const [why,s] of [...GONE,...UNSURE]){const p=wired({connect:false});p.page.stored=s;let n=0;await p.open(()=>{n++;return p.page.host},ME);assert.equal(n,0,'ouverture : '+why)}
});
test('Jeton renouvelé pour la même session expirée : rendu aussitôt, hors du rappel Auth ; caché, rien n’est lu',async()=>{
 const p=await watched();p.page.stored=stored(signed('u1',SID,1,AGO(86400)));p.emit('focus');assert.equal(p.page.veils.at(-1),'unproven');
 // Vérification du compte déjà faite il y a moins d'une minute : la reprise ne doit pas l'attendre, ni en demander une de plus.
 p.page.stored=undefined;await p.run(0);p.recheck();await p.run(0);const calls=p.count('recheck');p.page.stored=stored(signed('u1',SID,1,AGO(5)));p.emit('focus');assert.equal(p.page.veils.at(-1),'unproven');
 p.page.stored=stored(signed('u1',SID,2));const reads=p.page.reads;p.recheck();assert.equal(p.page.reads,reads,'rien pendant le rappel');assert.equal(p.page.veils.at(-1),'unproven');await p.run(0);assert.equal(p.page.veils.at(-1),'');assert.equal(p.count('recheck'),calls);assert.equal(p.count('rpc'),0);assert.equal(p.count('purge'),0);
 p.page.hidden=true;p.emit('visibilitychange');p.page.reads=0;p.recheck();await p.run(0);assert.equal(p.page.reads,0,'caché');
});
test('Éteint ou refusé : ni minuterie, ni écoute, ni lecture de la session',async()=>{
 for(const [why,o] of REFUSED){const p=wired({connect:false,...o});let n=0;await p.open(()=>{n++;return p.page.host},ME);p.watch();await p.run(600000);assert.deepEqual([n,p.heard.length,p.jobs.size,p.page.reads,p.log.length,p.page.veils.length],[0,0,0,0,0,0],why)}
});
test('Lecture Auth lente ou bloquée : une seule à la fois, délai borné, aucun appel ne part après coup',async()=>{
 const p=await watched();let free;p.page.hold=new Promise(r=>{free=r});const calls=[1,2,3].map(()=>assert.rejects(p.rpc('x',{}),{code:'OFFLINE'}));await p.flush();assert.equal(p.count('session'),1,'trois appels, une lecture');await p.run(10000);await Promise.all(calls);assert.equal(p.ready(),true,'rien n’est détruit');
 free();await p.flush();assert.equal(p.count('rpc'),0,'résultat tardif ignoré');p.page.hold=null;assert.equal((await p.rpc('x',{})).data,'ok');assert.equal(p.count('session'),2);
 // Session échangée pendant cette lecture : le témoin local le voit avant l'envoi, même si la lecture rend encore l'ancienne.
 const q=await watched();q.page.hold=new Promise(r=>{free=r});const call=assert.rejects(q.rpc('x',{}),{code:'GONE'});await q.flush();q.page.stored=stored(signed('u2'));free();await call;assert.equal(q.count('rpc'),0);assert.equal(q.count('purge'),1);
});
test('Gestion : aucune commande ni variable d’adresse ne peut allumer le menu',()=>{
 const auth=read('v3-connected-auth.js');for(const line of auth.split('\n').filter(l=>/RM173|dailyMenu/i.test(l)))assert.doesNotMatch(line,/localStorage|sessionStorage|URLSearchParams|location\.(?:search|hash)|window\.Resto\w*Menu/,line);
});
test('Cache réuni avec #465 : chaque marqueur une seule fois, chaque suffixe daté sans repli, anciennes adresses conservées',async()=>{
 const worker=read('sw.js'),html=read('v3-connected.html'),name=/^const CACHE='([^']+)';$/m.exec(worker)[1];
 for(const mark of ['rm173off2','lf366resp1','lffiche1','lfcontrast1','lfcftouch1'])assert.equal(name.split('-').filter(x=>x===mark).length,1,mark);
 const css=/rm-coupdefeu\.css\?v=[\w.-]+/.exec(html)[0],floor=/rm-livefloor\.js\?v=[\w.-]+/.exec(read('rm-livefloor-connection.mjs'))[0],auth=/(?:lfcdfr2\/)?v3-connected-auth\.js\?v=[\w.-]+/.exec(html)[0];
 assert.match(css,/-lfcontrast1-lfcftouch1$/);assert.match(floor,/-lf454fs1-lffiche1$/);assert.match(auth,/-lf366resp1-rm173off2-lfcdfr2$/);
 // Raccord LF-CDF-01 : l'auth #467 (…-rm173off2) est conservée telle quelle comme alias, la nouvelle porte -lfcdfr2.
 const a467=auth.replace(/^lfcdfr2\//,'').replace(/-lfcdfr2$/,''),dated=[css,floor,auth,a467],kept=[...[css,floor,a467].map(x=>x.replace(/-(?:lfcftouch1|lffiche1|rm173off2)$/,'')),a467.replace(/off2$/,'off1')];for(const f of [...dated,...kept])assert.equal(worker.split(JSON.stringify(f)).length,2,f);
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost',on=new Map();let pending;const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  // Hors ligne, adresse datée absente du cache, ancienne version sans date présente : une erreur, jamais l'ancien fichier.
  vm.runInNewContext(worker,{URL,Response,caches:{open:async()=>({put(){}}),match:async k=>key(k).includes('?')?undefined:{old:true}},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>on.set(n,f)},fetch:async()=>{throw Error('offline')}});
  for(const f of [...dated,...kept]){on.get('fetch')({request:{url:origin+scope+f,method:'GET',mode:'cors'},respondWith:p=>{pending=p}});assert.equal((await pending).type,'error',f)}
 }
});
test('Cache : nouvelle version unique, anciennes versions rm173off1 et lf366resp1 conservées, jamais de repli sur un vieux fichier',async()=>{
 const html=read('v3-connected.html'),worker=read('sw.js'),refs=[...html.matchAll(/(?:lfcdfr2\/)?v3-connected-auth\.js\?v=[\w.-]+/g)].map(m=>m[0]);
 assert.equal(refs.length,2);assert.equal(new Set(refs).size,1);assert.match(refs[0],/-lfrecmentions1-lf366resp1-rm173off2-lfcdfr2$/);const r467=refs[0].replace(/^lfcdfr2\//,'').replace(/-lfcdfr2$/,''),olds=[r467,r467.replace(/off2$/,'off1'),r467.replace(/-rm173off2$/,'')];
 assert.match(worker,/const CACHE='[^']*-rm173off2-/);assert.doesNotMatch(/const CACHE='[^']*'/.exec(worker)[0],/rm173off1/,'le cache déjà publié n’est pas réécrit');
 for(const scope of ['/','/RestoManager/']){
  const origin='http://localhost',on=new Map(),store=new Map();let offline=false,pending;const key=x=>new URL(typeof x==='string'?x:x.url,origin).href;
  vm.runInNewContext(worker,{URL,Response,caches:{open:async()=>({put:async(k,v)=>store.set(key(k),v)}),match:async(k,o)=>o?.cacheName?store.get(key(k)):key(k).includes('?')?undefined:{old:true}},self:{location:new URL(origin),registration:{scope:origin+scope},addEventListener:(n,f)=>on.set(n,f)},fetch:async u=>{if(offline)throw Error('offline');return {ok:true,source:key(u)}}});
  on.get('install')({waitUntil:p=>{pending=p}});await pending;
  const get=async u=>{pending=undefined;on.get('fetch')({request:{url:u,method:'GET',mode:'cors'},respondWith:p=>{pending=p}});return pending?await pending:null};
  const menu=[...store.keys()].filter(u=>u.includes('daily-menu')),lit=read('v3-connected-auth.js').includes('const RM173_DAILY_MENU_RACCORD=true;');
  assert.deepEqual(menu.sort(),lit?MODULES.map(f=>origin+scope+f).sort():[],'éteint : rien du menu n’est téléchargé ; allumé : les cinq fichiers exacts');
  offline=true;for(const f of [refs[0],...olds]){const u=origin+scope+f;assert.equal((await get(u)).source,u,f);store.delete(u);assert.equal((await get(u)).type,'error',f)}
  for(const f of MODULES)if(!lit)assert.equal((await get(origin+scope+f)).type,'error','pas de version non datée : '+f);
  for(const f of ['live.html','menu-start.mjs?v=x','menu.mjs?v=x','menu.css'])assert.equal(await get(origin+scope+'reservation/'+f),null,'portail client hors du cache : '+f);
 }
});
test('Page client : une seule ligne ajoutée, après la réservation, et rien d’autre du menu',()=>{
 const html=read('reservation/live.html');assert.equal(html.split('menu').length,2);
 assert.match(html,/src="live\.mjs\?v=20261130-rm015-2027b-lfdevorigin1"><\/script>\n  <script type="module" src="menu-start\.mjs\?v=rm173off1"><\/script>\n<\/head>/);
 assert.doesNotMatch(read('reservation/runtime.json')+read('reservation/environment.mjs')+read('reservation/live.mjs'),/menu/i,'configuration et réservation RM-015 inchangées');
});
// Page factice : le moindre accès fait échouer l'essai.
const sealed=origin=>new Proxy({location:{origin,href:origin+'/reservation/live.html?restaurant=resto-fictif'}},{get:(t,k)=>{if(k in t)return t[k];throw Error('accès interdit : '+String(k))}});
test('Page client éteinte : ni lecture de la page, ni chargement, ni requête, même sur l’origine DEV',async()=>{
 const {DAILY_MENU,startMenu}=await load(START);assert.ok(Object.isFrozen(DAILY_MENU)&&Object.isFrozen(DAILY_MENU.pages));assert.deepEqual(JSON.parse(JSON.stringify(DAILY_MENU)),{enabled:false,endpoint:null,allowedOrigin:null,pages:DEV});
 const no=()=>{throw Error('chargement interdit')};for(const origin of [...DEV,'https://livefloor.fr'])assert.equal(await startMenu(DAILY_MENU,sealed(origin),no),null);
 const on={enabled:true,endpoint:'https://menu.example.test/menu',allowedOrigin:'https://menu.example.test',pages:DEV};
 for(const [why,config,origin] of [['autre origine',on,'https://livefloor.fr'],['origine ressemblante',on,DEV[0]+'.example.test'],['sans HTTPS',on,'http://dev.livefloor.fr'],['sans adresse',{...on,endpoint:null},DEV[0]],['sans origine autorisée',{...on,allowedOrigin:null},DEV[0]],['drapeau non booléen',{...on,enabled:'true'},DEV[0]]])assert.equal(await startMenu(config,sealed(origin),no),null,why);
});
test('Page client : pas d’adresse, de secret ni de jeton dans le démarreur ; le menu n’est chargé que par lui',()=>{
 const s=read(START);assert.doesNotMatch(s,/supabase\.co|service_role|apikey|authorization|turnstile|localStorage|sessionStorage|location\.(?:search|hash)|runtime\.json/i);assert.doesNotMatch(s,/^import /m);
 for(const f of ['reservation/live.mjs','reservation/portal.js','reservation/index.html','v3-connected.html','sw.js'])assert.doesNotMatch(read(f),/menu-start|startDailyMenu|menu-model/,f);
});
test('Listes de publication : le démarreur éteint seulement ; allumer exige aussi les trois fichiers du menu',()=>{
 const connected=require('../scripts/public-connected-assets.cjs').reservation,site=JSON.parse(read('deployment/rm015-site-files.json')),lit=/enabled:true/.test(read(START));
 assert.ok(connected.includes('menu-start.mjs')&&site.includes(START));for(const f of PARTS){assert.equal(connected.includes(f),lit,f);assert.equal(site.includes('reservation/'+f),lit,f)}
 assert.equal(site.some(f=>f.startsWith('ui/daily-menu/')),false);
});
test('Minuit : même contenu et même empreinte, mais « aujourd’hui » ne survit pas au changement de jour',async()=>{
 const {createReader,groups,heading}=await load('reservation/menu-model.mjs');
 // Service de nuit ouvert jusqu'à 2 h : la base renvoie les mêmes services, donc la même empreinte, avant et après minuit à Paris.
 const midnight=Date.parse('2027-01-14T23:00:00Z'),until='2027-01-15T01:00:00.000Z',items=[{kind:'main',name:'Lieu noir',desc:'',priceCents:1850,allergens:null,soldOut:false}],services=[{date:'2027-01-14',service:'dinner',until,items}];
 for(const [early,lag] of [[20000,0],[50000,40],[54950,100],[500,1200]]){ // avance sur minuit, puis durée de chaque réponse
  let now=midnight-early,n=0,title=null;const jobs=new Map(),seen=[],known=[];const flush=async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r))};
  const timer=(f,ms)=>{jobs.set(++n,{f,t:now+Math.max(0,ms)});return n};
  const reader=createReader({url:'https://api.example.test/menu',restaurant:'resto-fictif',random:()=>0,mono:()=>now,wall:()=>now,setTimer:timer,clearTimer:id=>jobs.delete(id),
   fetcher:url=>new Promise(ok=>{const asked=new URL(url).searchParams.get('known');known.push([now,asked]);timer(()=>{
    const t=now,end=t<midnight?midnight:Date.parse(until),base={schema:1,serverTime:new Date(t).toISOString(),validUntil:new Date(end).toISOString(),ttl:60,revision:'a'.repeat(64)},body=JSON.stringify(asked?{...base,unchanged:true}:{...base,services});
    timer(()=>ok({status:200,ok:true,headers:new Headers(),text:async()=>body}),lag)},lag)}),
   show:(list,at)=>{title=heading(groups(list),at).title;seen.push([now,title])},hide:()=>{title=null}});
  reader.open();
  for(const end=midnight+180000;;){await flush();const next=[...jobs].sort((a,b)=>a[1].t-b[1].t)[0];if(!next||next[1].t>end)break;now=Math.max(now,next[1].t);jobs.delete(next[0]);next[1].f();await flush();if(now>midnight)assert.notEqual(title,'Au menu aujourd’hui',`avance ${early} : ${now-midnight} ms après minuit`)}
  assert.equal(title,'Au menu ce soir',`avance ${early}`);assert.ok(seen.some(([t,x])=>t>=midnight&&x==='Au menu ce soir'));reader.close('left');
 }
});
// Une adresse déjà publiée garde son contenu : changer un de ces fichiers demande une nouvelle version, partout où il est nommé.
const FROZEN={'ui/daily-menu/daily-menu.mjs?v=rm173-lot2c3':'08746f52651056d6162fab0e9f0ad0126758797b55620b8b077d041f2c5386b1','ui/daily-menu/daily-menu-model.mjs?v=rm173-lot2c3':'e0667d2585e7bc2eb4b2e1caff98b8b7fb4d7588d4e89923d9c69dd3d9bfc584','ui/daily-menu/daily-menu-icons.mjs?v=rm173-lot2c3':'4fc0d44834042e0351bfe36a23e05cce8fd2e75216ffc3569a2ff5c85bbd8070',
 'ui/daily-menu/daily-menu-host.mjs?v=rm173-lot2c4':'29f73efb306a67e708de9436dec471d4c5a7150807b4fddc68e127085dff18b6','ui/daily-menu/daily-menu.css?v=rm173-lot2c4':'980d5896d696e1e8eca7d057835c0782416a0b6986fcc50f90bbf47e9c72a40d','reservation/menu-start.mjs?v=rm173off1':'cff3a3762b3eba03caa50c67ff98014bbeedfe17e2a204bdda05f7b873c3b0a6'};
test('Versions : chaque adresse du menu garde le contenu publié sous ce nom, et aucune autre n’est demandée',()=>{
 const sha=f=>require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex');
 for(const [url,hash] of Object.entries(FROZEN))assert.equal(sha(url.split('?')[0]),hash,url+' : contenu modifié sans nouvelle version');
 const asked=new Set(),from=(file,re,dir)=>{for(const [,x] of read(file).matchAll(re))asked.add(path.posix.join(dir,x))};
 from('v3-connected-auth.js',/'(\.\/ui\/daily-menu\/[^']+\?v=[^']+)'/g,'.');from('reservation/live.html',/"(menu-start\.mjs\?v=[^"]+)"/g,'reservation');
 for(const f of fs.readdirSync(path.join(root,'ui/daily-menu')).filter(f=>f.endsWith('.mjs')))from('ui/daily-menu/'+f,/'(\.\/daily-menu[^']+\?v=[^']+)'/g,'ui/daily-menu');
 assert.deepEqual([...asked].sort(),Object.keys(FROZEN).sort());
});

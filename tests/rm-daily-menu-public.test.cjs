'use strict';
// #173 lot 3 — lecture QR : horloge du menu et lecteur dédié. Horloge et réseau d'essai, aucune base ici.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),DIR=process.env.RM_MENU_PUBLIC_DIR,at=file=>DIR?path.join(DIR,path.basename(file)):path.join(root,file);
const MODEL=at('reservation/menu-model.mjs'),PAGE=at('reservation/menu.mjs'),READER=at('supabase/proposals/rm-daily-menu/reader/rm-menu-reader.mjs');
const load=file=>import(pathToFileURL(file).href),R1='a'.repeat(64),R2='b'.repeat(64);
const item=(o={})=>({kind:'main',name:'Lieu noir',desc:'',priceCents:1850,allergens:['fish'],soldOut:false,...o});
const service=(o={})=>({date:'2027-01-14',service:'lunch',until:'2027-01-14T15:00:00.000Z',items:[item()],...o});
const menu=(o={})=>({schema:1,serverTime:'2027-01-14T11:10:00.000Z',validUntil:'2027-01-14T15:00:00.000Z',ttl:60,revision:R1,services:[service()],...o});
const same=(o={})=>{const {services,...x}=menu(o);return {...x,unchanged:true}};
const reply=(body,status=200,headers={})=>({ok:status===200,status,headers:new Headers(headers),text:async()=>typeof body==='string'?body:JSON.stringify(body)});

// Horloge d'essai : monotone et murale séparées, pour imiter la veille et une heure de téléphone fausse.
async function bench(answer,{random=()=>0,deaf=false}={}){
 const {createReader}=await load(MODEL);let m=0,w=1e12,n=0;const jobs=new Map(),calls=[],log=[];
 const flush=async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r))};
 const reader=createReader({url:'https://api.example.test/menu',restaurant:'resto-fictif',random,mono:()=>m,wall:()=>w,
  setTimer:(f,ms)=>{jobs.set(++n,{f,t:m+Math.max(0,ms)});return n},clearTimer:id=>jobs.delete(id),
  fetcher:(url,o)=>{const c={url:new URL(url),o,t:m};calls.push(c);return new Promise((ok,ko)=>{if(!deaf)o.signal.addEventListener('abort',()=>ko(new DOMException('x','AbortError')));Promise.resolve(answer(c,calls.length)).then(ok,ko)})},
  show:(services,x)=>log.push({t:m,show:services[0].items[0].name,x}),hide:why=>log.push({t:m,hide:why})});
 const run=async ms=>{const end=m+ms;for(;;){await flush();const next=[...jobs].sort((a,b)=>a[1].t-b[1].t)[0];if(!next||next[1].t>end)break;const d=next[1].t-m;m+=d;w+=d;jobs.delete(next[0]);next[1].f()}w+=end-m;m=end;await flush()};
 return {reader,calls,log,run,flush,jobs,shift:ms=>{w+=ms},never:()=>new Promise(()=>{}),get shown(){let s=false;for(const x of log)s='show' in x;return s}};
}
const last=b=>b.log.at(-1);

test('Lecture stricte : tout champ manquant, en trop ou faux est refusé',async()=>{
 const {parseMenu}=await load(MODEL);assert.equal(parseMenu(menu()).lifetime,13800000);assert.deepEqual(parseMenu(menu({services:[]})).services,[]);assert.equal(parseMenu(same()).unchanged,true);
 const bad=[null,[],menu({schema:2}),menu({ttl:61}),menu({ttl:0}),menu({ttl:'60'}),menu({revision:'x'}),menu({extra:1}),menu({validUntil:'demain'}),menu({validUntil:menu().serverTime}),menu({services:null}),{...same(),unchanged:false},{...same(),services:[]},
  menu({services:[service(),service()]}),menu({services:[service({service:'brunch'})]}),menu({services:[service({date:'14/01/2027'})]}),menu({services:[service({items:[]})]}),menu({services:[service({restaurantId:'x'})]}),
  ...[{id:'x'},{kind:'drink'},{name:''},{name:7},{desc:null},{priceCents:-1},{priceCents:1.5},{allergens:['poison']},{allergens:['fish','fish']},{soldOut:'non'}].map(o=>menu({services:[service({items:[item(o)]})]})),(({validUntil,...x})=>x)(menu())];
 for(const x of bad)assert.throws(()=>parseMenu(x),undefined,JSON.stringify(x));
});
test('Textes : midi, soir, les deux, lendemain après minuit, plat épuisé, prix et allergènes',async()=>{
 const {groups,heading,price,allergenText}=await load(MODEL),dinner=service({service:'dinner',until:'2027-01-14T22:00:00.000Z'});
 const one=groups([service({items:[item({kind:'starter'}),item(),item({soldOut:true})]})]);assert.equal(heading(one,'2027-01-14T11:10:00Z').tease,'Ce midi : 1 entrée, 1 plat');assert.equal(heading(one,'2027-01-14T11:10:00Z').title,'Au menu aujourd’hui');assert.equal(one[0].when,'Ce midi, jeudi 14 janvier');assert.equal(one[0].out,'ce midi');
 const both=groups([service(),dinner]);assert.equal(both.length,1);assert.equal(both[0].label,'Ce midi et ce soir');assert.equal(both[0].out,'aujourd’hui');
 const two=groups([service(),{...dinner,items:[item({name:'Agneau'})]}]);assert.deepEqual(two.map(x=>x.label),['Ce midi','Ce soir']);assert.equal(heading(two,'2027-01-14T11:10:00Z').tease,'Ce midi et ce soir');
 assert.equal(heading(groups([dinner]),'2027-01-14T23:30:00Z').title,'Au menu ce soir','après minuit à Paris, le service de la veille reste « ce soir »');
 assert.equal(price(1850).replace(/\s/g,' '),'18,50 €');assert.equal(price(700).replace(/\s/g,' '),'7 €');assert.equal(price(null),'');
 assert.equal(allergenText(null),'Allergènes non renseignés : demandez à l’équipe');assert.equal(allergenText([]),'Aucun allergène déclaré');assert.equal(allergenText(['fish','milk']),'Contient : poissons, lait');
});
test('Requête : simple, sans identifiant, sans cache, sans jeton',async()=>{
 const b=await bench(()=>reply(menu()));b.reader.open();await b.flush();const c=b.calls[0];assert.deepEqual([...c.url.searchParams],[['restaurant','resto-fictif']]);
 assert.equal(c.o.method??'GET','GET');assert.equal(c.o.credentials,'omit');assert.equal(c.o.cache,'no-store');assert.equal(c.o.referrerPolicy,'no-referrer');assert.equal(c.o.redirect,'error');assert.equal(c.o.headers,undefined);assert.equal(b.shown,true);
});
test('Soixante secondes, comptées AVANT l’envoi : réponse lente comprise',async()=>{
 for(const slow of [0,3900]){let wait=slow;const b=await bench((c,n)=>n===1?new Promise(r=>b.later=()=>r(reply(menu({ttl:30})))):b.never());b.reader.open();await b.run(slow);b.later();await b.flush();assert.equal(b.shown,true);
  // « ttl » de 30 s : la borne tombe avant la relecture, on mesure donc bien l'horloge et pas l'échec d'un appel.
  await b.run(28999-wait);assert.equal(b.shown,true);await b.run(2);assert.equal(b.shown,false);const h=b.log.find(x=>x.hide);assert.equal(h.hide,'expired');assert.equal(h.t-b.calls[0].t,29000)}
});
test('Relecture entre 45 et 50 s, décalage jamais positif ; « inchangé » n’écrit rien et repart de SA requête',async()=>{
 for(const r of [0,.5,.999]){const b=await bench((c,n)=>reply(n===1?menu():same()),{random:()=>r});b.reader.open();await b.run(300000);
  for(let i=1;i<b.calls.length;i++){const d=b.calls[i].t-b.calls[i-1].t;assert.ok(d>=45000&&d<=50000,String(d));assert.equal(b.calls[i].url.searchParams.get('known'),R1)}
  assert.deepEqual(b.log.map(x=>x.show),['Lieu noir'],'un seul affichage')}
});
test('Nouveau contenu remplacé d’un coup ; « inchangé » pour une autre version refusé',async()=>{
 let b=await bench((c,n)=>reply(n===1?menu():menu({revision:R2,services:[service({items:[item({name:'Bavette'})]})]})));b.reader.open();await b.run(51000);assert.deepEqual(b.log.map(x=>x.show),['Lieu noir','Bavette']);
 b=await bench((c,n)=>reply(n===1?menu():same({revision:R2})));b.reader.open();await b.run(59500);assert.equal(b.shown,false);
 b=await bench(()=>reply(same()));b.reader.open();await b.run(1000);assert.equal(b.log.length,0,'jamais accepté sans contenu affiché');
});
test('Fin de service : retrait à la borne même si les 60 s courent, puis une relecture',async()=>{
 const b=await bench((c,n)=>reply(n===1?menu({validUntil:'2027-01-14T11:10:20.000Z'}):menu({services:[],validUntil:'2027-01-14T23:00:00.000Z'})),{random:()=>.5});b.reader.open();await b.run(20000);assert.equal(b.shown,false);assert.equal(last(b).t,20000);await b.run(5100);assert.equal(b.calls.length,2);
});
test('Rien à afficher : lectures rares, jamais plus de 5 min',async()=>{
 const b=await bench(()=>reply(menu({services:[]})),{random:()=>.5});b.reader.open();await b.run(900000);assert.equal(b.log.length,0);for(let i=1;i<b.calls.length;i++){const d=b.calls[i].t-b.calls[i-1].t;assert.ok(d>=240000&&d<=300000,String(d))}
});
test('Panne : un seul nouvel essai, retrait à temps, puis attentes croissantes ; retour seulement avec une lecture neuve',async()=>{
 for(const bad of [()=>Promise.reject(Error('coupé')),()=>reply('x',500),()=>reply('<html>'),()=>reply(menu({extra:1})),b=>b.never()]){
  let up=false;const b=await bench((c,n)=>n===1||up?reply(menu()):bad(b));b.reader.open();await b.run(59000);assert.equal(b.shown,false);assert.equal(b.calls.length,3,'une lecture, un essai');await b.run(420000);
  const gaps=b.calls.slice(3).map((c,i)=>c.t-b.calls[i+2].t);assert.ok(gaps.every(g=>g<=304001),gaps.join());assert.ok(b.calls.length<=9,String(b.calls.length));assert.equal(b.shown,false);up=true;await b.run(310000);assert.equal(b.shown,true)}
});
for(const [name,bad] of [['HTTP 500',()=>reply('x',500)],['HTTP 403',()=>reply('{}',403)],['HTTP 503',()=>reply('{}',503)],['HTTP 429',()=>reply('{}',429,{'retry-after':'40'})],['JSON invalide',()=>reply('<html>')],['forme refusée',()=>reply(menu({extra:1}))],['réseau coupé',()=>Promise.reject(Error('coupé'))]])
 test('Erreur à t50 : ancien menu retiré tout de suite, revient seulement avec une réponse valide : '+name,async()=>{
  let up=false;const b=await bench((c,n)=>n===1||up?reply(menu()):bad());b.reader.open();await b.run(49999);assert.equal(b.shown,true);await b.run(1);assert.equal(b.calls.length,2);assert.equal(b.shown,false,'dès la première réponse fausse');assert.deepEqual(last(b),{t:50000,hide:'error'});
  await b.run(1000);assert.equal(b.shown,false,'t51');assert.ok(b.calls.slice(2).every(c=>!c.url.searchParams.has('known')));up=true;const n=b.calls.length;
  if(name==='HTTP 429'){await b.run(38900);assert.equal(b.calls.length,n,'Retry-After respecté');await b.run(200)}else await b.run(15100);assert.equal(b.shown,true);assert.equal(b.log.length,3);
 });
test('Lecture annulée puis reprise aussitôt : l’ancienne ne dérègle pas la nouvelle',async()=>{
 for(const deaf of [false,true]){let later;const b=await bench((c,n)=>n===1?new Promise(()=>{}):new Promise(r=>later=()=>r(reply(menu()))),{deaf});b.reader.open();await b.flush();b.reader.close('hidden');b.reader.open();await b.run(3000);
  assert.equal(b.calls.length,2,'aucun appel de plus');later();await b.flush();assert.equal(b.shown,true);assert.equal(b.log.length,1);await b.run(2000);assert.equal(b.shown,true)}
});
test('Délai dépassé : retiré à la quatrième seconde, même si l’appel ignore son annulation',async()=>{
 for(const deaf of [false,true]){const b=await bench((c,n)=>n===1?reply(menu()):b.never(),{deaf});b.reader.open();await b.run(53999);assert.equal(b.shown,true,'relecture normale : le contenu valable reste');await b.run(1);assert.equal(b.shown,false);assert.equal(last(b).hide,'error')}
});
test('Trop d’appels : « Retry-After » est un minimum, même au retour sur la page',async()=>{
 const b=await bench((c,n)=>n===1?reply('{}',429,{'retry-after':'40'}):reply(menu()));b.reader.open();await b.run(100);b.reader.close('hidden');b.reader.open();await b.run(39000);assert.equal(b.calls.length,1);await b.run(2000);assert.equal(b.calls.length,2);assert.equal(b.shown,true);
});
test('Page cachée : retrait, appel annulé, aucune minuterie ni lecture ; retour = lecture neuve avant affichage',async()=>{
 const b=await bench((c,n)=>n===2?b.never():reply(menu()));b.reader.open();await b.run(50000);assert.equal(b.calls.length,2);b.reader.close('hidden');assert.equal(last(b).hide,'hidden');assert.equal(b.calls[1].o.signal.aborted,true);assert.equal(b.jobs.size,0);await b.run(600000);assert.equal(b.calls.length,2);
 b.reader.open();assert.equal(b.shown,false);await b.flush();assert.equal(b.calls.length,3);assert.equal(b.calls[2].url.searchParams.has('known'),false);assert.equal(b.shown,true);
});
test('Une ancienne réponse n’écrase jamais une récente',async()=>{
 let late;const b=await bench((c,n)=>n===1?new Promise(r=>late=r):reply(menu({revision:R2,services:[service({items:[item({name:'Récent'})]})]})),{deaf:true});b.reader.open();await b.flush();b.reader.close('hidden');b.reader.open();await b.flush();late(reply(menu()));await b.flush();assert.deepEqual(b.log.map(x=>x.show).filter(Boolean),['Récent']);
});
test('Veille du téléphone et heure fausse : l’horloge la plus avancée gagne, jamais de prolongation',async()=>{
 let b=await bench((c,n)=>n===1?reply(menu()):b.never());b.reader.open();await b.flush();b.shift(3600000);await b.run(1001);assert.equal(b.shown,false,'réveil : retiré en une seconde au plus');
 b=await bench((c,n)=>n===1?reply(menu()):b.never());b.reader.open();await b.flush();b.shift(-86400000);await b.run(59001);assert.equal(b.shown,false,'heure reculée : aucune prolongation');
});

// ---------- Contenus refusés des deux côtés : lecteur ET page ----------
const CODES=['celery','crustaceans','eggs','fish','gluten','lupin','milk','molluscs','mustard','nuts','peanuts','sesame','soy','sulphites'];
const SYNTH={private:'SYNTH_PRIVATE'},dinner=o=>service({service:'dinner',until:'2027-01-14T22:00:00.000Z',...o});
const REFUSED={
 'nom objet':{name:SYNTH},'nom vide':{name:'  '},'nom trop long':{name:'x'.repeat(91)},'nom à caractère caché':{name:'Lieu\u202Enoir'},'description objet':{desc:SYNTH},'description trop longue':{desc:'x'.repeat(141)},'description à caractère caché':{desc:'a\u0000b'},
 'type objet':{kind:SYNTH},'type inconnu':{kind:'drink'},'prix objet':{priceCents:SYNTH},'prix texte':{priceCents:'1850'},'prix décimal':{priceCents:1.5},'prix négatif':{priceCents:-1},'prix trop grand':{priceCents:100000},
 'allergènes objet':{allergens:SYNTH},'allergène objet':{allergens:[SYNTH]},'allergène inconnu':{allergens:['poison']},'allergène répété':{allergens:['fish','fish']},'épuisé texte':{soldOut:'non'},'épuisé objet':{soldOut:SYNTH},'champ en plus':{private:'SYNTH_PRIVATE'},
};
const refused=[...Object.entries(REFUSED).map(([k,o])=>[k,{services:[service({items:[item(),item(o)]})]}]),
 ...['2027-13-99','2027-02-31','2027-1-14','14/01/2027',SYNTH].map(date=>['date '+JSON.stringify(date),{services:[service({date})]}]),
 ...['2027-02-31T10:00:00.000Z','2027-01-14T25:00:00.000Z','2027-01-14T15:00:00Z','2027-01-14 15:00',SYNTH].flatMap(t=>[['fin '+JSON.stringify(t),{services:[service({until:t})]}],['heure '+JSON.stringify(t),{serverTime:t}],['borne '+JSON.stringify(t),{validUntil:t}]]),
 ['fin égale à l’heure du serveur',{services:[service({until:menu().serverTime})]}],['fin passée',{services:[service({until:'2027-01-14T10:00:00.000Z'})]}],['borne trop lointaine',{validUntil:'2027-01-20T15:00:00.000Z'}],['borne passée',{validUntil:'2027-01-14T11:00:00.000Z'}],
 ['trois services',{services:[service(),dinner(),dinner({date:'2027-01-15'})]}],['service en double',{services:[service(),service({date:'2027-01-15'})]}],['service inconnu',{services:[service({service:'brunch'})]}],['service objet',{services:[SYNTH]}],['services objet',{services:SYNTH}],
 ['clé en trop sur un service',{services:[service({private:'SYNTH_PRIVATE'})]}],['clé en trop sur la réponse',{private:'SYNTH_PRIVATE'}],
 // R2 : la borne ne dépasse jamais la fin d'un service affiché ; dates d'un seul jour, aujourd'hui ou la veille à Paris.
 ['borne après la fin de service',{services:[service({until:'2027-01-14T11:10:01.000Z'})]}],['borne 1 ms après la fin',{services:[service({until:'2027-01-14T14:59:59.999Z'})]}],['borne après la fin du second service',{validUntil:'2027-01-14T16:00:00.000Z',services:[dinner(),service()]}],
 ['demain',{services:[service({date:'2027-01-15'})]}],['avant-veille',{services:[service({date:'2027-01-12'})]}],['veille et aujourd’hui',{services:[dinner({date:'2027-01-13'}),service()]}],['aujourd’hui et veille',{services:[service(),dinner({date:'2027-01-13'})]}],['aujourd’hui et demain',{services:[service(),dinner({date:'2027-01-15'})]}],
 ['même service deux fois le même jour',{services:[service(),service()]}],['borne trop lointaine, sans service',{validUntil:'2027-01-20T15:00:00.000Z',services:[]}],
 ['allergène dans une liste',{services:[service({items:[item({allergens:['milk',['fish']]})]})]}],['allergènes en listes répétées',{services:[service({items:[item({allergens:[['milk'],['milk']]})]})]}],['quinze allergènes',{services:[service({items:[item({allergens:[...CODES,'milk']})]})]}],
 ['aucun plat',{services:[service({items:[]})]}],['61 plats',{services:[service({items:Array.from({length:61},()=>item())})]}],['plats objet',{services:[service({items:SYNTH})]}],
 ['tout épuisé',{services:[service({items:[item({soldOut:true}),item({soldOut:true})]})]}],['un service tout épuisé sur deux',{services:[service(),dinner({items:[item({soldOut:true})]})]}],
 ['schéma',{schema:'1'}],['version objet',{revision:SYNTH}],['version tableau',{revision:[R1]}]];
// [nom, heure du serveur, aujourd'hui, veille, dates refusées] : le jour est celui de Paris, la veille celle du calendrier.
const DAYS=[
 ['hiver, 23 h 59','2027-01-14T22:59:59.999Z','2027-01-14','2027-01-13',['2027-01-15','2027-01-12']],['hiver, minuit','2027-01-14T23:00:00.000Z','2027-01-15','2027-01-14',['2027-01-16','2027-01-13']],
 ['été, 23 h 59','2027-07-14T21:59:59.999Z','2027-07-14','2027-07-13',['2027-07-15']],['été, minuit','2027-07-14T22:00:00.000Z','2027-07-15','2027-07-14',['2027-07-16','2027-07-13']],
 ['passage à l’heure d’été, dernière heure','2027-03-28T21:59:59.999Z','2027-03-28','2027-03-27',['2027-03-29']],['lendemain du jour de 23 h','2027-03-28T22:30:00.000Z','2027-03-29','2027-03-28',['2027-03-27']],
 ['jour de 25 h, 23 h 30','2027-10-31T22:30:00.000Z','2027-10-31','2027-10-30',['2027-11-01']],['jour de 25 h, minuit et demi','2027-10-31T23:30:00.000Z','2027-11-01','2027-10-31',['2027-10-30']],
 ['29 février','2028-02-29T11:10:00.000Z','2028-02-29','2028-02-28',['2028-03-01']],['nuit du 29 février','2028-02-29T23:30:00.000Z','2028-03-01','2028-02-29',['2028-02-28']],['1er mars d’une année ordinaire','2027-03-01T11:10:00.000Z','2027-03-01','2027-02-28',['2027-02-29']],['1er janvier','2027-12-31T23:10:00.000Z','2028-01-01','2027-12-31',['2027-12-30']],
];
const night=(at,...dates)=>{const end=new Date(Date.parse(at)+3600000).toISOString();return {serverTime:at,validUntil:end,services:dates.map((date,i)=>service({date,service:['lunch','dinner'][i],until:end}))}};
const DAYS_OK=DAYS.flatMap(([n,at,today,eve])=>[[n+', aujourd’hui',night(at,today)],[n+', veille',night(at,eve)],[n+', veille, deux services',night(at,eve,eve)],[n+', deux services',night(at,today,today)]]);
const DAYS_KO=DAYS.flatMap(([n,at,today,eve,no])=>[...no.map(d=>[n+', '+d,night(at,d)]),[n+', mélange',night(at,eve,today)],[n+', mélange inverse',night(at,today,eve)]]);
test('Page : jour de Paris ou veille seule, minuit, changements d’heure et 29 février',async()=>{
 const {parseMenu}=await load(MODEL);for(const [n,o] of DAYS_OK)assert.doesNotThrow(()=>parseMenu(menu(o)),n);for(const [n,o] of DAYS_KO)assert.throws(()=>parseMenu(menu(o)),/refusée/,n);
});
test('Page : « inchangé » ne prolonge pas un service affiché, ni au-delà de son jour',async()=>{
 const one={services:[service({until:'2027-01-14T15:00:00.000Z'})]};
 for(const [name,o] of [['borne après la fin',{validUntil:'2027-01-14T15:00:00.001Z'}],['deux jours plus tard',{serverTime:'2027-01-16T11:10:00.000Z',validUntil:'2027-01-16T12:00:00.000Z'}]]){
  const b=await bench((c,n)=>reply(n===1?menu(one):n===2?same(o):'{}'));b.reader.open();await b.run(49999);assert.equal(b.shown,true);await b.run(1);assert.equal(b.calls.length,2);assert.equal(b.shown,false,name);assert.equal(last(b).hide,'error')}
 const d=await bench((c,n)=>reply(n===1?menu(one):n===2?same():same({validUntil:'2027-01-14T15:00:00.001Z'})));d.reader.open();await d.run(99999);assert.equal(d.shown,true);await d.run(1);assert.equal(d.calls.length,3);assert.equal(d.shown,false,'encore vérifié après un premier « inchangé »');
 const b=await bench((c,n)=>reply(n===1?menu(one):same()));b.reader.open();await b.run(120000);assert.equal(b.shown,true,'réponse juste : rien ne bouge');assert.equal(b.log.length,1);
});
test('Page : fin de service dans une seconde, borne juste acceptée et retirée à temps, borne fausse jamais montrée',async()=>{
 const until='2027-01-14T11:10:01.000Z';for(const [validUntil,ok] of [[until,true],['2027-01-14T15:00:00.000Z',false]]){const b=await bench((c,n)=>n===1?reply(menu({validUntil,services:[service({until})]})):b.never());b.reader.open();await b.flush();assert.equal(b.shown,ok);await b.run(1000);assert.equal(b.shown,false);assert.equal(b.log.length,ok?2:0)}
});
test('Page : à t50, une réponse fausse retire l’ancien menu dès son arrivée',async()=>{
 for(const [name,o] of refused.filter(([n])=>/^borne après|demain|veille|allergène/.test(n))){const b=await bench((c,n)=>reply(menu(n===1?{}:o)));b.reader.open();await b.run(49999);assert.equal(b.shown,true);await b.run(1);assert.equal(b.shown,false,name);await b.run(3000);assert.equal(b.shown,false,name);assert.equal(b.log.length,2,name)}
});
test('Page : chaque valeur imbriquée fausse est refusée ; les bornes exactes passent',async()=>{
 const {parseMenu}=await load(MODEL);for(const [name,o] of refused)assert.throws(()=>parseMenu(menu(o)),undefined,name);
 parseMenu(menu({services:[service({items:Array.from({length:60},()=>item({name:'é'.repeat(90),desc:'😀'.repeat(140),priceCents:99999,allergens:CODES}))}),dinner({items:[item({soldOut:true}),item()]})]}));parseMenu(menu({...night('2028-02-29T11:10:00.000Z','2028-02-29'),services:[service({date:'2028-02-29',until:'2028-02-29T12:10:00.000Z',items:[item({priceCents:0,allergens:null}),item({priceCents:null,allergens:[]})]})]}));
});

// ---------- Lecteur dédié ----------
const ORIGIN='https://portail.example.test',CONFIG={enabled:true,origins:[ORIGIN],addressHeader:'x-adresse-essai',limit:100};
async function reader(config=CONFIG,db={}){
 const {createMenuReader}=await load(READER),calls=[];const {ttl,...row}=menu();
 const handle=createMenuReader({config,rpc:async(name,args)=>{calls.push([name,args]);if(db[name])return db[name](args);return name==='rm_menu_rate_v1'?{allowed:true,retryAfter:0}:row}});
 const ask=async(q='restaurant=resto-fictif',{origin=ORIGIN,address='192.0.2.7',method='GET',headers={}}={})=>{const r=await handle(new Request('https://api.example.test/menu?'+q,{method,headers:{...(origin?{origin}:{}),...(address?{'x-adresse-essai':address}:{}),...headers}}));return {status:r.status,headers:r.headers,body:JSON.parse(await r.text())}};
 return {ask,calls};
}
test('Lecteur : réponse exacte, limite avant lecture, en-têtes stricts',async()=>{
 const {ask,calls}=await reader(),r=await ask();assert.equal(r.status,200);assert.deepEqual(r.body,menu());assert.deepEqual(calls.map(c=>c[0]),['rm_menu_rate_v1','rm_menu_public_v1']);assert.deepEqual(calls[0][1],{p_address:'192.0.2.7',p_limit:100});assert.deepEqual(calls[1][1],{p_slug:'resto-fictif'});
 for(const [k,v] of Object.entries({'cache-control':'no-store','vary':'Origin','x-content-type-options':'nosniff','access-control-allow-origin':ORIGIN,'access-control-expose-headers':'Retry-After'}))assert.equal(r.headers.get(k),v);assert.equal(r.headers.get('access-control-allow-credentials'),null);
 assert.deepEqual((await ask('restaurant=resto-fictif&known='+R1)).body,same());assert.deepEqual((await ask('restaurant=resto-fictif&known='+R2)).body,menu());
});
test('Lecteur fermé par défaut : sans décision G-ID, G-IP ou G-CHARGE, aucune lecture',async()=>{
 const {CLOSED}=await load(READER);assert.deepEqual(CLOSED,{enabled:false,origins:[],addressHeader:null,limit:null});assert.ok(Object.isFrozen(CLOSED));
 for(const c of [CLOSED,undefined,{...CONFIG,enabled:'true'},{...CONFIG,addressHeader:null},{...CONFIG,limit:null},{...CONFIG,limit:0}]){const {ask,calls}=await reader(c??CLOSED);const r=await ask();assert.equal(r.status,503);assert.deepEqual(r.body,{error:'UNAVAILABLE'});assert.equal(calls.length,0)}
});
test('Lecteur : origine exacte, méthode, paramètres et adresse refusés sans lire la base',async()=>{
 const {ask,calls}=await reader();
 for(const origin of [null,'null','https://autre.example.test',ORIGIN+'.evil.test',ORIGIN+':8443','http://portail.example.test']){const r=await ask(undefined,{origin});assert.equal(r.status,403,String(origin));assert.equal(r.headers.get('access-control-allow-origin'),null)}
 for(const method of ['POST','PUT','DELETE','OPTIONS'])assert.equal((await ask(undefined,{method})).status,405);
 for(const q of ['','restaurant=','restaurant=AB','restaurant=a%27b','restaurant=resto-fictif&restaurant=resto-fictif-b','restaurant=resto-fictif&manage=x','restaurant=resto-fictif&known=zz','restaurant=resto-fictif&known='+R1+'&known='+R1])assert.equal((await ask(q)).status,400,q);
 for(const address of [null,'192.0.2.7, 198.51.100.1'])assert.equal((await ask(undefined,{address})).status,503);assert.equal(calls.length,0);
});
test('Lecteur : limite dépassée ou en panne, base en panne, réponse inattendue : rien ne fuit',async()=>{
 let {ask,calls}=await reader(CONFIG,{rm_menu_rate_v1:()=>({allowed:false,retryAfter:31})}),r=await ask();assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'31');assert.equal(calls.length,1);
 for(const f of [()=>{throw Error('secret 192.0.2.7')},()=>null,()=>({allowed:'oui'}),()=>({allowed:true}),()=>({allowed:false,retryAfter:0})]){({ask,calls}=await reader(CONFIG,{rm_menu_rate_v1:f}));r=await ask();assert.equal(r.status,503);assert.deepEqual(r.body,{error:'UNAVAILABLE'});assert.equal(calls.length,1)}
 const {ttl,...row}=menu();for(const f of [()=>{throw Error('table privée')},()=>({...row,restaurantId:'x'}),()=>({...row,services:[service({items:[item({id:'x'})]})]}),()=>({...row,ttl:60}),()=>null]){({ask}=await reader(CONFIG,{rm_menu_public_v1:f}));r=await ask();assert.equal(r.status,503);assert.deepEqual(r.body,{error:'UNAVAILABLE'})}
});
test('Lecteur : chaque valeur imbriquée fausse → 503, sans un mot de son contenu',async()=>{
 const {ttl,...row}=menu();
 for(const [name,o] of refused){const {ask}=await reader(CONFIG,{rm_menu_public_v1:()=>({...row,...o})}),r=await ask();assert.equal(r.status,503,name);assert.deepEqual(r.body,{error:'UNAVAILABLE'},name);assert.doesNotMatch(JSON.stringify([r.body,[...r.headers]]),/SYNTH/)}
 const full={...row,services:[service({items:Array.from({length:60},()=>item({name:'é'.repeat(90),desc:'😀'.repeat(140),priceCents:99999,allergens:CODES}))}),dinner({items:[item({soldOut:true}),item({priceCents:null,allergens:null})]})]};
 const {ask}=await reader(CONFIG,{rm_menu_public_v1:()=>full}),r=await ask();assert.equal(r.status,200);assert.deepEqual(r.body,{...full,ttl:60});
});
test('Lecteur : jour de Paris ou veille seule, minuit, changements d’heure et 29 février',async()=>{
 const {ttl,...row}=menu(),get=async o=>(await (await reader(CONFIG,{rm_menu_public_v1:()=>({...row,...o})})).ask());
 for(const [n,o] of DAYS_OK){const r=await get(o);assert.equal(r.status,200,n);assert.deepEqual(r.body,menu(o),n)}for(const [n,o] of DAYS_KO){const r=await get(o);assert.equal(r.status,503,n);assert.deepEqual(r.body,{error:'UNAVAILABLE'},n)}
});
test('Lecteur : réponse reconstruite, jamais l’objet reçu',async()=>{
 const {ttl,...row}=menu(),trap=o=>Object.defineProperty(o,'toJSON',{value:()=>({private:'SYNTH_PRIVATE'})});
 for(const make of [()=>trap({...row}),()=>({...row,services:trap([service()])}),()=>({...row,services:[trap(service())]}),()=>({...row,services:[service({items:[trap(item())]})]}),()=>({...row,services:[service({items:[item({allergens:trap(['fish'])})]})]})]){const {ask}=await reader(CONFIG,{rm_menu_public_v1:make}),r=await ask();assert.equal(r.status,200);assert.deepEqual(r.body,menu())}
});
test('Lecteur : configuration incomplète, large ou fausse → fermé, aucune lecture',async()=>{
 const o=origins=>({...CONFIG,origins});
 const bad={nul:null,texte:'x',vide:{},chaîne:o(ORIGIN),'chaîne contenant l’origine':o(ORIGIN+',https://b.test'),'liste vide':o([]),'origine nulle':o([null]),'une fausse sur deux':o([ORIGIN,'*']),joker:o(['*']),'sous-domaine joker':o(['https://*.example.test']),http:o(['http://portail.example.test']),barre:o([ORIGIN+'/']),chemin:o([ORIGIN+'/a']),majuscules:o(['https://Portail.example.test']),'port par défaut':o([ORIGIN+':443']),identifiants:o(['https://a@portail.example.test']),'« null »':o(['null']),objet:o({0:ORIGIN,length:1,includes:()=>true}),
  'sans origines':(({origins,...c})=>c)(CONFIG),'plafond trop grand':{...CONFIG,limit:100001},'plafond décimal':{...CONFIG,limit:1.5},'plafond texte':{...CONFIG,limit:'100'},'en-tête invalide':{...CONFIG,addressHeader:'x adresse'},'en-tête vide':{...CONFIG,addressHeader:''}};
 for(const [name,config] of Object.entries(bad)){const {ask,calls}=await reader(config);for(const origin of [ORIGIN,'https://portail','http://portail.example.test']){const r=await ask(undefined,{origin});assert.equal(r.status,503,name);assert.deepEqual(r.body,{error:'UNAVAILABLE'});assert.equal(r.headers.get('access-control-allow-origin'),null,name)}assert.equal(calls.length,0,name)}
 for(const limit of [1,100000]){const {ask}=await reader({...CONFIG,limit});assert.equal((await ask()).status,200)}
 const origins=[ORIGIN],{ask}=await reader(o(origins));origins.push('https://ajout.example.test');assert.equal((await ask(undefined,{origin:'https://ajout.example.test'})).status,403,'liste figée au départ');
});
test('Lecteur : réponse de limite cohérente, sinon fermé',async()=>{
 for(const [allowed,retryAfter,status] of [[true,0,200],[true,-1,503],[true,1,503],[true,null,503],[false,1,429],[false,60,429],[false,0,503],[false,-1,503],[false,61,503],[false,1.5,503],[false,'30',503],[1,0,503],[null,0,503]]){
  const {ask,calls}=await reader(CONFIG,{rm_menu_rate_v1:()=>({allowed,retryAfter})}),r=await ask();assert.equal(r.status,status,JSON.stringify([allowed,retryAfter]));assert.equal(calls.length,status===200?2:1)}
});
test('Séparation : aucun secret, aucune surface RM-015, rien d’activé ni de raccordé',()=>{
 const text=f=>fs.readFileSync(f,'utf8'),reader=text(READER),page=text(PAGE),model=text(MODEL);
 assert.doesNotMatch(reader,/service_role|SERVICE_ROLE|Deno|process\.env|Vault|rm015|console\.|apikey|Authorization/i);
 for(const s of [page,model])assert.doesNotMatch(s,/localStorage|sessionStorage|indexedDB|serviceWorker|caches\.|innerHTML|insertAdjacentHTML|document\.write|supabase\.co|onrender|console\.|cookie/);
 assert.match(page,/enabled=false/);assert.doesNotMatch(page,/^(?:void |await )?startDailyMenu\(/m);
 for(const f of ['reservation/live.html','reservation/live.mjs','reservation/portal.js','reservation/index.html','v3-connected.html','sw.js','package.json'])assert.doesNotMatch(text(path.join(root,f)),/menu-model|startDailyMenu|rm-menu-reader|reservation\/menu|"menu\.(?:css|mjs)/,f);
 assert.equal(fs.existsSync(path.join(root,'supabase/functions/rm-menu-public')),false);
 const live=text(path.join(root,'reservation/live.mjs'));for(const mark of ["classList.toggle('compact-story',step!==1)",'card.dataset.step=String(step)',"get('manage')","'abandonEdit'"])assert.ok(live.includes(mark),'repère du portail : '+mark);
});

'use strict';
// #173 lot 2 — règles pures de l'écran Gestion « Carte du jour ». Aucun réseau, aucun service simulé.
const {test,before}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
let m;before(async()=>{m=await import(pathToFileURL(path.join(process.env.RM_MENU_UI_DIR||path.resolve(__dirname,'../ui/daily-menu'),'daily-menu-model.mjs')))});
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const item=(n,o={})=>({id:uuid(n),kind:'main',name:'Lieu noir',desc:'Fenouil',priceCents:1850,allergens:['fish','milk'],...o});
const svc=(date,service,o={})=>({date,service,open:true,until:date+(service==='lunch'?'T15:00:00Z':'T22:00:00Z'),source:null,contentRev:0,planId:null,publishedRev:null,items:null,...o});
const NOW='2027-01-14T11:10:00Z',TODAY='2027-01-14';

test('prix facultatif : vide, centimes exacts, refus sans arrondi',()=>{
 for(const [text,value] of [['',null],['  ',null],['8,50',850],['8.5',850],['17 €',1700],['0',0],['999,99',99999]])assert.equal(m.parsePrice(text),value,text);
 for(const text of ['12,505','-1','abc','1000','1 2'])assert.equal(m.parsePrice(text),undefined,text);
 assert.equal(m.formatPrice(1850),'18,50 €');assert.equal(m.formatPrice(1700),'17 €');assert.equal(m.formatPrice(null),'');
});
test('saisie rapide : nom et prix sur une ligne, plusieurs lignes collées',()=>{
 assert.deepEqual(m.splitLines('Velouté 8,50\n Tarte aux 3 fruits \nEntrée et plat 23 €').map(x=>[x.name,x.price]),[['Velouté','8,50'],['Tarte aux 3 fruits',''],['Entrée et plat','23']]);
});
test('un plat inchangé garde son identifiant et ses allergènes ; prix seul aussi',()=>{
 const x=m.fromServer(item(1));x.price='21';x.name=' lieu  NOIR ';
 assert.deepEqual(m.toPayload([x]),[{id:uuid(1),kind:'main',name:'lieu NOIR',desc:'Fenouil',priceCents:2100,allergens:['fish','milk']}]);
});
test('un plat remplacé perd identifiant et allergènes jusqu’à nouvelle confirmation',()=>{
 for(const change of [{name:'Lieu jaune'},{desc:'Sauce aux noix'},{kind:'starter'}]){
  const x=Object.assign(m.fromServer(item(1)),change);
  assert.equal(m.allergens(x),null);assert.equal(m.mustReconfirm(x),true);assert.equal(m.toPayload([x])[0].id,null);assert.equal(m.toPayload([x])[0].allergens,null);
  m.confirmAllergens(x,['nuts']);assert.deepEqual(m.toPayload([x])[0].allergens,['nuts']);assert.equal(m.toPayload([x])[0].id,null);assert.equal(m.mustReconfirm(x),false);
 }
 const back=m.fromServer(item(1));back.name='Autre';back.name='Lieu noir';assert.equal(m.toPayload([back])[0].id,uuid(1));assert.deepEqual(m.allergens(back),['fish','milk']);
});
test('non renseignés et « aucun » restent distincts, y compris pour un plat neuf renommé',()=>{
 const x=m.newDish('main','Bavette','');assert.equal(m.allergens(x),null);assert.equal(m.mustReconfirm(x),false);
 m.confirmAllergens(x,[]);assert.deepEqual(m.allergens(x),[]);x.name='Bavette marinée';assert.equal(m.allergens(x),null);assert.equal(m.mustReconfirm(x),true);
});
test('la veille n’est exclusive que si elle est ouverte et non terminée',()=>{
 const y='2027-01-13',late={until:'2027-01-14T11:30:00Z'},day=[svc(TODAY,'lunch'),svc(TODAY,'dinner')];
 const keys=l=>m.liveServices(l,TODAY,NOW).map(x=>x.date+x.service);
 assert.deepEqual(keys([svc(y,'dinner',late),...day]),[y+'dinner']);
 assert.deepEqual(keys([svc(y,'dinner',{...late,open:false}),...day]),[TODAY+'lunch',TODAY+'dinner']);
 assert.deepEqual(keys([svc(y,'dinner',{until:NOW}),...day]),[TODAY+'lunch',TODAY+'dinner']);
 assert.deepEqual(keys([svc(TODAY,'lunch',{until:NOW}),svc(TODAY,'dinner',{open:false})]),[]);
});
test('case du calendrier : terminé, fermé, masqué, épuisé, menu différent, rien',()=>{
 const d=[{...item(1),state:'available',dishRev:0}],o=[{...item(1),state:'out',dishRev:1}],k=(x)=>m.cell(svc(TODAY,'lunch',x),TODAY,NOW).kind;
 assert.equal(k({until:NOW}),'past');assert.equal(k({open:false}),'closed');assert.equal(k({source:'hidden'}),'hide');assert.equal(k({source:'plan',items:o}),'out');assert.equal(k({source:'menu',items:d}),'alt');assert.equal(k({source:'plan',items:d}),'plan');assert.equal(k({}),'none');
 assert.equal(m.cell(svc(TODAY,'lunch',{source:'plan',items:o}),TODAY,NOW).text,'Tout épuisé');
 assert.equal(m.cell(svc('2027-01-13','lunch',{until:null,open:false}),TODAY,NOW).kind,'past');
});
test('aperçu : prolongation, retrait, exception gardée et fermeture ne sont pas confondus',()=>{
 const p=(date,service,change,o={})=>({date,service,change,open:true,ended:false,until:null,override:null,dishStatesLost:[],dishStatesKept:[],...o});
 const r=m.readPreview([p('2027-01-14','lunch','take',{ended:true}),p('2027-01-14','dinner','take'),p('2027-01-15','lunch','take',{override:'menu'}),p('2027-01-15','dinner','kept'),p('2027-01-16','lunch','take',{open:false}),p('2027-01-17','lunch','lost'),p('2027-01-17','dinner','lost',{override:'menu'}),p('2027-01-18','dinner','lost',{override:'hidden'}),p('2027-01-19','dinner','lost',{override:'menu',ended:true})]);
 const s=l=>l.map(x=>x.date.slice(8)+x.service);
 assert.deepEqual(s(r.shown),['14dinner']);assert.deepEqual(s(r.exceptions),['15lunch']);assert.deepEqual(s(r.kept),['15dinner']);assert.deepEqual(s(r.closed),['16lunch']);assert.deepEqual(s(r.removed),['17lunch']);assert.deepEqual(s(r.removedButException),['17dinner','18dinner']);
});
test('messages : fermé, terminé, vide et déjà prévu ont chacun leur motif',()=>{
 const e=c=>m.explain({code:'PT409',message:c});const texts=['CLOSED','ENDED','EMPTY','KEPT','STALE','PREVIEW','BUSY','DISH_CHANGED','IDEMPOTENCY'].map(c=>e(c).text);
 assert.equal(new Set(texts).size,texts.length);assert.match(e('CLOSED').text,/fermé/i);assert.match(e('CLOSED').text,/brouillon/i);assert.match(e('ENDED').text,/termin/i);assert.match(e('EMPTY').text,/aucun plat/i);
 for(const c of texts)assert.doesNotMatch(c,/[A-Z]{4}/);
 assert.deepEqual(m.explain({code:'42501',message:'FORBIDDEN'}).code,'FORBIDDEN');
 assert.equal(e('STALE').sure,true);assert.equal(m.explain({code:'',message:'TypeError: Failed to fetch'}).sure,false);assert.equal(m.explain({code:'57014',message:'canceling statement'}).sure,false);assert.equal(m.explain(Object.assign(Error('x'),{code:'TIMEOUT'})).sure,false);
 assert.equal(m.explain({code:'PGRST301',message:'JWT expired'}).code,'SESSION');assert.equal(m.explain({code:'PGRST301',message:'JWT expired'}).sure,true);
});
function memory(){const d=new Map();return {get length(){return d.size},key:i=>[...d.keys()][i]??null,getItem:k=>d.get(k)??null,setItem:(k,v)=>d.set(k,v),removeItem:k=>d.delete(k)}}
const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002',U1='20000000-0000-4000-8000-000000000001',U2='20000000-0000-4000-8000-000000000002',AT='2027-01-01T00:00:00.000Z';
test('envoi non confirmé : gardé par personne et établissement, jamais vérifiable hors fenêtre',()=>{
 const s=memory(),a=m.pendingStore(s,U1,A),b=m.pendingStore(s,U1,B),c=m.pendingStore(s,U2,A);
 const entry={operation:uuid(9),action:'save_draft',at:AT};assert.equal(a.add(entry),true);
 for(const x of [b,c])assert.deepEqual(x.list('2027-01-02T00:00:00Z'),{ready:[],stale:[]});
 assert.deepEqual(a.list('2027-01-29T23:59:00Z'),{ready:[entry],stale:[]});
 assert.deepEqual(a.list('2027-01-30T00:00:00Z'),{ready:[],stale:[uuid(9)]});assert.equal(s.length,1,'trop ancien : gardé jusqu’à ce que la personne l’ait vu');
 a.remove(uuid(9));assert.equal(s.length,0);
 s.setItem('autre','x');assert.deepEqual(a.list(AT),{ready:[],stale:[]});assert.equal(s.getItem('autre'),'x');
 assert.equal(m.pendingStore({get length(){throw Error()},setItem(){throw Error('plein')}},U1,A).add(entry),false);
});
test('reprise : âge fini, de zéro à moins de 29 jours ; futur et illisible refusés',()=>{
 const now='2027-02-01T00:00:00.000Z',ok=at=>m.replayable({at},now);
 for(const at of [now,'2027-01-31T23:59:59.999Z','2027-01-03T00:00:00.001Z'])assert.equal(ok(at),true,at);
 for(const at of ['2027-02-01T00:00:00.001Z','2099-01-01T00:00:00.000Z','2027-01-03T00:00:00.000Z','x','',null,undefined,NaN,{}])assert.equal(ok(at),false,String(at));
 assert.equal(m.replayable({at:now},'x'),false);assert.equal(m.replayable(null,now),false);
});
test('reprise : forme exacte, action connue, même personne et même établissement',()=>{
 const now='2027-01-02T00:00:00.000Z',good={v:2,actor:U1,restaurant:A,action:'publish',at:AT},put=(value,op=uuid(1))=>{const s=memory();s.setItem(`rm-daily-menu:v2:${U1}:${A}:${op}`,typeof value==='string'?value:JSON.stringify(value));return m.pendingStore(s,U1,A).list(now)};
 assert.deepEqual(put(good).ready,[{operation:uuid(1),action:'publish',at:AT}]);
 for(const bad of [{...good,v:1},{...good,actor:U2},{...good,restaurant:B},{...good,action:'preview'},{...good,action:'settle'},{...good,action:'constructor'},{...good,at:'2027-01-01'},{...good,at:'2027-01-03T00:00:00.000Z'},{...good,payload:{}},{...good,label:'x'},{v:2,action:'publish',at:AT},[],null,'{abîmé','""'])assert.deepEqual(put(bad),{ready:[],stale:[uuid(1)]},JSON.stringify(bad));
 assert.deepEqual(put(good,'zzz'),{ready:[],stale:['zzz']});
});
test('stockage : aucun texte libre, aucun contenu, aucun jeton d’aperçu',()=>{
 const s=memory();for(const [i,action] of Object.keys(m.ACTIONS).entries())assert.equal(m.pendingStore(s,U1,A).add({operation:uuid(i),action,at:AT,payload:{token:'a'.repeat(64),items:[item(1)]},label:'Lieu noir, lundi soir'}),true);
 assert.equal(s.length,6);for(let i=0;i<s.length;i++)assert.deepEqual(Object.keys(JSON.parse(s.getItem(s.key(i)))).sort(),['action','actor','at','restaurant','v']);
});
test('déconnexion : toutes les traces effacées ; autre personne : seulement les siennes gardées',()=>{
 const s=memory(),e={operation:uuid(1),action:'publish',at:AT};m.pendingStore(s,U1,A).add(e);m.pendingStore(s,U1,B).add(e);m.pendingStore(s,U2,A).add(e);s.setItem('autre','x');
 m.purgePending(s,U1);assert.equal(s.length,3);assert.equal(m.pendingStore(s,U1,B).list(AT).ready.length,1);m.purgePending(s,null);assert.equal(s.length,1);assert.equal(s.getItem('autre'),'x');m.purgePending({get length(){throw Error()}},null);m.purgePending(null,null);
});
test('enveloppe : identité exacte de l’écran, sinon refusée',()=>{
 const good={scope:{actorId:U1,restaurantId:A},data:{x:1}};assert.equal(m.inScope(good,U1,A),true);
 for(const x of [null,{},{data:{}},{scope:null,data:{}},{scope:{actorId:U1},data:{}},{scope:{actorId:U1,restaurantId:B},data:{}},{scope:{actorId:U2,restaurantId:A},data:{}},{scope:good.scope},{scope:good.scope,data:null},{...good,scope:{actorId:[U1],restaurantId:A}}])assert.equal(m.inScope(x,U1,A),false,JSON.stringify(x));
});
test('noms de service : deux lundis soir ne se confondent jamais',()=>{
 const l=[svc('2027-01-18','dinner'),svc('2027-01-25','dinner')];assert.deepEqual(l.map(m.serviceName),['lundi 18 janvier soir','lundi 25 janvier soir']);assert.deepEqual(m.byDay([...l,svc('2027-02-01','lunch')]),['Lundi 18 janvier : soir','Lundi 25 janvier : soir','Lundi 1 février : midi']);assert.equal(m.fullDay('2027-01-18'),'Lundi 18 janvier 2027');assert.equal(m.fullDay(''),'');
});
test('contexte refusé : motif propre, distinct du manque de droit, rien à renvoyer',()=>{
 const x=m.explain({code:'42501',message:'CONTEXT'});assert.equal(x.code,'CONTEXT');assert.equal(x.sure,true);assert.match(x.text,/établissement a changé/);assert.notEqual(x.text,m.explain({code:'42501',message:'FORBIDDEN'}).text);
});
test('page hôte : le contexte est figé à l’ouverture et n’est effacé que par une fermeture ou une autre personne',()=>{
 // Contrat lu dans le fichier partagé, sans le modifier : s'il change, l'hôte synthétique du banc doit être revu.
 const s=require('node:fs').readFileSync(path.resolve(__dirname,'../v3-connected-auth.js'),'utf8');
 assert.ok(s.includes("setNotificationContext(Object.freeze({userId:authUser.id,restaurantId:profile.restaurant_id,role:profile.role}));"));assert.ok(s.includes("if(event==='SIGNED_OUT'||session?.user&&session.user.id!==authUser.id)setNotificationContext(null);"));
});
test('période : bornes, trois mois, dates vides, libellés',()=>{
 assert.equal(m.periodError('2027-01-10','2027-01-09',TODAY),'La date de fin est avant la date de début.');assert.ok(m.periodError('','2027-01-09',TODAY));assert.ok(m.periodError('2027-01-10','2027-04-13',TODAY));assert.equal(m.periodError('2027-01-14','2027-04-16',TODAY),'');
 assert.ok(m.periodError('2028-02-10','2028-02-19',TODAY),'au-delà de 400 jours');
 assert.equal(m.range('2027-01-11','2027-01-17'),'du lundi 11 au dimanche 17 janvier inclus');assert.equal(m.addDays('2027-03-28',1),'2027-03-29');assert.equal(m.weekStart('2027-01-17'),'2027-01-11');
});

'use strict';
/* LF-EMAIL-02 — rendu, échappement, réglages et reprise. Transport simulé : aucun réseau, données fictives. */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const shared=f=>import('../supabase/functions/_shared/'+f+'.mjs'),token='a'.repeat(64),base='https://dev.example.test/',NOW=Date.parse('2027-01-10T10:00:00Z');
const draft={date:'2027-01-16',time:'20:00',party:4},settings=async()=>(await shared('lf-reservation-mail')).mailSettings({publicBase:base,assetBase:base+'emails/livefloor/assets',origins:['https://dev.example.test']});
const STATE={confirmed:'confirmed',modified:'confirmed',cancelled:'cancelled',reminder:'confirmed',pending:'pending',rejected:'rejected',expired:'expired',change_superseded:'confirmed'},ALONE=['pending','rejected','expired'];
const job=(event='confirmed',record={},change={})=>({id:'j1',lease:'l1',event,email:'alex@example.test',restaurant:'la-table-fictive',restaurantName:'La Table des Halles',firstName:'Alex',restaurantProfile:{address:'8 place du Marché\n00000 Ville-Exemple',phone:'+33 (0)1 00 00 00 00'},record:{state:STATE[event],reference:'WEB-FAKE',draft,booking:ALONE.includes(event)?null:draft,deadline:'2027-01-16T18:30:00Z',tokenExpiresAt:'2027-01-23T19:00:00Z',canModify:true,canCancel:true,...record},...change});
const render=async(...a)=>(await shared('lf-reservation-mail')).reservationMail(job(...a),token,await settings(),NOW);

test('chaque événement de la file a un message complet, en HTML et en texte',async()=>{
 const {MAIL_EVENTS}=await shared('lf-reservation-mail');assert.deepEqual([...MAIL_EVENTS].sort(),Object.keys(STATE).sort());
 for(const event of MAIL_EVENTS){const m=await render(event);
  assert.doesNotMatch(m.html+m.text+m.subject,/\{\{|undefined|null|\[object|<!--\/?lf:/,event);assert.match(m.html,/lang="fr"/);assert.ok(Buffer.byteLength(m.html)<102*1024);
  for(const part of ['Samedi 16 janvier 2027','20 h 00','4 personnes','WEB-FAKE','La Table des Halles','8 place du Marché 00000 Ville-Exemple']){assert.ok(m.text.includes(part),event+' texte '+part);assert.ok(m.html.includes(part),event+' html '+part);}
  assert.ok(m.text.includes(base+'reservation/live.html?restaurant=la-table-fictive#manage='+token));assert.match(m.text,/Mentions légales : https:\/\/dev\.example\.test\/mentions-legales\.html/);assert.equal(m.fromName,'La Table des Halles via LiveFloor');}
});
test('une demande en attente, refusée ou expirée n’est jamais annoncée comme confirmée',async()=>{
 const p=await render('pending');assert.match(p.subject,/^Demande en attente/);assert.match(p.text,/Elle n’est pas encore confirmée/);assert.match(p.text,/avant le 16 janvier à 19 h 30/);
 for(const e of ['rejected','expired'])assert.match((await render(e)).text,/Aucune table ne vous est réservée/);
 for(const [e,state] of [['pending','pending_change'],['rejected','confirmed'],['expired','confirmed']]){const m=await render(e,{state,booking:{...draft,party:2}});assert.match(m.subject,/^Modification/);assert.match(m.text,/Votre réservation initiale reste conservée/);assert.match(m.text,e==='pending'?/4 personnes/:/2 personnes/);}
 for(const [e,r] of [['confirmed',{state:'pending'}],['confirmed',{booking:null}],['reminder',{state:'pending_change'}],['reminder',{state:'cancelled'}],['cancelled',{state:'confirmed'}],['rejected',{state:'confirmed'}],['unknown',{}],['constructor',{}]])await assert.rejects(render(e,r),x=>x.permanent===true,e);
});
test('le rappel annonce l’heure dès son titre',async()=>{const m=await render('reminder');assert.match(m.html,/C’est bientôt l’heure<\/h1>/);assert.match(m.text,/C’EST BIENTÔT L’HEURE/);});
test('les actions suivent les droits renvoyés par le serveur',async()=>{
 const none=await render('confirmed',{canModify:false,canCancel:false});assert.doesNotMatch(none.html+none.text,/Modifier ma|Annuler ma/);assert.match(none.html,/Consulter ma réservation/);
 const gone=await render('cancelled');assert.doesNotMatch(gone.html+gone.text,/Modifier ma|Annuler ma/);
 const bare=await render('confirmed',{},{restaurantProfile:{phone:'javascript:alert(1)'}});assert.doesNotMatch(bare.html+bare.text,/javascript|Appeler|L’établissement<|tel:/);
 assert.match((await render()).html,/href="tel:\+33100000000"/);
});
test('échappement, en-têtes et champs piégés',async()=>{
 const m=await render('confirmed',{reference:'<b>R</b>{{title}}'},{restaurantName:'<img src=x onerror=alert(1)>"\r\nBcc: x@evil.test',firstName:'{{viewUrl}}<!--lf:call-->',restaurantProfile:{address:'<script>x</script>$&$1'}});
 assert.doesNotMatch(m.html,/<script|<img src=x|<b>R/);assert.match(m.html,/&lt;script&gt;x&lt;\/script&gt;\$&amp;\$1/);assert.match(m.html,/\{\{title\}\}/);assert.match(m.html,/Bonjour \{\{viewUrl\}\}&lt;!--lf:call--&gt;/);assert.doesNotMatch(m.subject+m.fromName,/[\r\n]/);assert.doesNotMatch(m.fromName,/["<>@,;:]/);
 for(const email of ['a@b.test\r\nBcc: c@d.test','a@b.test,c@d.test','x <a@b.test>',null])await assert.rejects(render('confirmed',{},{email}));
});
test('aucune note, allergie, chambre ni coordonnée du client, même si la file en contient',async()=>{
 const m=await render('confirmed',{contact:{firstName:'Alex',lastName:'NOMPRIVE',phone:'0699999999',notes:'ALLERGIE',hotelRoom:'CH204'},booking:{...draft,name:'NOMPRIVE',hotelRoom:'CH204'}},{firstName:undefined});
 assert.match(m.text,/Bonjour Alex/);assert.doesNotMatch(m.html+m.text+m.subject,/NOMPRIVE|0699999999|ALLERGIE|CH204/);
});
test('aucun traceur : images et liens seulement depuis notre origine',async()=>{
 for(const event of Object.keys(STATE)){const {html}=await render(event);
  for(const [,src] of html.matchAll(/<img[^>]*src="([^"]+)"/g))assert.ok(src.startsWith(base+'emails/livefloor/assets/icons/'),src);
  for(const [,href] of html.matchAll(/<a[^>]*href="([^"]+)"/g))assert.ok(href.startsWith(base)||href.startsWith('tel:'),href);
  for(const tag of html.match(/<img[^>]*>/g)){assert.match(tag,/ alt=""/);assert.ok(Number(tag.match(/width="(\d+)"/)[1])>=16);}
  assert.doesNotMatch(html,/<script|<form|utm_|url\(http|@import/i);}
});
test('réglages, jeton et lien expiré refusés',async()=>{
 const {mailSettings,reservationMail}=await shared('lf-reservation-mail'),ok=await settings();
 for(const [publicBase,assetBase] of [['http://dev.example.test/',base],['https://u:p@dev.example.test/',base],[base+'?a=1',base],['',base],[base,'https://dev.example.test.evil.test/'],[base,''],['https://dev.example.test.evil.test/','https://dev.example.test.evil.test/'],['https://sub.dev.example.test/','https://sub.dev.example.test/'],['https://dev.example.test:8443/','https://dev.example.test:8443/']])assert.throws(()=>mailSettings({publicBase,assetBase,origins:['https://dev.example.test']}),publicBase);
 for(const origins of [undefined,[],'https://dev.example.test',['*'],['https://dev.example.test/']])assert.throws(()=>mailSettings({publicBase:base,assetBase:base,origins}));
 for(const bad of ['',token.toUpperCase(),'x'.repeat(64)])assert.throws(()=>reservationMail(job(),bad,ok,NOW));assert.throws(()=>reservationMail(job('confirmed',{tokenExpiresAt:'2027-01-10T09:59:00Z'}),token,ok,NOW));assert.throws(()=>reservationMail(job('confirmed',{},{restaurant:'../x'}),token,ok,NOW));
 for(const d of [{date:'2027-02-30'},{time:'24:00'},{party:0},{party:'4'}])assert.throws(()=>reservationMail(job('confirmed',{booking:{...draft,...d}}),token,ok,NOW));
});
async function fixture({jobs,answer={},...options}){
 const [{createMailWorker},{encryptToken}]=await Promise.all([shared('rm015-mail'),shared('rm015-crypto')]),keys={v1:'07'.repeat(32)},calls=[],sent=[];for(const j of jobs)j.tokenCipher=await encryptToken(keys,'v1',j.restaurant,token);
 const {mailSettings,reservationMail}=await shared('lf-reservation-mail'),handler=createMailWorker({enabled:true,keys,workerSecret:'s'.repeat(64),publicBase:base,prepare:()=>mailSettings({publicBase:base,assetBase:base,origins:['https://dev.example.test']}),render:(j,t,s)=>reservationMail(j,t,s,NOW),rpc:async(_,a)=>{calls.push(a.p_action);return answer[a.p_action]||{data:a.p_action==='protocol'?{version:2}:a.p_action==='claim'?jobs:{accepted:true},error:null};},sendMessage:async(m,o)=>{sent.push({m,o});return {id:'x'};},...options});
 const r=await handler(new Request('https://w.example.test',{method:'POST',headers:{authorization:'Bearer '+'s'.repeat(64)}}));return {status:r.status,body:await r.json(),calls,sent};
}
test('worker : rappel relu juste avant l’envoi, panne du rappel sans effet sur les confirmations',async()=>{
 let r=await fixture({jobs:[job('reminder')],reminders:()=>true});assert.deepEqual(r.calls,['protocol','remind','claim','verify','ack']);assert.equal(r.sent[0].o.idempotencyKey,'rm015-j1');
 let turn=0;r=await fixture({jobs:[job('reminder'),job()],reminders:()=>true,answer:{get verify(){return {data:{accepted:turn++>0},error:null};}}});assert.equal(r.sent.length,1);assert.match(r.sent[0].m.subject,/confirmée/);assert.equal(r.body.skipped,1);
 r=await fixture({jobs:[job()],reminders:()=>true,answer:{remind:{data:null,error:{code:'42501'}}}});assert.deepEqual(r.body,{delivered:1,failed:0,skipped:0,reminderError:true});
 r=await fixture({jobs:[job()]});assert.deepEqual(r.calls,['protocol','claim','verify','ack']);
 // Message remplacé juste avant l’envoi, même ordinaire.
 r=await fixture({jobs:[job()],answer:{verify:{data:{accepted:false},error:null}}});assert.equal(r.sent.length,0);assert.equal(r.body.skipped,1);
});
test('worker : rappels coupés, un rappel déjà en file ou déjà réservé ne part pas, les confirmations continuent',async()=>{
 for(const reminders of [undefined,()=>false,()=>undefined,()=>'true']){const r=await fixture({jobs:[job('reminder'),job()],reminders});assert.equal(r.sent.length,1,String(reminders));assert.match(r.sent[0].m.subject,/confirmée/);assert.ok(!r.calls.includes('remind')&&!r.calls.includes('fail'));assert.equal(r.calls.filter(c=>c==='ack').length,1);}
 // Coupure pendant le traitement : actif à la réservation du message, coupé juste avant l’envoi.
 let on=true;const r=await fixture({jobs:[job('reminder')],reminders:()=>on,answer:{get verify(){on=false;return {data:{accepted:true},error:null};}}});assert.deepEqual(r.calls,['protocol','remind','claim','verify']);assert.equal(r.sent.length,0);assert.equal(r.body.skipped,1);
});
test('worker : sans verdict positif de la base, aucun message ne part',async()=>{
 const verdicts=[{data:null,error:{code:'42501'}},{data:null,error:{code:'500'}},{data:null,error:null},{data:{},error:null},{data:{accepted:'true'},error:null},{data:{accepted:1},error:null},{data:{accepted:true},error:{code:'500'}}];
 for(const event of ['confirmed','modified','cancelled','pending','reminder'])for(const verify of verdicts){const r=await fixture({jobs:[job(event)],reminders:()=>true,answer:{verify}});assert.equal(r.sent.length,0,event+' '+JSON.stringify(verify));assert.equal(r.body.failed,1);assert.deepEqual(r.calls.slice(-2),['verify','fail']);assert.ok(!r.calls.includes('ack'));}
 // Appel interrompu : même règle.
 const cut=await fixture({jobs:[job()],answer:{get verify(){throw Error('coupure');}}});assert.equal(cut.sent.length,0);assert.equal(cut.body.failed,1);
});
test('worker : base sans le contrat attendu, rien n’est lu ni consommé',async()=>{
 for(const protocol of [{data:null,error:{code:'42501'}},{data:{version:1},error:null},{data:{version:'2'},error:null},{data:null,error:null},{data:{accepted:false},error:null}]){const r=await fixture({jobs:[job()],reminders:()=>true,answer:{protocol}});assert.equal(r.status,503);assert.deepEqual(r.body,{error:'EMAIL_PROTOCOL'});assert.deepEqual(r.calls,['protocol']);assert.equal(r.sent.length,0);}
});
test('worker : un réglage absent ne consomme aucun message',async()=>{
 const r=await fixture({jobs:[job()],reminders:()=>true,prepare:()=>{throw Error('x');}});assert.equal(r.status,503);assert.deepEqual(r.calls,[]);assert.deepEqual(r.sent,[]);
 const entry=fs.readFileSync(path.join(__dirname,'../supabase/functions/rm015-mail/index.ts'),'utf8');assert.match(entry,/RM015_EMAIL_ENABLED'\)==='true'/);assert.match(entry,/reminders:\(\)=>env\('RM015_REMINDERS_ENABLED'\)==='true'/);assert.match(entry,/RM015_ALLOWED_ORIGINS/);assert.match(entry,/PROJECT_URL='https:\/\/lykoybacslvmhtzftqsf\.supabase\.co'/);assert.doesNotMatch(entry,/@livefloor/);
});
test('transport : expéditeur nommé, clé stable, refus temporaire distingué du refus définitif',async()=>{
 const {resendTransport}=await shared('rm015-mail'),seen=[];const send=(status,body={id:'fictif'},from='reservations@example.test')=>resendTransport({apiKey:'fictive',from,fetcher:async(url,o)=>{seen.push({url,...o,body:JSON.parse(o.body)});return new Response(JSON.stringify(body),{status});}})({...message},{idempotencyKey:'rm015-j1'}),message=await render();
 assert.deepEqual(await send(200),{id:'fictif'});assert.equal(seen[0].body.from,'"La Table des Halles via LiveFloor" <reservations@example.test>');assert.equal(seen[0].headers['Idempotency-Key'],'rm015-j1');assert.equal(seen[0].redirect,'error');assert.ok(seen[0].body.text&&seen[0].body.html);
 for(const status of [401,403,408,429,500,503])await assert.rejects(send(status),e=>!e.permanent,String(status));for(const status of [400,422])await assert.rejects(send(status),e=>e.permanent===true,String(status));
 await assert.rejects(send(409,{name:'concurrent_idempotent_requests'}),e=>!e.permanent);await assert.rejects(send(409,{name:'invalid_idempotent_request'}),e=>e.permanent===true);
 assert.deepEqual([...new Set(seen.map(x=>x.url))],['https://api.resend.com/emails'],'une seule destination');
});
test('la proposition SQL garde sa base vérifiée et n’active rien',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8'),sql=read('supabase/proposals/lf-email-02-reminder/v1.PROPOSAL.sql'),down=read('supabase/proposals/lf-email-02-reminder/v1.ROLLBACK.sql'),old=read('supabase/migrations/20261120074140_rm015_public_restaurant_profile.sql');
 const pick=t=>t.slice(t.indexOf('create or replace function public.rm015_mail_v1'),t.indexOf('end $$;',t.indexOf('create or replace function public.rm015_mail_v1')));assert.equal(pick(down),pick(old));
 const code=sql.replace(/--.*$/gm,'');assert.doesNotMatch(code+down.replace(/--.*$/gm,''),/cron\.|net\.http|vault|grant execute|grant rm015_public_writer/i);assert.ok(!fs.readdirSync(path.join(__dirname,'../supabase/migrations')).some(f=>/lf.?email/.test(f)));
});
test('modèles #403 : coquille à jour quand la bibliothèque est présente',{skip:!fs.existsSync(path.join(__dirname,'../emails/livefloor/node_modules/mjml'))&&'bibliothèque #403 absente de DEV'},()=>{require('node:child_process').execFileSync(process.execPath,[path.join(__dirname,'../scripts/email/build-reservation-shell.mjs'),path.join(__dirname,'../emails/livefloor'),'--check']);});

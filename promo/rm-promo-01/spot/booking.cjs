'use strict';
// RM-PROMO-01 spot — parcours de réservation « connecté » filmé sur copie locale, service de réservation simulé
// en mémoire (aucune base, aucun e-mail, aucun appel externe). Restaurant et client fictifs.
// Usage : node promo/rm-promo-01/spot/booking.cjs [dossier]
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../../..'),out=path.resolve(process.argv[2]||path.join(__dirname,'captures-hd'));
const cover=fs.readFileSync(path.join(__dirname,'cover','cover.webp'));
const coverPath='6a750000-0000-4000-8000-000000000001/6a750000-0000-4000-8000-0000000000c1.webp';
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const day='2032-11-08',serverTime=day+'T15:00:00Z',calls=[],external=[],errors=[];
let record=null;
function api(body){
 calls.push(body.action);const {action,draft,contact}=body;
 if(action==='profile')return {name:'Le Jardin',today:day,serverTime,maxParty:8,leadMinutes:30,horizonDays:60,hotelGuestsEnabled:false,pendingMinutes:30,
  coverPath,coverAlt:'Salle du restaurant',privacyNotice:'Données utilisées uniquement pour gérer votre réservation.',privacyContact:'contact@exemple.invalid',cancellationNotice:'Annulation possible jusqu’à 1 heure avant.',address:'12 rue des Tilleuls'};
 if(action==='availability'){const evening=draft.service!=='lunch';
  return {serverTime,slots:(evening?['19:30','20:00','20:30','21:00']:['12:00','12:30','13:00']).map((time,i)=>({available:i!==2,time}))};}
 if(action==='hold'){record={reference:'WEB-7A3F92C41B0E',state:'draft',version:1,draft,canModify:true,canCancel:true,deadline:new Date(Date.parse(serverTime)+10*60000).toISOString()};return record;}
 if(action==='recover')return record;
 if(action==='release'){record={...record,state:'expired'};return record;}
 if(action==='submit'){record={...record,state:'confirmed',version:2,contact,booking:{...draft},managementToken:'a'.repeat(48),canModify:true,canCancel:true,emailStatus:'disabled'};return record;}
 if(action==='read')return record;
 throw Error('action '+action);
}
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://x');
 if(u.pathname==='/__promo-booking'){let b='';req.on('data',c=>b+=c);req.on('end',()=>{try{const data=api(JSON.parse(b));res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data}));}catch(e){res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({error:{message:e.message}}));}});return;}
 if(u.pathname.startsWith('/storage/v1/object/public/rm015-covers/'))return res.writeHead(200,{'Content-Type':'image/webp'}).end(cover);
 let file=decodeURIComponent(u.pathname).slice(1);if(!file||file.endsWith('/'))file+='index.html';
 if(file.split('/').some(p=>p.startsWith('.')))return res.writeHead(404).end();
 fs.readFile(path.join(root,file),(e,v)=>e?res.writeHead(404).end():res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(v));
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch();fs.mkdirSync(out,{recursive:true});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3.334,isMobile:true,hasTouch:true,serviceWorkers:'block',locale:'fr-FR',timezoneId:'Europe/Paris'});
  await ctx.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==origin){external.push(u.href);return route.abort();}
   if(u.pathname==='/reservation/runtime.json')return route.fulfill({json:{schema:1,channel:'dev',activated:true,api:'/__promo-booking',allowedApiOrigin:origin}});
   return route.continue();});
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));
  await p.clock.setFixedTime(new Date(serverTime));
  const shot=async n=>{await p.waitForTimeout(700);await p.screenshot({path:path.join(out,n+'.png')});console.log('capture',n);};
  await p.goto(origin+'/reservation/live.html?restaurant=le-jardin');
  await p.locator('.slots input').first().waitFor({state:'attached'});
  await shot('book-0-home');
  await p.getByLabel('Soir',{exact:false}).check().catch(()=>{});
  await p.getByLabel('2',{exact:true}).check();await p.locator('.slots input:not(:disabled)').first().waitFor({state:'attached'});
  await p.locator('.slots input:not(:disabled)').nth(1).check();await p.locator('.rmPortalSelection').waitFor({state:'visible'});
  await p.locator('.rmPortalSelection').scrollIntoViewIfNeeded();await shot('book-1-slot');
  await p.getByRole('button',{name:/^Continuer/}).click();await p.getByLabel('Prénom *',{exact:true}).waitFor();
  await p.getByLabel('Prénom *',{exact:true}).fill('Claire');await p.getByLabel('Nom *',{exact:true}).fill('Vasseur');
  if(await p.locator('#email').count())await p.getByLabel('Email *',{exact:true}).fill('claire@exemple.invalid');
  await p.getByLabel('J’accepte les conditions',{exact:false}).check();await p.evaluate(()=>scrollTo(0,0));await shot('book-2-contact');
  await p.getByRole('button',{name:/Vérifier ma demande/}).click();
  await p.getByRole('button',{name:'Confirmer ma réservation',exact:true}).waitFor();await shot('book-3-review');
  await p.getByRole('button',{name:'Confirmer ma réservation',exact:true}).click();
  await p.waitForTimeout(1500);await p.evaluate(()=>scrollTo(0,0));await shot('book-4-confirmed');
 }finally{console.log(JSON.stringify({calls,external,errors}));await browser.close();server.close();if(external.length||errors.length)process.exitCode=1;}
})();

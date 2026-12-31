'use strict';
// Banc navigateur commun aux tests du poste Réception : vraies pages, vrai code Edge, PostgreSQL jetable, aucune sortie réseau.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const {resolve,relative,extname} = require('node:path');
const {chromium} = require('playwright');
const {edgeUrl,managerOrigin,stationOrigin,manager,token,root} = require('../../postgres/lf366-hotel-post-support.cjs');
const mime = {'.png':'image/png','.webmanifest':'application/manifest+json','.json':'application/json','.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
const pass = label => console.log('PASS '+label);
const day = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(Date.now()+86400000);
const gestion = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gestion</title>
<link rel="stylesheet" href="/ui/tokens.css"><style>body{margin:0;padding:16px;background:var(--rmds-canvas);color:var(--rmds-text);font-family:var(--rmds-font)}main{max-width:1180px;margin:auto}summary{min-height:44px}</style>
<script src="/vendor/qrcode-generator-1.4.4.js"></script><main id="mount"></main><script type="module">
import {mountHotelReceptionManagement} from '/ui/reception-hotel/hotel-reception-manager.mjs';
const q=new URLSearchParams(location.search),user=q.get('user');
const supabase={auth:{getSession:async()=>({data:{session:{user:{id:user},access_token:q.get('token')}}})}};
window.mounted=await mountHotelReceptionManagement(document.getElementById('mount'),supabase,user,{listed:q.get('listed')!=='non'});await window.mounted?.ready;document.body.dataset.ready=String(Boolean(window.mounted));
</script></html>`;
// `files` : racine servie ; `pages` : réponses de test par adresse ; `flags` : drapeaux allumés sur la page du poste.
const bench = {handler:null,cut:null,hold:null,calls:[],errors:[],files:root,pages:new Map([[managerOrigin+'/gestion-fixture',gestion]]),flags:['reception','post']};
async function route(r) {
  const req = r.request(), url = new URL(req.url());
  if (req.url()===edgeUrl) {
    const headers = await req.allHeaders(), body = req.postData();
    if (req.method()==='POST') { bench.calls.push({operation:JSON.parse(body).operation,origin:headers.origin,body}); assert.equal(headers.cookie,undefined); }
    if (bench.hold?.[0]===JSON.parse(body??'{}').operation) await bench.hold[1];
    if (bench.cut==='avant') return r.abort();
    const reply = await bench.handler(new Request(edgeUrl,{method:req.method(),headers:{Origin:headers.origin,...(headers['content-type']?{'Content-Type':headers['content-type']}:{}),
      ...(headers.authorization?{Authorization:headers.authorization}:{})},...(req.method()==='POST'?{body}:{})}));
    if (bench.cut && req.method()==='POST' && [JSON.parse(body).operation,JSON.parse(body).operation+':'+JSON.parse(body).action].includes(bench.cut)) { bench.cut = null; return r.abort(); } // réponse perdue
    return r.fulfill({status:reply.status,headers:Object.fromEntries(reply.headers),body:await reply.text()});
  }
  const fixed = bench.pages.get(url.origin+url.pathname);
  if (fixed) return r.fulfill({status:200,contentType:mime[extname(url.pathname)]??'text/html',body:fixed});
  const file = resolve(bench.files,'.'+url.pathname);
  if (![managerOrigin,stationOrigin].includes(url.origin) || relative(bench.files,file).startsWith('..') || !mime[extname(file)]) return r.abort();
  const data = await readFile(file).catch(()=>null);
  if (data===null) return r.fulfill({status:404,body:'absent'});
  return r.fulfill({status:200,contentType:mime[extname(file)],body:url.pathname==='/reception-hotel-dev.html'
    ? bench.flags.reduce((html,flag)=>html.replace(`restomanager-hotel-${flag}" content="off"`,`restomanager-hotel-${flag}" content="on"`),data.toString()) : data});
}
const shot = (page,name) => process.env.LF366_SHOTS ? page.screenshot({path:`${process.env.LF366_SHOTS}/${name}.png`}) : null;
// Rien ne déborde, et chaque commande visible fait au moins 44 px de haut.
async function layout(page,label,region = 'body') {
  const issues = await page.evaluate(region => {
    const dialog = document.querySelector('dialog[open]'), scope = dialog ?? document.querySelector(region), out = [];
    const strip = n => { for (let e = n.parentElement; e; e = e.parentElement) if (['auto','scroll'].includes(getComputedStyle(e).overflowX)) return true; return false; }; // bande défilante
    if (document.documentElement.scrollWidth>innerWidth+1) out.push('débordement '+document.documentElement.scrollWidth);
    if (dialog && dialog.scrollWidth>dialog.clientWidth+1) out.push('débordement du panneau');
    for (const n of scope.querySelectorAll('button,summary,.hrm-checks label,input:not([type=checkbox])')) {
      const b = n.getBoundingClientRect();
      if (b.width && b.height && getComputedStyle(n).visibility!=='hidden' && (b.height<43.5 || !strip(n) && (b.left<-1 || b.right>innerWidth+1))) out.push(`${n.textContent.trim().slice(0,30)||n.name} ${Math.round(b.width)}×${Math.round(b.height)}`);
    }
    return out;
  },region);
  assert.deepEqual(issues,[],label);
}

async function launch() {
  // Aucune sortie réseau possible, même pour un appel émis pendant la fermeture d'une page.
  const browser = await chromium.launch({args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});
  const context = async (width,height,extra = {}) => {
    const c = await browser.newContext({viewport:{width,height},serviceWorkers:'block',...extra});
    c.setDefaultTimeout(8000);
    c.on('page',p=>p.on('pageerror',e=>bench.errors.push(e.message)));
    await c.route('**/*',r=>route(r).catch(e=>{bench.errors.push(e.message);return r.abort().catch(()=>{});}));
    return c;
  };
  const openGestion = async (c,user = manager,query = '') => {
    const page = await c.newPage();
    await page.goto(`${managerOrigin}/gestion-fixture?user=${user}&token=${token(user)}${query}`);
    await page.locator('body[data-ready]').waitFor();
    return page;
  };
  const failed = async () => { if (bench.errors.length) console.error('Erreurs page :',bench.errors); if (process.env.LF366_SHOTS) for (const [i,p] of browser.contexts().flatMap(c=>c.pages()).entries()) await p.screenshot({path:`${process.env.LF366_SHOTS}/echec-${process.pid}-${i}.png`}); };
  return {browser,context,openGestion,failed};
}
module.exports = {bench,launch,shot,layout,pass,day};

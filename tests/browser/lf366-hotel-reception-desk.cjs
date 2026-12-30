'use strict';

const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve, relative, extname } = require('node:path');
const { chromium } = require('playwright');

const root = resolve(__dirname,'../..');
const origin = 'https://hotel-pin-fixture.example.invalid';
const edge = 'https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/rm-hotel-reception';
const post = 'a'.repeat(64), code = 'b'.repeat(64);
const employeeA = '36600000-0000-4000-8000-000000000011', employeeB = '36600000-0000-4000-8000-000000000012';
const tokenA = 'c'.repeat(64), tokenB = 'd'.repeat(64);
const paris = new Intl.DateTimeFormat('sv-SE',{ timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit' });
const flags = { session:true,booking:false,placement:false,tables:false,install:false,release:false,admin:false,rank:false,notifications:false };
const ctx = { version:1,scope:'hotel_reception',booking:false,placement:false,tables:false,notificationsRead:true,notificationsWrite:false };
const mime = { '.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml' };

async function simulate(browser,width) {
  const context = await browser.newContext({ viewport:{width,height:900}, serviceWorkers:'block' });
  const calls = [];
  let current = null, paired = false;
  await context.route('**/*',async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.href === edge) {
      const headers = { 'access-control-allow-origin':origin,'access-control-allow-methods':'POST,OPTIONS','access-control-allow-headers':'content-type' };
      if (req.method()==='OPTIONS') return route.fulfill({status:204,headers});
      if (req.headers().authorization || req.headers().cookie) throw Error('Hotel transport must not send a cookie or bearer');
      const x = req.postDataJSON();
      calls.push(x.operation === 'desk' ? 'desk:' + x.action : x.operation);
      const send = (status,result) => route.fulfill({status,headers,json:result});
      const deny = () => send(403,{ok:false});
      if (x.operation==='pair') {
        if (paired || x.code!==code) return deny();
        paired=true; return send(200,{ok:true,credential:post});
      }
      if (x.post!==post) return deny();
      if (x.operation==='open') {
        if (x.employee===employeeA && x.pin==='1234') current=tokenA;
        else if (x.employee===employeeB && x.pin==='8765') current=tokenB;
        else return deny();
        return send(200,{ok:true,token:current});
      }
      if (x.operation==='close') { if (x.token===current) current=null; return send(200,{ok:true}); }
      if (!current || x.token!==current) return deny();
      const a=current===tokenA;
      if (x.operation==='session') return send(200,{ok:true,scope:'hotel_reception',employee:{
        id:a?employeeA:employeeB,label:a?'Agent Hôtel Alpha':'Agent Hôtel Bravo',
      },expiresAt:new Date(Date.now()+60000).toISOString(),rights:flags});
      if (x.operation==='desk' && x.action==='context') return send(200,{ok:true,data:ctx});
      if (x.operation==='desk' && x.action==='notifications') return send(200,{ok:true,data:[]});
      if (x.operation==='desk' && x.action==='reservations') return send(200,{ok:true,data:[{
        id:a?employeeA:employeeB, type:'hotel', client:a?'Dossier Alpha':'Dossier Bravo', hotelRoom:a?'301':'302',
        guests:2, date:paris.format(), time:'20:00', status:'reserved', details:'',
      }]});
      return deny();
    }
    if (url.origin !== origin) return route.abort();
    const file=resolve(root,'.'+url.pathname);
    if (relative(root,file).startsWith('..') || !mime[extname(file)]) return route.abort();
    try {
      let data=await readFile(file,'utf8');
      if (url.pathname==='/reception-hotel-dev.html' && url.searchParams.get('armed')==='test') {
        data=data.replace('name="restomanager-hotel-reception" content="off"','name="restomanager-hotel-reception" content="on"');
      }
      return route.fulfill({status:200,contentType:mime[extname(file)],body:data});
    } catch { return route.fulfill({status:404,body:'missing'}); }
  });
  try {
    const page=await context.newPage();
    await page.goto(origin+'/reception-hotel-dev.html');
    await page.getByText('Ce poste est désarmé.').waitFor();
    assert.deepEqual(calls,[]);
    await page.goto(origin+'/reception-hotel-dev.html?armed=test');
    await page.getByLabel('Code d’association').fill(code);
    await page.getByRole('button',{name:'Associer le poste'}).click();

    async function select(employee) {
      await page.getByLabel('Référence fournie par le responsable').fill(employee);
      await page.getByRole('button',{name:'Ouvrir le choix du PIN'}).click();
      await page.getByRole('button',{name:/Profil Réception/}).click();
    }
    async function pin(value) {
      for(const digit of value) await page.locator('.rmemp-keys [data-digit="'+digit+'"]').click();
    }
    await select(employeeA);
    await pin('0123');
    await page.getByText('Code incorrect. Réessayez.').waitFor();
    await pin('1234');
    await page.getByRole('heading',{name:'Dossier Alpha'}).waitFor();
    await page.getByRole('button',{name:/Agent Hôtel Alpha/}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Confirmer la réservation'}).count(),0);
    assert.equal(await page.locator('[data-v="book"]').first().isVisible(),false);
    await page.keyboard.press('Alt+n');
    assert.equal(await page.locator('[data-pane="book"]').isVisible(),false);
    await page.getByRole('button',{name:'Changer de profil'}).click();
    await page.getByLabel('Référence fournie par le responsable').waitFor();
    assert.equal(await page.getByText('Dossier Alpha').count(),0);
    assert.equal(current,null);
    await select(employeeB);
    await pin('8765');
    await page.getByRole('heading',{name:'Dossier Bravo'}).waitFor();
    await page.getByRole('button',{name:/Agent Hôtel Bravo/}).click();
    await page.getByRole('button',{name:/Verrouiller/}).click();
    await page.getByRole('button',{name:/Profil Réception/}).waitFor();
    assert.equal(await page.getByText('Dossier Bravo').count(),0);
    assert.equal(current,null);
    await page.getByRole('button',{name:/Profil Réception/}).click();
    await pin('8765');
    await page.getByRole('heading',{name:'Dossier Bravo'}).waitFor();
    current=null;
    await page.getByRole('button',{name:/Agent Hôtel Bravo/}).click();
    await page.getByRole('button',{name:/Actualiser/}).click();
    await page.getByLabel('Référence fournie par le responsable').waitFor();
    assert.equal(await page.getByText('Dossier Bravo').count(),0);
    assert.ok(calls.every(name=>['pair','open','session','close','desk:context','desk:reservations','desk:notifications'].includes(name)));
    console.log('PASS Hôtel Chromium '+width+' px : code, PIN négatif, suivi, changement, verrouillage et consultation');
  } finally { await context.close(); }
}
(async()=>{
  const browser=await chromium.launch({headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});
  try { for(const width of [390,1280]) await simulate(browser,width); }
  finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });

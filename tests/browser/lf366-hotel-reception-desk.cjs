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
      calls.push(['desk','booking'].includes(x.operation) ? x.operation + ':' + x.action : x.operation);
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
    assert.ok(calls.every(name=>['pair','open','session','close','desk:context','desk:reservations','desk:notifications','booking:context'].includes(name)));
    console.log('PASS Hôtel Chromium '+width+' px : code, PIN négatif, suivi, changement, verrouillage et consultation');
  } finally { await context.close(); }
}

// Écriture au PIN : vraie forme Edge (edge.mjs), base simulée. Le contrat SQL est testé à part sur PostgreSQL.
async function reserve(browser,width) {
  const { hotelReceptionHandler } = await import('../../supabase/proposals/lf366-hotel-reception-pin/edge.mjs');
  const context = await browser.newContext({ viewport:{width,height:900}, serviceWorkers:'block' });
  const rights = { [employeeA]:['create','edit','cancel'], [employeeB]:['create'] };
  const tomorrow = paris.format(Date.now()+86400000), open = { enabled:true,start:'12:00',end:'14:30' };
  const rows = [], receipts = new Map(), wrote = [], errors = [];
  let active = null, lose = false, version = 0, armed = true, down = false;
  const voided = new Set();
  const nextId = n => '36600000-0000-4000-8000-'+String(n).padStart(12,'0');
  const civil = value => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',dateStyle:'short',timeStyle:'short'}).format(new Date(value)).split(' ');
  const project = row => ({ type:'hotel',status:'reserved',timeChangedByRestaurant:false,...row });
  const handler = hotelReceptionHandler({ enabled:true,deskEnabled:true,bookingEnabled:true,managerOrigin:'https://dev.livefloor.fr',stationOrigin:origin,pepper:'1'.repeat(64),
    verifyManager:async()=>null, db:{
      pair:async()=>({ok:true,credential:post}), close:async()=>{active=null;return {ok:true};},
      open:async(_,employee)=>{active=employee;return {ok:true,token:employee===employeeA?tokenA:tokenB};},
      session:async()=>({ok:true,scope:'hotel_reception',employee:{id:active,label:active===employeeA?'Agent Hôtel Alpha':'Agent Hôtel Bravo'},expiresAt:new Date(Date.now()+60000).toISOString(),rights:flags}),
      desk:async(_,__,action)=>({ok:true,data:action==='context'?ctx:action==='reservations'?rows.map(({editVersion,...row})=>row):[]}),
      booking:async(_,__,action,key,input)=>{
        if(down)throw Error('service indisponible');
        const own=rights[active];
        if(!armed||['create','edit','cancel'].includes(action)&&!own.includes(action))return {ok:false};
        if(action==='context')return {ok:true,data:{version:1,scope:'hotel_reception',scope_tag:'e'.repeat(64),booking:true,rights:own,placement:false,tables:false,
          hours:{duration:90,weeklySchedule:null,shifts:{lunch:open,dinner:{enabled:true,start:'19:00',end:'21:30'}}}}};
        if(action==='reservations')return {ok:true,data:rows};
        if(action==='availability')return {ok:true,data:input.starts.map(start=>({start,state:civil(start)[1]==='12:30'?'fully_booked':'available'}))};
        wrote.push({action,key,input,by:active});
        if(action==='settle'){
          const receipt=receipts.get(key);
          if(!receipt){voided.add(key);return {ok:true,data:{ok:true,state:'void'}};}
          return {ok:true,data:{...receipt,state:'recorded'}};
        }
        if(voided.has(key))return {ok:true,data:{ok:false,state:'void'}};
        if(lose==='avant'){lose=false;throw Error('demande perdue avant écriture');}
        if(!receipts.has(key)){
          const row=rows.find(r=>r.id===input.id);
          if(action==='create'){
            const [date,time]=civil(input.start);
            rows.push(project({id:nextId(100+rows.length),client:input.name||'Chambre '+input.room,hotelRoom:input.room,guests:input.guests,date,time,details:input.notes,editVersion:nextId(900+ ++version)}));
            receipts.set(key,{ok:true,operation:action,reservation:{id:rows.at(-1).id,date,time,status:'reserved'}});
          }else if(row.editVersion!==input.version)return {ok:true,data:{ok:false,state:'stale'}};
          else if(input.room==='999')return {ok:true,data:{ok:false,state:'room_conflict'}};
          else{
            if(action==='cancel')Object.assign(row,{status:'cancelled',editVersion:undefined});
            else Object.assign(row,{client:input.name,hotelRoom:input.room,guests:input.guests,editVersion:nextId(900+ ++version)});
            receipts.set(key,{ok:true,operation:action,reservation:{id:row.id,date:row.date,time:row.time,status:row.status}});
          }
        }
        if(lose){lose=false;throw Error('réponse perdue après écriture');}
        return {ok:true,data:receipts.get(key)};
      } } });
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.href===edge){
      const reply=await handler(new Request(edge,{method:req.method(),headers:{Origin:origin,'Content-Type':'application/json'},...(req.method()==='POST'?{body:req.postData()}:{})}));
      return route.fulfill({status:reply.status,headers:Object.fromEntries(reply.headers),body:await reply.text()});
    }
    const file=resolve(root,'.'+url.pathname);
    if(url.origin!==origin||relative(root,file).startsWith('..')||!mime[extname(file)])return route.abort();
    try{
      let data=await readFile(file,'utf8');
      if(url.pathname==='/reception-hotel-dev.html')data=data.replace('name="restomanager-hotel-reception" content="off"','name="restomanager-hotel-reception" content="on"');
      return route.fulfill({status:200,contentType:mime[extname(file)],body:data});
    }catch{return route.fulfill({status:404,body:'missing'});}
  });
  try{
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/reception-hotel-dev.html');
    await page.getByLabel('Code d’association').fill(code);
    await page.getByRole('button',{name:'Associer le poste'}).click();
    const enter=async(employee,value)=>{
      await page.getByLabel('Référence fournie par le responsable').fill(employee);
      await page.getByRole('button',{name:'Ouvrir le choix du PIN'}).click();
      await page.getByRole('button',{name:/Profil Réception/}).click();
      for(const digit of value)await page.locator('.rmemp-keys [data-digit="'+digit+'"]').click();
      await page.getByRole('heading',{name:'Réservations',exact:true}).waitFor();
    };
    await enter(employeeA,'1234');
    await page.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
    await page.locator('nav [data-v="book"]').click();
    await page.locator('[data-pane="book"] [name="room"]').fill('305');
    await page.locator('[data-pane="book"] [name="name"]').fill('Client fictif');
    await page.locator('[data-act="day"][data-v="'+tomorrow+'"]').click();
    await page.locator('[data-act="service"][data-v="lunch"]').click();
    assert.equal(await page.locator('[data-act="time"][data-v="12:30"]').isDisabled(),true);
    await page.locator('[data-act="time"][data-v="13:00"]:enabled').click();
    await page.locator('[name="allergies"]').fill('Arachides');
    if(process.env.LF366_SHOTS)await page.screenshot({path:process.env.LF366_SHOTS+'/reserver-'+width+'.png',fullPage:true});
    lose=true;
    await page.getByRole('button',{name:'Confirmer la réservation'}).click();
    await page.getByRole('button',{name:'Réessayer la confirmation'}).click();
    await page.getByRole('heading',{name:'Réservation confirmée'}).waitFor();
    assert.equal(rows.length,1,'réponse perdue : pas de doublon');
    const sent=action=>wrote.filter(w=>w.action===action);
    assert.equal(sent('create').length,1,'jamais renvoyée : l’issue est demandée au serveur');
    assert.equal(sent('settle')[0].key,sent('create')[0].key);
    assert.match(rows[0].details,/ALLERGIES À VÉRIFIER : Arachides/);
    assert.deepEqual([rows[0].date,rows[0].time],[tomorrow,'13:00']);
    assert.doesNotMatch(JSON.stringify(wrote),/table|restaurant|employee|duration/i);
    await page.getByRole('button',{name:'Voir dans le suivi'}).click();
    if(process.env.LF366_SHOTS)await page.screenshot({path:process.env.LF366_SHOTS+'/suivi-'+width+'.png',fullPage:true});
    await page.locator('[data-act="edit"]').first().click();
    const dialog=page.locator('dialog');
    await dialog.locator('[name="room"]').fill('999');
    await dialog.getByRole('button',{name:'Enregistrer'}).click();
    await dialog.getByText('Cette chambre a déjà une réservation sur ce créneau.').waitFor();
    await dialog.locator('[name="room"]').fill('306');
    lose=true;
    await dialog.getByRole('button',{name:'Enregistrer'}).click();
    await dialog.getByText(/Action non confirmée/).waitFor();
    await dialog.getByRole('button',{name:'Enregistrer'}).click();
    await page.getByText('Réservation modifiée.').waitFor();
    const edits=sent('edit').filter(w=>w.input.room==='306');
    assert.equal(edits.length,1,'modification retrouvée, jamais renvoyée');
    assert.equal('start' in edits[0].input||'notes' in edits[0].input,false,'champs inchangés non réécrits');
    assert.equal(rows[0].hotelRoom,'306');
    assert.equal(await page.locator('[data-act="notify"]:visible').count(),0);
    // Bravo ne peut que créer.
    await page.getByRole('button',{name:'Changer de profil'}).click();
    await enter(employeeB,'8765');
    await page.locator('[data-act="filter"][data-v="all"]').click();
    await page.getByRole('heading',{name:'Client fictif'}).waitFor();
    assert.equal(await page.locator('[data-act="edit"]:visible,[data-act="cancel"]:visible').count(),0);
    assert.equal(await page.locator('nav [data-v="book"]').isVisible(),true);
    await page.getByRole('button',{name:'Changer de profil'}).click();
    await enter(employeeA,'1234');
    await page.locator('[data-act="filter"][data-v="all"]').click();
    // Annulation enregistrée, réponse perdue, page rechargée : nouvelle association, puis issue prouvée.
    const associate=async()=>{
      await page.reload();
      await page.getByLabel('Code d’association').fill(code);
      await page.getByRole('button',{name:'Associer le poste'}).click();
      await enter(employeeA,'1234');
    };
    const traces=()=>page.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage},document.cookie]));
    await page.locator('[data-act="cancel"]').first().click();
    lose=true;
    let hold; const held=new Promise(resolve=>{hold=resolve;});
    await page.route(edge,async route=>{ // la réponse ne revient jamais : la page est rechargée pendant l'attente
      if(route.request().method()!=='POST'||route.request().postDataJSON().action!=='cancel')return route.fallback();
      const headers={Origin:origin,'Content-Type':'application/json'};
      await handler(new Request(edge,{method:'POST',headers,body:route.request().postData()}));
      hold();
    });
    await dialog.getByRole('button',{name:'Oui, annuler'}).click();
    await held;
    const trace=await traces();
    assert.ok(trace.includes(sent('cancel')[0].key));
    for(const secret of [post,tokenA,tokenB,code,employeeA,'1234','fictif','305','306','Arachides'])assert.equal(trace.includes(secret),false,'trace locale sans secret ni donnée client');
    await associate();
    await page.unroute(edge);
    await page.getByText(/Vérifié : l’annulation envoyée avant la coupure est bien enregistrée/).waitFor();
    assert.equal(sent('cancel').length,1);
    assert.equal(rows[0].status,'cancelled');
    assert.equal(await traces(),'[{},{},""]','plus rien à vérifier');
    // Création jamais arrivée, page rechargée : le serveur ferme la clé, l'écran le dit.
    const book=async room=>{
      await page.locator('nav [data-v="book"]').click();
      await page.locator('[data-pane="book"] [name="room"]').fill(room);
      await page.locator('[data-act="day"][data-v="'+tomorrow+'"]').click();
      await page.locator('[data-act="service"][data-v="lunch"]').click();
      await page.locator('[data-act="time"][data-v="13:00"]:enabled').click();
    };
    await book('410');
    lose='avant';
    await page.getByRole('button',{name:'Confirmer la réservation'}).click();
    await page.getByRole('button',{name:'Réessayer la confirmation'}).waitFor();
    assert.notEqual(await traces(),'[{},{},""]');
    await associate();
    await page.getByText(/Vérifié : l’opération restée sans réponse n’a pas été enregistrée/).waitFor();
    assert.equal(rows.length,1);
    // Panne des réservations (503) : le suivi reste lisible, sans action trompeuse, puis tout revient.
    const refresh=async()=>{
      await page.getByRole('button',{name:/Agent Hôtel Alpha/}).click();
      await page.getByRole('button',{name:/Actualiser/}).click();
    };
    const actions=page.locator('[data-v="book"]:visible,[data-v="availability"]:visible,[data-act="edit"]:visible,[data-act="cancel"]:visible,[data-act="confirm"]:visible');
    await page.locator('nav [data-v="book"]').click();
    down=true;
    await page.getByRole('button',{name:/Agent Hôtel Alpha/}).click();
    await page.getByRole('button',{name:/Actualiser/}).click();
    await page.getByText('Réservations momentanément indisponibles : consultation seule.').waitFor();
    await page.locator('[data-act="filter"][data-v="all"]').click();
    await page.getByRole('heading',{name:'Client fictif'}).waitFor();
    assert.equal(await actions.count(),0);
    await page.keyboard.press('Alt+n');
    assert.equal(await page.locator('[data-pane="book"]').isVisible(),false);
    if(process.env.LF366_SHOTS)await page.screenshot({path:process.env.LF366_SHOTS+'/panne-'+width+'.png',fullPage:true});
    down=false;
    await refresh();
    await page.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
    // Désarmement pendant une saisie : rien n'est annoncé enregistré, la session se ferme.
    await book('411');
    armed=false;
    const before=rows.length;
    await page.getByRole('button',{name:'Confirmer la réservation'}).click();
    await page.getByText('Les réservations ont été fermées pour ce profil.').waitFor();
    assert.equal(await page.getByText('Réservation confirmée').count(),0);
    assert.equal(await page.getByText('Client fictif').count(),0);
    assert.equal(rows.length,before);
    armed=true;
    await enter(employeeA,'1234');
    await page.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
    // Désarmement vu à la simple actualisation, puis réouverture : la consultation de #447.
    armed=false;
    await refresh();
    await page.getByText('Les réservations ont été fermées pour ce profil.').waitFor();
    await enter(employeeA,'1234');
    await page.getByText('Consultation personnelle.').waitFor();
    await page.locator('[data-act="filter"][data-v="all"]').click();
    await page.getByRole('heading',{name:'Client fictif'}).waitFor();
    assert.equal(await page.locator('[data-v="book"]:visible').count(),0);
    await page.keyboard.press('Alt+n');
    assert.equal(await page.locator('[data-pane="book"]').isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('PASS Hôtel Chromium '+width+' px : réserver, modifier, annuler, réponse perdue, rechargement, panne, désarmement et droits personnels');
  }finally{await context.close();}
}
(async()=>{
  const browser=await chromium.launch({headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});
  try { for(const width of [390,1280]) await Promise.all([simulate(browser,width),reserve(browser,width)]); }
  finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });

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

// Une demande simulée va toujours à son terme : réponse, abandon ou perte voulue. Toute erreur du simulateur
// est gardée avec son étape, puis fait échouer le parcours : ni promesse orpheline, ni erreur remplacée.
function track(context) {
  const inflight = new Map(), failures = [];
  let last = 0;
  return {
    failures,
    route:handler => context.route('**/*',async route => {
      const id = ++last, step = { name:route.request().method()+' '+new URL(route.request().url()).pathname, at:'reçue' };
      inflight.set(id,step);
      try { await handler(route,step); }
      catch (error) { failures.push(new Error(step.name+' ('+step.at+') : '+error.message,{cause:error})); }
      finally { inflight.delete(id); }
    }),
    // Fin normale : plus aucune demande en vol avant de fermer. Attente bornée, contenu nommé.
    async idle() {
      const limit = Date.now()+8000;
      while (inflight.size && Date.now()<limit) await new Promise(done => setTimeout(done,20));
      assert.deepEqual([...inflight.values()],[],'demandes encore en vol');
      assert.deepEqual(failures,[]);
    },
    // Fin quelconque : arrêt des routes sans attendre celles que le test retient, puis fermeture.
    async close(error) {
      await context.unrouteAll({ behavior:'ignoreErrors' });
      await context.close();
      if (error && failures.length) throw new AggregateError([error,...failures],'Parcours et simulateur en échec');
      if (error) throw error;
    },
  };
}
// Lecture et réponse séparées : un fichier absent donne 404, une réponse en échec reste une erreur.
async function serveFile(route,step,edit = data => data) {
  const url = new URL(route.request().url()), file = resolve(root,'.'+url.pathname);
  if (url.origin!==origin || relative(root,file).startsWith('..') || !mime[extname(file)]) return route.abort();
  let data;
  step.at = 'lecture';
  try { data = await readFile(file,'utf8'); }
  catch (error) { if (error.code!=='ENOENT') throw error; return route.fulfill({status:404,body:'missing'}); }
  step.at = 'réponse';
  return route.fulfill({status:200,contentType:mime[extname(file)],body:edit(data,url)});
}
const arm = data => data.replace('name="restomanager-hotel-reception" content="off"','name="restomanager-hotel-reception" content="on"');

async function simulate(browser,width) {
  const context = await browser.newContext({ viewport:{width,height:900}, serviceWorkers:'block' });
  const calls = [], traffic = track(context);
  let current = null, paired = false, problem;
  await traffic.route(async (route,step) => {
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
    return serveFile(route,step,(data,at) => at.pathname==='/reception-hotel-dev.html' && at.searchParams.get('armed')==='test' ? arm(data) : data);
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
    await traffic.idle();
  } catch (error) { problem = error; } finally { await traffic.close(problem); }
}

// Écriture au PIN : vraie forme Edge (edge.mjs), base simulée. Le contrat SQL est testé à part sur PostgreSQL.
async function reserve(browser,width) {
  const { hotelReceptionHandler } = await import('../../supabase/proposals/lf366-hotel-reception-pin/edge.mjs');
  const context = await browser.newContext({ viewport:{width,height:900}, serviceWorkers:'block' });
  const rights = { [employeeA]:['create','edit','cancel'], [employeeB]:['create'] };
  const tomorrow = paris.format(Date.now()+86400000), open = { enabled:true,start:'12:00',end:'14:30' };
  const rows = [], receipts = new Map(), wrote = [], errors = [];
  const issued = []; // une session par ouverture, comme le serveur
  const traffic = track(context), voided = new Set(), tickets = new Map(), live = new Map();
  let deskOn = true, pinOn = true; // interrupteurs de l'établissement, comme après un repli
  let lose = false, version = 0, armed = true, down = false, retained = null, problem;
  const proof = async token => Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('lf366-hotel-session-v1:'+token))).toString('hex');
  // La réponse de cette action est retenue après écriture, jusqu'à `drop()` : elle n'arrivera jamais.
  function retain(action) {
    const held = { action };
    held.arrived = new Promise(done => { held.arrive = done; });
    held.dropped = new Promise(done => { held.drop = done; });
    return retained = held;
  }
  const nextId = n => '36600000-0000-4000-8000-'+String(n).padStart(12,'0');
  const civil = value => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',dateStyle:'short',timeStyle:'short'}).format(new Date(value)).split(' ');
  const project = row => ({ type:'hotel',status:'reserved',timeChangedByRestaurant:false,...row });
  const handler = hotelReceptionHandler({ enabled:true,deskEnabled:true,bookingEnabled:true,managerOrigin:'https://dev.livefloor.fr',stationOrigin:origin,pepper:'1'.repeat(64),
    verifyManager:async()=>null, db:{
      pair:async()=>({ok:true,credential:post}), close:async(_,token)=>{live.delete(token);return {ok:true};},
      open:async(_,employee)=>{if(!pinOn)return {ok:false};const token=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex');issued.push(token);live.set(await proof(token),employee);return {ok:true,token};},
      session:async(_,token)=>!pinOn||!live.has(token)?{ok:false}:({ok:true,scope:'hotel_reception',employee:{id:live.get(token),label:live.get(token)===employeeA?'Agent Hôtel Alpha':'Agent Hôtel Bravo'},expiresAt:new Date(Date.now()+60000).toISOString(),rights:flags}),
      desk:async(_,token,action)=>!pinOn||!deskOn||!live.has(token)?{ok:false}:({ok:true,data:action==='context'?ctx:action==='reservations'?rows.map(({editVersion,...row})=>row):[]}),
      booking:async(_,token,action,key,input)=>{
        const active=live.get(token);
        if(down)throw Error('service indisponible');
        const own=rights[active];
        if(!pinOn||!deskOn||!armed||!own||['create','edit','cancel'].includes(action)&&!own.includes(action))return {ok:false};
        if(action==='context')return {ok:true,data:{version:1,scope:'hotel_reception',scope_tag:(active===employeeA?'e':'f').repeat(64),booking:true,rights:own,placement:false,tables:false,
          hours:{duration:90,weeklySchedule:null,shifts:{lunch:open,dinner:{enabled:true,start:'19:00',end:'21:30'}}}}};
        if(action==='reservations')return {ok:true,data:rows};
        if(action==='availability')return {ok:true,data:input.starts.map(start=>({start,state:civil(start)[1]==='12:30'?'fully_booked':'available'}))};
        if(action==='ticket'){const fresh=crypto.randomUUID();tickets.set(fresh,active);return {ok:true,data:{ok:true,key:fresh}};}
        wrote.push({action,key,input,by:active});
        if(tickets.get(key)!==active)return action==='settle'?{ok:true,data:{ok:true,state:'unknown'}}:{ok:false};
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
  await traffic.route(async(route,step)=>{
    const req=route.request();
    if(req.url()!==edge)return serveFile(route,step,(data,at)=>at.pathname==='/reception-hotel-dev.html'?arm(data):data);
    const sent=req.method()==='POST'?req.postDataJSON():{};
    step.name+=' '+(sent.operation??'')+':'+(sent.action??''); step.at='Edge simulé';
    const reply=await handler(new Request(edge,{method:req.method(),headers:{Origin:origin,'Content-Type':'application/json'},...(req.method()==='POST'?{body:req.postData()}:{})}));
    if(retained&&sent.action===retained.action){
      const held=retained; retained=null; step.at='réponse retenue';
      held.arrive();
      await held.dropped;
      step.at='abandon';
      // Page rechargée : le navigateur a déjà abandonné la demande, il n'y a plus rien à interrompre.
      return route.abort().catch(error=>{if(!req.failure())throw error;});
    }
    const body=await reply.text();
    step.at='réponse';
    return route.fulfill({status:reply.status,headers:Object.fromEntries(reply.headers),body});
  });
  try{
    context.on('page',tab=>tab.on('pageerror',error=>errors.push(error.message)));
    const page=await context.newPage(),first=page;
    // Horloge contrôlée en mode courant ; seul le geste manuel est isolé du rafraîchissement périodique.
    await page.clock.install();
    await page.goto(origin+'/reception-hotel-dev.html');
    await page.getByLabel('Code d’association').fill(code);
    await page.getByRole('button',{name:'Associer le poste'}).click();
    const enter=async(employee,value,page=first,refused=false)=>{
      await page.getByLabel('Référence fournie par le responsable').fill(employee);
      await page.getByRole('button',{name:'Ouvrir le choix du PIN'}).click();
      await page.getByRole('button',{name:/Profil Réception/}).click();
      for(const digit of value)await page.locator('.rmemp-keys [data-digit="'+digit+'"]').click();
      if(refused)await page.getByText('Code incorrect. Réessayez.').waitFor();
      else await page.getByRole('heading',{name:'Réservations',exact:true}).waitFor();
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
    const pair=async(page,employee,value)=>{
      await page.getByLabel('Code d’association').fill(code);
      await page.getByRole('button',{name:'Associer le poste'}).click();
      await enter(employee,value,page);
    };
    const associate=async(employee=employeeA,value='1234')=>{ await page.reload(); await pair(page,employee,value); };
    const traces=()=>page.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage},document.cookie]));
    await page.locator('[data-act="cancel"]').first().click();
    const lostCancel=retain('cancel'); // la réponse ne revient jamais : la page est rechargée pendant l'attente
    await dialog.getByRole('button',{name:'Oui, annuler'}).click();
    await lostCancel.arrived;
    const trace=await traces();
    assert.ok(trace.includes(sent('cancel')[0].key));
    for(const secret of [post,...issued,code,employeeA,'1234','fictif','305','306','Arachides'])assert.equal(trace.replaceAll(sent('cancel')[0].key,'').includes(secret),false,'trace locale sans secret ni donnée client');
    await associate(employeeB,'8765');
    lostCancel.drop();
    // Même navigateur, autre salarié : prévenu, mais il ne vérifie pas l'opération d'un collègue.
    await page.getByText(/Une opération d’un autre profil est restée sans réponse/).waitFor();
    assert.equal(sent('settle').some(w=>w.key===sent('cancel')[0].key),false);
    assert.ok((await traces()).includes(sent('cancel')[0].key));
    await page.getByRole('button',{name:'Changer de profil'}).click();
    await enter(employeeA,'1234');
    await page.getByText(/Vérifié : l’annulation envoyée avant la coupure est bien enregistrée/).waitFor();
    assert.equal(sent('cancel').length,1);
    assert.equal(rows[0].status,'cancelled');
    assert.equal(await traces(),'[{},{},""]','plus rien à vérifier');
    // Création jamais arrivée, page rechargée : le serveur ferme la clé, l'écran le dit.
    const book=async(room,page=first)=>{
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
    // Deux onglets du même salarié : le second attend l'écriture en vol, puis chacun obtient la bonne issue.
    await page.locator('nav [data-v="follow"]').click();
    await book('412');
    const lostCreate=retain('create'), known=sent('create').length, checks=()=>sent('settle').filter(w=>w.key===sent('create').at(-1).key).length;
    await page.getByRole('button',{name:'Confirmer la réservation'}).click();
    await lostCreate.arrived;
    const second=await context.newPage();
    await second.goto(origin+'/reception-hotel-dev.html');
    const opening=pair(second,employeeA,'1234');
    await second.waitForFunction(async()=>(await navigator.locks.query()).pending.length===1);
    assert.equal(checks(),0,'écriture en vol : jamais vérifiée par un autre onglet');
    lostCreate.drop();
    await opening;
    await second.getByText(/Vérifié : la réservation envoyée avant la coupure est bien enregistrée/).waitFor();
    await page.getByRole('button',{name:'Réessayer la confirmation'}).click();
    await page.getByRole('heading',{name:'Réservation confirmée'}).waitFor();
    assert.equal(sent('create').length,known+1,'retrouvée par les deux onglets, envoyée une fois');
    assert.equal(rows.filter(row=>row.hotelRoom==='412').length,1);
    assert.equal(await traces(),'[{},{},""]');
    await traffic.idle();
    await second.close();
    rows.pop(); // le reste du parcours repart d'un seul dossier
    await page.getByRole('button',{name:'Voir dans le suivi'}).click();
    // Preuve disparue du serveur alors que la création a bien eu lieu : bloqué jusqu'au contrôle humain.
    await book('413');
    const vanished=retain('create'), created=sent('create').length+1;
    await page.getByRole('button',{name:'Confirmer la réservation'}).click();
    await vanished.arrived;
    const goneKey=sent('create').at(-1).key;
    tickets.delete(goneKey);
    await associate(); vanished.drop();
    const blocked=tab=>tab.getByText(/Vos réservations sont bloquées jusque-là/).waitFor(), resume=tab=>tab.getByRole('button',{name:/Contrôle fait avec le restaurant/});
    const writable=tab=>tab.locator('nav [data-v="book"]:visible,[data-act="edit"]:visible,[data-act="cancel"]:visible,[data-act="confirm"]:visible').count();
    await blocked(page);
    assert.equal(await writable(page),0);
    if(process.env.LF366_SHOTS)await page.screenshot({path:process.env.LF366_SHOTS+'/inconnue-'+width+'.png',fullPage:true});
    await associate(); // nouveau rechargement : la mention survit
    await blocked(page);
    assert.equal(await writable(page),0);
    const left=await traces();
    assert.ok(left.includes(goneKey+'":"'+'e'.repeat(64)+':unknown'));
    for(const secret of [post,...issued,code,employeeA,'1234','fictif','413'])assert.equal(left.replaceAll(goneKey,'').includes(secret),false,'mention sans secret ni donnée client');
    // Collègue sur le même navigateur : averti, sans bouton, et la mention reste.
    await page.getByRole('button',{name:'Changer de profil'}).click();
    await enter(employeeB,'8765');
    await page.getByText(/Une opération d’un autre profil est restée sans réponse/).waitFor();
    assert.equal(await resume(page).isVisible(),false);
    await page.getByRole('button',{name:'Changer de profil'}).click();
    await enter(employeeA,'1234');
    await blocked(page);
    // Second onglet : bloqué aussi, puis libéré par l'acquittement du premier.
    const other=await context.newPage();
    await other.goto(origin+'/reception-hotel-dev.html');
    await pair(other,employeeA,'1234');
    await blocked(other);
    assert.equal(await writable(other),0);
    await resume(page).click();
    await page.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
    assert.equal(await resume(page).isVisible(),false);
    assert.equal(await traces(),'[{},{},""]');
    await traffic.idle();
    await other.getByRole('button',{name:/Agent Hôtel Alpha/}).click();
    await other.getByRole('button',{name:/Actualiser/}).click();
    await other.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
    await traffic.idle();
    await other.close();
    assert.equal(sent('create').length,created,'jamais renvoyée');
    assert.equal(rows.filter(row=>row.hotelRoom==='413').length,1,'un seul dossier');
    rows.pop();
    // Panne des réservations (503) : le suivi reste lisible, sans action trompeuse, puis tout revient.
    // Le serveur simulé ne change d'état qu'une fois les demandes précédentes servies.
    const refresh=async()=>{
      await page.getByRole('button',{name:/Agent Hôtel Alpha/}).click();
      await page.getByRole('button',{name:/Actualiser/}).click();
    };
    const actions=page.locator('[data-v="book"]:visible,[data-v="availability"]:visible,[data-act="edit"]:visible,[data-act="cancel"]:visible,[data-act="confirm"]:visible');
    await page.locator('nav [data-v="book"]').click();
    await traffic.idle();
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
    await traffic.idle();
    down=false;
    await refresh();
    await page.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
    // Désarmement pendant une saisie : rien n'est annoncé enregistré, la session se ferme.
    await book('411');
    await traffic.idle();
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
    // Le rafraîchissement automatique (30 s) peut fermer correctement le poste avant le geste testé.
    // On le laisse finir avec le serveur encore armé, puis on isole uniquement l'action clavier.
    await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now())+1000));
    try {
      await traffic.idle();
      await page.getByRole('button',{name:/Agent Hôtel Alpha/}).press('Enter');
      armed=false;
      const [manual]=await Promise.all([
        page.waitForResponse(response=>{
          const req=response.request();
          if(req.url()!==edge||req.method()!=='POST')return false;
          const x=req.postDataJSON();
          return x.operation==='booking'&&x.action==='reservations';
        }),
        page.getByRole('button',{name:/Actualiser/}).press('Enter'),
      ]);
      assert.equal(manual.status(),403,'le geste manuel reçoit le refus des réservations');
    } finally { await page.clock.resume(); }
    await page.getByText('Les réservations ont été fermées pour ce profil.').waitFor();
    await enter(employeeA,'1234');
    await page.getByText('Consultation personnelle.').waitFor();
    await page.locator('[data-act="filter"][data-v="all"]').click();
    await page.getByRole('heading',{name:'Client fictif'}).waitFor();
    assert.equal(await page.locator('[data-v="book"]:visible').count(),0);
    await page.keyboard.press('Alt+n');
    assert.equal(await page.locator('[data-pane="book"]').isVisible(),false);
    // Replis du suivi, puis de l'identité, sur un poste ouvert : écran effacé, aucun accès ni faux succès, puis retour.
    armed=true;
    const locked=async()=>{
      assert.equal(await page.getByText('Client fictif').count(),0);
      assert.equal(await page.getByText('Réservation confirmée').count(),0);
      await page.getByLabel('Référence fournie par le responsable').waitFor();
    };
    for(const cut of ['suivi','identité']){
      await page.getByRole('button',{name:'Changer de profil'}).click();
      await enter(employeeA,'1234');
      await page.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
      await book('412');
      await traffic.idle();
      const stored=rows.length;
      if(cut==='suivi')deskOn=false; else {pinOn=false;live.clear();}
      await page.getByRole('button',{name:'Confirmer la réservation'}).click();
      await locked();
      assert.equal(rows.length,stored);
      await enter(employeeA,'1234',page,true);
      assert.equal(await page.getByText('Client fictif').count(),0);
      if(process.env.LF366_SHOTS)await page.screenshot({path:process.env.LF366_SHOTS+'/repli-'+cut+'-'+width+'.png',fullPage:true});
      await traffic.idle();
      deskOn=pinOn=true;
    }
    await page.getByRole('button',{name:'Changer de profil'}).click();
    await enter(employeeA,'1234');
    await page.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
    assert.equal(await traces(),'[{},{},""]');
    assert.deepEqual(errors,[]);
    console.log('PASS Hôtel Chromium '+width+' px : réserver, modifier, annuler, réponse perdue, rechargement, panne, désarmement, deux onglets, preuve disparue, replis du suivi et de l’identité, changement de profil et droits personnels');
    await traffic.idle();
  }catch(error){problem=error;}finally{await traffic.close(problem);}
}
(async()=>{
  const browser=await chromium.launch({headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});
  try { for(const width of [390,1280]) await Promise.all([simulate(browser,width),reserve(browser,width)]); }
  finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });

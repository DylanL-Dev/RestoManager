'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');
const {employeeDatabase,token,jwt,acquirePins,manager,receiver,venue,table,guest,lit,root}
  = require('../postgres/rm-employee-service-support.cjs');

const endpoint = '/functions/v1/rm-employee';
const types = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
  '.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
const bridge = `
export async function requireStaff(){return {user:{id:window.testUser},profile:{role:window.testRole,active:true,display_name:'Responsable synthétique',restaurant_id:window.testVenue}}}
export async function loadSharedService(){return window.readManagerSnapshot()}
export async function subscribeSharedService(onSnapshot,onError,onConnection){onConnection(true);await onSnapshot(await loadSharedService());return ()=>{};}
function query(table){const q={then:(yes,no)=>Promise.resolve({data:table==='restaurants'?{name:'Restaurant synthétique A'}:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q;}
export const supabase={from:query,rpc:async()=>({data:null,error:{message:'RPC hors scénario'}}),auth:{
 getSession:async()=>({data:{session:{user:{id:window.testUser},access_token:window.testJwt}}}),
 getUser:async()=>({data:{user:{id:window.testUser}}}),
 signOut:async()=>({error:null})
},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;
const pass = label=>console.log('PASS '+label);

async function startServer(isManager,handler) {
  const instance = http.createServer(async (req,res)=>{
    const address = new URL(req.url,'http://127.0.0.1');
    const file = decodeURIComponent(address.pathname).slice(1);
    if (address.pathname === endpoint) {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      const response = await handler.current(new Request('http://127.0.0.1'+req.url,{
        method:req.method,headers:req.headers,body:req.method==='POST' ? Buffer.concat(body) : undefined
      }));
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(await response.text());
      return;
    }
    if (req.method !== 'GET' || file.split('/').some(part=>part.startsWith('.'))) return res.writeHead(404).end();
    if (isManager && file === 'supabase-service-bridge.js') return res.writeHead(200,{'Content-Type':'text/javascript'}).end(bridge);
    fs.readFile(path.join(root,file),(error,value)=>error?res.writeHead(404).end()
      :res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'}).end(value));
  });
  await new Promise(resolve=>instance.listen(0,'127.0.0.1',resolve));
  return {origin:'http://127.0.0.1:'+instance.address().port,stop:()=>instance.close()};
}

async function until(page,selector,text) {
  await page.locator(selector).getByText(text,{exact:true}).first().waitFor();
}

async function pins(page,value) {
  // Avoid Playwright traces, assertions or output carrying the generated PIN.
  // Assign no clear PIN to fixture files, DOM attributes or storage.
  await page.locator('.rmemp-keys [data-rmemp-action="pin-digit"]').first().waitFor({timeout:4000});
  try {
    await page.evaluate(digits=>{
      for (const digit of digits) {
        const button = document.querySelector('.rmemp-keys [data-rmemp-action="pin-digit"]');
        if (!button) throw Error('Clavier indisponible');
        button.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:digit}));
      }
    },[...value]);
  } catch { throw Error('La saisie du clavier employé a échoué.'); }
}

async function enter(page,name,pin) {
  await page.getByRole('button',{name:new RegExp(name)}).click();
  await pins(page,pin);
  await page.getByRole('button',{name:'Changer d’utilisateur · '+name,exact:true}).waitFor();
}

async function assertScope(page,allowed,forbidden) {
  const root = page.locator('#employeeRoot');
  await root.getByText('Réservation synthétique '+allowed,{exact:true}).waitFor();
  await root.getByRole('list',{name:'Notifications'}).getByText('Réservation synthétique '+allowed,{exact:false}).waitFor();
  const body = await root.innerText();
  assert.ok(!body.includes('Réservation synthétique '+forbidden) && !body.includes('Dossier mixte') && !body.includes('Dossier sans table'));
  assert.ok(!body.includes(allowed==='A'?'Table 22':'Table 21'));
  assert.match(body,/1 à installer/);
}

async function withSurfaceChecks(page,width,height) {
  await page.setViewportSize({width,height});
  const data = await page.evaluate(()=>({
    horizontal:document.documentElement.scrollWidth>innerWidth,
    minTap:Math.min(...[...document.querySelectorAll('.employee-modes button')].map(btn=>btn.getBoundingClientRect().height))
  }));
  assert.equal(data.horizontal,false);
  assert.ok(data.minTap>=44,'Cible tactile d’au moins 44 px');
}

(async()=>{
  const db = await employeeDatabase();
  const handler = {current:null};
  const managerSite = await startServer(true,handler);
  const stationSite = await startServer(false,handler);
  let browser;
  try {
    const {employeeHandler} = await import('../../supabase/functions/_shared/rm-employee-gateway.mjs');
    const managerJwt = jwt();
    const receiverJwt = jwt();
    const config = {managerOrigin:managerSite.origin,stationOrigin:stationSite.origin,pepper:token()};
    const managerId = async authorization=>authorization==='Bearer '+managerJwt?manager:
      authorization==='Bearer '+receiverJwt?receiver:null;
    handler.current = employeeHandler({config,managerId,database:db.database});
    async function api(site,origin,operation,fields={},authorization=null) {
      const response = await fetch(site+endpoint,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
        ...(authorization?{Authorization:'Bearer '+authorization}:{})},body:JSON.stringify({operation,...fields})});
      assert.equal(response.headers.get('cache-control'),'no-store');
      return {status:response.status,body:await response.json()};
    }
    const admin=(operation,fields)=>api(managerSite.origin,managerSite.origin,operation,fields,managerJwt);
    const postApi=(op,fields)=>api(stationSite.origin,stationSite.origin,op,fields);
    assert.equal((await admin('list')).status,403);
    await db.enable();
    assert.equal((await api(managerSite.origin,managerSite.origin,'list',{},receiverJwt)).status,403);
    assert.equal((await api(stationSite.origin,stationSite.origin,'list',{},managerJwt)).status,403);
    assert.equal((await api(stationSite.origin,'https://rejected.invalid','profiles')).status,404);
    pass('fermeture par défaut, séparation des origines et refus Réception');
    if (process.env.RM364_SCENARIO === '1') {
      await db.apply('supabase/proposals/rm-release-05-capacity/capacity-v1.PROPOSAL.sql');
      await db.apply('supabase/proposals/rm364-employee-reassignment/reassignment-v1.PROPOSAL.sql');
      await db.ok(`
        insert into public.restaurant_tables(id,restaurant_id,room_id,label,seats)
          select ${lit(table(24))},restaurant_id,room_id,'Table 24',4
          from public.restaurant_tables where id=${lit(table(21))};
        update public.live_floor_service_ranks
          set sections=jsonb_set(sections,'{0,tables}',(sections#>'{0,tables}')||jsonb_build_array(${lit(table(24))}::text))
          where restaurant_id=${lit(venue)};`);
    }


    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
    async function context(viewport,hasTouch,isMobile=false) {
      const ctx = await browser.newContext({viewport,hasTouch,isMobile,serviceWorkers:'block',timezoneId:'Europe/Paris'});
      await ctx.route('**/*',route=>{
        const url = new URL(route.request().url());
        return [managerSite.origin,stationSite.origin].includes(url.origin) ? route.continue() : route.abort();
      });
      await ctx.routeWebSocket('**/*',websocket=>websocket.close());
      return ctx;
    }
    if (process.env.RM364_SCENARIO === '1') {
      const [pin] = acquirePins();
      assert.equal((await admin('create-profile',{name:'Serveur Alpha',pin})).status,200);
      const state=(await admin('list')).body;
      assert.equal((await admin('assign-rank',{id:state.profiles[0].id,rank:'rang-a',
        address:state.service.day+':'+state.service.key})).status,200);
      const code=(await admin('enroll',{name:'Tablette paysage'})).body.pairCode;
      const landscape=await context({width:1024,height:768},true);
      const page=await landscape.newPage();
      await page.goto(stationSite.origin+'/employee-station.html');
      await page.locator('#employeePair').waitFor();
      try {
        await page.evaluate(value=>{
          const form=document.getElementById('employeePair');
          form.elements.credential.value=value;
          form.requestSubmit();
        },code);
      } catch { throw Error('Impossible d’associer le poste de test'); }
      await enter(page,'Serveur Alpha',pin);
      await page.getByRole('button',{name:'Ouvrir le plan Live Floor'}).click();
      const plan=page.locator('#rmLiveFloor');
      await plan.locator('[data-id="t-'+table(21)+'"]').first().click();
      await plan.getByRole('button',{name:'Placer la réservation',exact:true}).click();
      await page.getByRole('button',{name:'Installer à Table 21',exact:true}).waitFor();
      await page.getByRole('button',{name:'Changer de table',exact:true}).click();
      await page.getByRole('button',{name:/Choisir Table 24/}).click();
      await page.getByRole('button',{name:'Installer à Table 24',exact:true}).waitFor();
      const changed=await db.json(`select jsonb_build_object('status',r.status,'table',rt.table_id)
        from public.reservations r join public.reservation_tables rt on rt.reservation_id=r.id
        where r.id=${lit(guest(1))}`);
      assert.deepEqual(changed,{status:'arrived',table:table(24)});
      await page.getByRole('button',{name:'Changer de table',exact:true}).click();
      await page.getByText('Aucune autre table compatible. La table actuelle est conservée.').waitFor();
      await page.getByRole('button',{name:'Garder la table actuelle',exact:true}).click();
      await page.getByRole('button',{name:'Installer à Table 24',exact:true}).click();
      await until(page,'#employeeRoot','Installé déclaré');
      pass('RM364 : Live Floor, tablette paysage, changement dans le rang puis installation distincte');
      return;
    }
    const [adminContext,phone,tablet] = await Promise.all([
      context({width:1440,height:950},false),context({width:390,height:844},true,true),context({width:834,height:1112},true)
    ]);
    async function managerPage(role='fb_admin',channel='dev') {
      const page = await adminContext.newPage();
      const user = role==='reception' ? receiver : manager;
      await page.addInitScript(({user,restaurant,accessToken,role})=>{
        window.testUser=user; window.testVenue=restaurant; window.testJwt=accessToken; window.testRole=role;
      },{user,restaurant:venue,accessToken:role==='reception' ? receiverJwt : managerJwt,role});
      if (channel==='main') await page.route('**/v3-connected.html',async route=>{
        const response=await route.fetch();
        await route.fulfill({response,body:(await response.text()).replace('name="restomanager-channel" content="dev"','name="restomanager-channel" content="main"')});
      });
      await page.exposeFunction('readManagerSnapshot',async()=>({
        ...await db.snapshot(role==='reception' ? 38 : 39),restaurantId:venue,
        capabilities:{snapshot:1,reservation_edits:4,booking_recovery:1},serviceClosures:[],syncSequence:1
      }));
      page.setDefaultTimeout(10000);
      return page;
    }
    async function openEstablishment(page) {
      await page.goto(managerSite.origin+'/v3-connected.html');
      await page.waitForFunction(()=>window.RestoSharedDataLoaded===true);
      await page.locator('.sidebar a[href="#administration"]').click();
      const toggle=page.locator('#manageEstablishmentToggle');
      if (await toggle.getAttribute('aria-expanded')!=='true') await toggle.click();
    }
    for (const [role,channel] of [['reception','dev'],['fb_admin','main'],['fb_admin','dev']]) {
      const deniedPage=await managerPage(role,channel);
      const probes=[];
      deniedPage.on('request',req=>{if(new URL(req.url()).pathname===endpoint)probes.push(req.method());});
      if(role==='fb_admin'&&channel==='dev') {
        await deniedPage.route('**'+endpoint,route=>route.fulfill({status:403,json:{ok:false,code:'denied'}}));
        const denial=deniedPage.waitForResponse(res=>new URL(res.url()).pathname===endpoint&&res.status()===403);
        await openEstablishment(deniedPage);
        await denial;
        assert.deepEqual(probes,['POST']);
      } else {
        await openEstablishment(deniedPage);
        assert.deepEqual(probes,[]);
      }
      assert.equal(await deniedPage.locator('#manageEmployees').count(),0);
      await deniedPage.close();
    }
    pass('Gestion ne présente pas Équipe et accès en Réception, hors canal DEV ou après refus du serveur');

    const pc = await managerPage();
    pc.on('pageerror',error=>console.error('Erreur application Responsable : '+error.message));
    await openEstablishment(pc);
    const establishment = pc.locator('#manageEstablishmentToggle');
    const management=pc.locator('#manageEstablishmentPanel > #manageEmployees');
    const entry=management.getByText('Équipe et accès',{exact:true});
    await entry.waitFor();
    assert.equal(await pc.locator('#manageEmployees').count(),1);
    assert.equal(await pc.locator('#manageEmployeesToggle').count(),0);
    assert.equal(await management.getByText('Rangs du service',{exact:true}).count(),0);
    await entry.press('Enter');
    const formLabel=management.getByText('Nom du serveur',{exact:true});
    await formLabel.waitFor();
    for (const theme of ['dark','light']) {
      await pc.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
      for(const label of [entry,formLabel]) {
        const contrast=await label.evaluate(node=>{
          const luminance=color=>color.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>v/255)
            .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
          let surface=node, background;
          do { background=getComputedStyle(surface).backgroundColor; surface=surface.parentElement; }
          while(surface && (background==='transparent'||background==='rgba(0, 0, 0, 0)'));
          const a=luminance(getComputedStyle(node).color),b=luminance(background);
          return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
        });
        assert.ok(contrast>=4.5,'Contraste Équipe et accès : '+theme+' '+contrast);
      }
    }
    await establishment.click();
    await management.locator('summary').waitFor({state:'hidden'});
    await establishment.click();
    assert.equal(await formLabel.isVisible(),false,'Le sous-panneau se referme avec Mon établissement');
    await entry.click();
    pass('Gestion → Mon établissement → Équipe et accès, clavier, clair/sombre et fermeture du parent');
    const [pinA,pinB,wrongPin] = acquirePins();
    for (const [name,value] of [['Serveur Alpha',pinA],['Serveur Bravo',pinB]]) {
      await management.getByLabel('Nom du serveur').fill(name);
      await management.getByRole('button',{name:'Créer et définir le PIN'}).click();
      await pins(pc,value);
      await management.locator('input[name=name][value="'+name+'"]').waitFor();
    }
    for (const [name,rank] of [['Serveur Alpha','rang-a'],['Serveur Bravo','rang-b']]) {
      const row = management.locator('.employee-manager-row').filter({has:pc.locator('form[data-employee-operation="rename-profile"] input[value="'+name+'"]')});
      await row.getByLabel('Rang du service').selectOption(rank);
      await row.getByRole('button',{name:'Attribuer'}).click();
      await management.locator('[role=status]').getByText('Enregistré.',{exact:true}).waitFor();
    }
    async function enroll(name) {
      await management.getByLabel('Nom du poste').fill(name);
      await management.getByRole('button',{name:'Enrôler un poste'}).click();
      await management.locator('[role=status]').getByText('Enregistré.',{exact:true}).waitFor();
      const code=await management.locator('input[readonly]').inputValue();
      await management.getByRole('button',{name:'Masquer le code'}).click();
      return code;
    }
    const firstPair = await enroll('Poste partagé');
    const secondPair = await enroll('Poste tablette');
    const state = (await admin('list')).body;
    const alpha = state.profiles.find(row=>row.name==='Serveur Alpha').id;

    const a=await phone.newPage(),b=await tablet.newPage();
    for (const page of [a,b]) {page.setDefaultTimeout(7500);page.on('pageerror',error=>console.error('Erreur poste : '+error.message));}
    let formerSession;
    a.on('response',async response=>{
      if (new URL(response.url()).pathname!==endpoint) return;
      const body=await response.json().catch(()=>({}));
      formerSession??=body.session?.token;
    });
    async function pair(page,post) {
      await page.goto(stationSite.origin+'/employee-station.html');
      await page.locator('#employeePair').waitFor();
      try {
        await page.evaluate(code=>{
          const form = document.getElementById('employeePair');
          form.elements.credential.value = code;
          form.requestSubmit();
        },post);
      } catch { throw Error('Impossible de saisir le code de test sur le poste.'); }
      await page.getByText('Serveur Alpha',{exact:true}).waitFor();
    }
    await Promise.all([pair(a,firstPair),pair(b,secondPair)]);
    const [firstPost,secondPost] = await Promise.all([a,b].map(page=>page.evaluate(()=>localStorage.getItem('restomanager.employee.post'))));
    assert.equal((await postApi('pair',{code:firstPair})).status,403);
    assert.equal((await postApi('open',{post:firstPost,employee:alpha,pin:wrongPin})).status,403);
    pass('gestion réelle, enrôlement à usage unique et PIN erroné refusé');

    await Promise.all([enter(a,'Serveur Alpha',pinA),enter(b,'Serveur Bravo',pinB)]);
    await assertScope(a,'A','B');
    await assertScope(b,'B','A');
    await withSurfaceChecks(a,390,844);
    await withSurfaceChecks(b,834,1112);
    await withSurfaceChecks(b,1024,768);
    await withSurfaceChecks(b,1440,950);
    const managerView = await db.snapshot(39);
    assert.deepEqual(managerView.reservations.map(row=>row.id).sort(),[1,2,3,4,5].map(guest).sort());
    await pc.locator('#manageEmployees summary').click();
    await pc.waitForFunction(()=>window.RestoSharedReservations.filter(row=>row.client?.startsWith('Réservation synthétique')).length===2);
    pass('deux postes simultanés et vue Responsable complète · navigateur 390/834/1024/1440 px');

    await a.getByRole('button',{name:'Ouvrir le plan Live Floor'}).click();
    await a.locator('#rmLiveFloor').waitFor();
    const liveFloor = a.locator('#rmLiveFloor');
    assert.equal(await liveFloor.locator('[data-id="t-'+table(22)+'"]').count(),0);
    await liveFloor.locator('[data-id="t-'+table(21)+'"]').first().waitFor();
    await liveFloor.locator('[data-id="t-'+table(21)+'"]').first().click();
    const floorAction = liveFloor.getByRole('button',{name:'Placer la réservation',exact:true});
    const floorWrite = a.waitForResponse(response=>new URL(response.url()).pathname===endpoint &&
      response.request().postDataJSON()?.operation==='action');
    await floorAction.click();
    assert.equal((await floorWrite).status(),200,'Live Floor → accompagnement');
    await a.getByRole('button',{name:'Installer à Table 21',exact:true}).waitFor();

    // The mixed assignment is invisible to the employee, but the shared
    // placement guard still refuses the install while it overlaps.
    await a.getByRole('button',{name:'Installer à Table 21',exact:true}).click();
    await a.getByText('Le dossier a changé ou la table est indisponible.',{exact:true}).waitFor();
    await db.ok(`update public.reservations set status='cancelled' where id=${lit(guest(4))};`);
    await a.getByRole('button',{name:'Installer à Table 21',exact:true}).click();
    await until(a,'#employeeRoot','Installé déclaré');
    pass('Live Floor vers le panneau #350, conflit de capacité refusé puis installation réelle');

    await b.getByRole('button',{name:'Coup de feu',exact:true}).click();
    const rush = b.locator('#rmExpress');
    await rush.waitFor();
    await rush.getByRole('button',{name:/Réservation synthétique B/}).first().click();
    await rush.getByRole('button',{name:'Je l’accompagne',exact:true}).click();
    await b.getByRole('button',{name:'Installer à Table 22',exact:true}).click();
    await until(b,'#employeeRoot','Installé déclaré');
    await b.getByRole('button',{name:'Passage',exact:true}).click();
    await until(b,'#employeeRoot','Passage synthétique B · 2 pers.');
    pass('Coup de feu rejoint le même parcours et Passage conserve le passage installé du rang');

    await a.getByRole('button',{name:/Changer d’utilisateur/}).click();
    await enter(a,'Serveur Bravo',pinB);
    await a.reload();
    await a.getByRole('button',{name:'Changer d’utilisateur · Serveur Bravo',exact:true}).waitFor();
    const rank = await postApi('snapshot',{post:firstPost,session:await a.evaluate(()=>sessionStorage.getItem('restomanager.employee.session'))});
    assert.equal(rank.body.rights.rank.id,'rang-b');
    assert.deepEqual(rank.body.reservations.map(row=>row.id).sort(),[guest(2),guest(3)].sort());
    assert.equal(rank.body.counts.seated,2);
    assert.equal(rank.body.notifications.length,2);
    assert.equal((await postApi('snapshot',{post:firstPost,session:formerSession})).status,403);
    assert.equal((await postApi('snapshot',{post:secondPost,session:formerSession})).status,403);
    const action = await postApi('action',{post:firstPost,session:await a.evaluate(()=>sessionStorage.getItem('restomanager.employee.session')),
      action:'release',reservation:guest(1),version:(await db.json(`select to_jsonb(edit_version) from public.reservations where id=${lit(guest(1))};`))});
    assert.equal(action.status,403);
    const storeKeys=await a.evaluate(()=>[...Object.keys(localStorage),...Object.keys(sessionStorage)].sort());
    assert.deepEqual(storeKeys,['restomanager.employee.post','restomanager.employee.session','restomanager.employee.switch']);
    pass('passation A vers B sur le poste partagé, actualisation, jeton A révoqué et actions hors rang refusées');

    const departure=a.locator('.employee-table-list li').filter({has:a.getByText('Table 23',{exact:true})});
    await departure.getByRole('button',{name:'Libérer',exact:true}).click();
    await departure.getByRole('button',{name:'Confirmer le départ',exact:true}).click();
    await b.getByText('Aucun passage installé dans ce rang.',{exact:true}).waitFor();
    assert.equal(await db.ok(`select status from public.reservations where id=${lit(guest(3))};`),'released');
    pass('libération confirmée sur le poste partagé, Passage actualisé sur le deuxième poste');

    const midnight=await db.json(`select to_jsonb(s) from employee_isolation_private.service_at(${lit(venue)},timestamptz '2040-01-03 00:30 Europe/Paris') s;`);
    assert.deepEqual([midnight.service_day,midnight.service_key],['2040-01-02','dinner']);
    const businessDate = rank.body.service.day;
    const parisDate = new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris',dateStyle:'short'}).format(new Date(rank.body.at));
    if (rank.body.service.key==='dinner' && businessDate!==parisDate) pass('le parcours navigateur utilisait le dîner de la veille après minuit à Paris');

    await db.ok(`insert into public.service_closures(restaurant_id,service_date,closed_by,close_mode,served_covers,served_groups,walkin_covers,hotel_covers,no_show_groups,cancelled_groups)
      values(${lit(venue)},${lit(businessDate)},${lit(manager)},'manual',0,0,0,0,0,0);`);
    await a.getByText('Qui prend le poste ?', {exact:true}).waitFor();
    assert.equal(await a.getByText('Passage synthétique B',{exact:false}).count(),0);
    await db.rollback();
    await db.ok(`select (count(*)=5) from public.reservations where restaurant_id=${lit(venue)};`).then(value=>assert.equal(value,'t'));
    assert.equal(await db.ok("select has_schema_privilege('rm_employee_isolation_service','employee_isolation_private','USAGE')"),'f');
    pass('clôture et retour arrière ferment les sessions, les réservations restent en place');
  } finally {
    await browser?.close();
    managerSite.stop();
    stationSite.stop();
    await db.stop();
  }
})().catch(error=>{console.error(error.message);process.exitCode=1;});

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');
const {employeeDatabase,token,jwt,acquirePins,manager,receiver,venue,table,guest,lit,root,station}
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
// Optional visual proofs: RM_SESSIONS_CAPTURES=<folder> stores light and dark JPEG captures.
const captures = process.env.RM_SESSIONS_CAPTURES;
async function capture(page,name,{both = true} = {}) {
  if (!captures) return;
  fs.mkdirSync(captures,{recursive:true});
  // Pairing codes and their QR are blurred: no capture carries a usable credential.
  await page.addStyleTag({content:'.rmtm-pair input,.rmtm-qr{filter:blur(6px)!important}'});
  const themes = both ? ['light','dark'] : [null];
  for (const theme of themes) {
    if (theme) await page.evaluate(value=>{document.documentElement.dataset.theme = value;},theme);
    await page.waitForTimeout(120);
    await page.screenshot({path:path.join(captures,name+(theme?'-'+(theme==='light'?'clair':'sombre'):'')+'.jpg'),type:'jpeg',quality:72,fullPage:false});
  }
  if (both) await page.evaluate(()=>{delete document.documentElement.dataset.theme;});
}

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

// axe-core in the page: no serious or critical violation on the given region.
const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
async function accessible(page,selector,label) {
  await page.waitForTimeout(400); // let colour transitions settle after a theme change
  if (!await page.evaluate(()=>Boolean(window.axe))) await page.evaluate(axeSource);
  const violations = await page.evaluate(async scope=>{
    const result = await window.axe.run(document.querySelector(scope),{resultTypes:['violations']});
    return result.violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>v.id+': '+v.nodes.map(n=>n.target.join(' ')+' '+(n.any[0]?.message||'')).join(' | '));
  },selector);
  assert.deepEqual(violations,[],'Accessibilité '+label);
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

    const idleSeconds = 15;
    let stationIdle = 300;
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
    async function context(viewport,hasTouch,isMobile=false) {
      const ctx = await browser.newContext({viewport,hasTouch,isMobile,serviceWorkers:'block',timezoneId:'Europe/Paris'});
      await ctx.route('**/*',route=>{
        const url = new URL(route.request().url());
        return [managerSite.origin,stationSite.origin].includes(url.origin) ? route.continue() : route.abort();
      });
      await ctx.routeWebSocket('**/*',websocket=>websocket.close());
      // The station opens Réception / Administration on the protected manager origin.
      await ctx.route(stationSite.origin+'/employee-station.html*',async route=>{
        const response=await route.fetch();
        await route.fulfill({response,body:(await response.text())
          .replace('content="https://restomanager-v3-supabase-integration.onrender.com"','content="'+managerSite.origin+'"')
          .replace('name="rm-station-idle-seconds" content="300"','name="rm-station-idle-seconds" content="'+stationIdle+'"')});
      });
      return ctx;
    }
    if (process.env.RM364_SCENARIO === '1') {
      const [pin] = acquirePins();
      assert.equal((await admin('create-profile',{name:'Serveur Alpha',role:'server',pin})).status,200,'création d’un Serveur (contrat #367)');
      const state=(await admin('list')).body;
      assert.equal((await admin('assign-rank',{id:state.profiles[0].id,rank:'rang-a',
        address:state.service.day+':'+state.service.key})).status,200,'attribution du rang au Serveur');
      const code=(await admin('enroll',{name:'Tablette paysage'})).body.pairCode;
      const landscape=await context({width:1024,height:768},true);
      const page=await landscape.newPage();
      await page.goto(stationSite.origin+'/employee-station.html');
      const form = page.locator('#employeePair');
      await form.waitFor({state:'attached'});
      await page.getByText('J’ai un code d’association',{exact:true}).click();
      await form.getByLabel('Code d’association').fill(code);
      const [pairing] = await Promise.all([
        page.waitForResponse(response=>new URL(response.url()).pathname===endpoint &&
          response.request().postDataJSON()?.operation==='pair'),
        form.getByRole('button',{name:'Associer le poste'}).click()
      ]);
      assert.equal(pairing.status(),200,'association manuelle acceptée par le serveur');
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
    async function managerPage(role='fb_admin',channel='dev',ctx=adminContext) {
      const page = await ctx.newPage();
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
    const entry=management.locator(':scope > summary').getByText('Équipe et accès',{exact:true});
    const entryHead=management.locator(':scope > summary');
    await entry.waitFor();
    assert.equal(await pc.locator('#manageEmployees').count(),1);
    assert.equal(await pc.locator('#manageEmployeesToggle').count(),0);
    assert.equal(await management.getByText('Rangs du service',{exact:true}).count(),0);
    await entryHead.press('Enter');
    await management.getByText('Ajouter un employé',{exact:true}).click();
    const formLabel=management.getByText('Nom de l’employé',{exact:true});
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
    await management.locator(':scope > summary').waitFor({state:'hidden'});
    await establishment.click();
    assert.equal(await formLabel.isVisible(),false,'Le sous-panneau se referme avec Mon établissement');
    await entry.click();
    await management.getByText('Ajouter un employé',{exact:true}).click();
    pass('Gestion → Mon établissement → Équipe et accès, clavier, clair/sombre et fermeture du parent');
    const [pinA,pinB,wrongPin] = acquirePins();
    const [pinHost] = acquirePins().filter(value=>![pinA,pinB,wrongPin].includes(value));
    for (const [name,value,role] of [['Serveur Alpha',pinA,'server'],['Serveur Bravo',pinB,'server'],['Accueil Charlie',pinHost,'host']]) {
      await management.getByLabel('Nom de l’employé').fill(name);
      await management.locator('form[data-employee-operation="create-profile"]').getByLabel('Rôle').selectOption(role);
      await management.getByRole('button',{name:'Créer et définir le PIN'}).click();
      await pins(pc,value);
      await management.locator('.employee-manager-row[data-name="'+name+'"]').waitFor();
    }
    const hostCard = management.locator('.employee-manager-row[data-name="Accueil Charlie"]');
    await hostCard.getByText('Tout l’établissement',{exact:true}).waitFor();
    assert.equal(await hostCard.getByLabel('Rang du service').count(),0,'l’Accueil n’a pas de rang');
    for (const [name,rank] of [['Serveur Alpha','rang-a'],['Serveur Bravo','rang-b']]) {
      const row = management.locator('.employee-manager-row[data-name="'+name+'"]');
      assert.equal(await row.getByLabel('Rang du service').isVisible(),false);
      await row.locator('.rmtm-profile-settings > summary').click();
      await row.getByLabel('Rang du service').selectOption(rank);
      await row.getByRole('button',{name:'Attribuer'}).click();
      await management.locator('[role=status]').getByText('Enregistré.',{exact:true}).waitFor();
    }
    async function enroll(name) {
      await management.getByLabel('Nom de l’appareil').fill(name);
      await management.getByRole('button',{name:'Générer un code d’association'}).click();
      await management.locator('[role=status]').getByText('Enregistré.',{exact:true}).waitFor();
      const code=await management.locator('input[readonly]').inputValue();
      await management.getByRole('img',{name:'QR code d’association du poste'}).waitFor();
      if (name === 'Poste partagé') await capture(pc,'pc-11-gestion-code-association');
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
      const form = page.locator('#employeePair');
      await form.waitFor({state:'attached'});
      assert.equal(await form.isVisible(),false,'la saisie manuelle est initialement repliée');
      await page.getByText('J’ai un code d’association',{exact:true}).click();
      await form.waitFor();
      const [response] = await Promise.all([
        page.waitForResponse(response=>new URL(response.url()).pathname===endpoint &&
          response.request().postDataJSON()?.operation==='pair'),
        form.evaluate((form,code)=>{
          form.elements.credential.value = code;
          form.requestSubmit();
        },post)
      ]).catch(()=>{ throw Error('Échec de l’association manuelle sur le poste de test.'); });
      assert.equal(response.status(),200,'association manuelle acceptée par le serveur');
      await page.getByText('Serveur Alpha',{exact:true}).waitFor();
    }
    await Promise.all([pair(a,firstPair),pair(b,secondPair)]);
    const [firstPost,secondPost] = await Promise.all([a,b].map(page=>page.evaluate(()=>localStorage.getItem('restomanager.employee.post'))));
    assert.ok(firstPost && secondPost && firstPost!==secondPost,'téléphone et tablette associés séparément');
    assert.equal((await postApi('pair',{code:firstPair})).status,403);
    assert.equal((await postApi('open',{post:firstPost,employee:alpha,pin:wrongPin})).status,403);
    pass('saisie manuelle repliée puis ouverte, association HTTP 200 des deux postes distincts');
    pass('gestion réelle, enrôlement à usage unique et PIN erroné refusé');

    const tabs=a.getByRole('tablist',{name:'Espaces'});
    assert.deepEqual(await tabs.getByRole('tab').allInnerTexts(),['Restaurant','Réception','Administration']);
    assert.equal(await a.getByRole('tab',{name:'Restaurant'}).getAttribute('aria-selected'),'true');
    await a.getByRole('tab',{name:'Restaurant'}).focus();
    await a.keyboard.press('ArrowRight');
    assert.equal(await a.getByRole('tab',{name:'Réception'}).getAttribute('aria-selected'),'true');
    assert.equal(await a.getByRole('link',{name:'Ouvrir l’accès protégé'}).getAttribute('href'),managerSite.origin+'/v3-connected.html');
    await a.keyboard.press('End');
    const adminPanel=a.getByRole('tabpanel');
    await adminPanel.getByText('Jamais par code PIN.',{exact:true}).waitFor();
    assert.equal(await adminPanel.getByRole('link',{name:'Ouvrir l’accès protégé'}).getAttribute('href'),managerSite.origin+'/v3-connected.html#administration');
    assert.equal(await adminPanel.locator('.rmemp-keys').count(),0,'aucun pavé PIN pour l’Administration');
    await capture(a,'telephone-02-ouverture-administration');
    for (const theme of ['light','dark']) {
      await a.evaluate(value=>{document.documentElement.dataset.theme = value;},theme);
      await accessible(a,'#employeeRoot','ouverture '+theme);
    }
    await a.evaluate(()=>{delete document.documentElement.dataset.theme;});
    await b.getByRole('tab',{name:'Réception'}).click();
    await capture(b,'tablette-03-ouverture-reception');
    await b.getByRole('tab',{name:'Restaurant'}).click();
    await capture(b,'tablette-01-ouverture-restaurant');
    await a.keyboard.press('Home');
    await capture(a,'telephone-01-ouverture-restaurant');
    const tile=a.getByRole('button',{name:'Accueil Charlie · Accueil Restaurant',exact:true});
    await tile.getByText('Accueil Restaurant · Tout l’établissement',{exact:true}).waitFor();
    await a.getByRole('button',{name:'Serveur Alpha · Serveur',exact:true}).getByText('Serveur · Rang A',{exact:true}).waitFor();
    pass('écran d’ouverture Restaurant / Réception / Administration au clavier, accès protégé existant, profils avec rôle et rang');

    await Promise.all([enter(a,'Serveur Alpha',pinA),enter(b,'Serveur Bravo',pinB)]);
    await assertScope(a,'A','B');
    await assertScope(b,'B','A');
    await capture(a,'telephone-04-service-serveur-rang-a');
    await accessible(a,'#employeeRoot','service téléphone');
    await capture(b,'tablette-04-service-serveur-rang-b');
    await withSurfaceChecks(a,390,844);
    await withSurfaceChecks(b,834,1112);
    await withSurfaceChecks(b,1024,768);
    await withSurfaceChecks(b,1440,950);
    const managerView = await db.snapshot(39);
    assert.deepEqual(managerView.reservations.map(row=>row.id).sort(),[1,2,3,4,5].map(guest).sort());
    await pc.locator('#manageEmployees > summary').click();
    await pc.waitForFunction(()=>window.RestoSharedReservations.filter(row=>row.client?.startsWith('Réservation synthétique')).length===2);
    pass('deux postes simultanés et vue Responsable complète · navigateur 390/834/1024/1440 px');

    const beforeLock=await a.evaluate(()=>sessionStorage.getItem('restomanager.employee.session'));
    const refuseClose = async route=>{
      if (route.request().postDataJSON()?.operation === 'close') {
        return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,code:'unavailable'})});
      }
      return route.fallback();
    };
    const stationApi = '**'+endpoint;
    await a.route(stationApi,refuseClose);
    await a.keyboard.press('Alt+KeyV');
    await a.getByText(/Fermeture non confirmée/).waitFor();
    assert.equal(await a.locator('.rmemp-keys').count(),0,'pas de PIN avant fermeture confirmée');
    assert.equal(await a.getByText('Réservation synthétique A',{exact:true}).count(),0,'vue privée purgée malgré l’échec');
    await a.unroute(stationApi,refuseClose);
    const closed=a.waitForResponse(response=>new URL(response.url()).pathname===endpoint &&
      response.request().postDataJSON()?.operation==='close');
    await a.getByRole('button',{name:'Réessayer la fermeture'}).click();
    await a.getByText('Poste verrouillé',{exact:true}).waitFor();
    await closed;
    await capture(a,'telephone-05-poste-verrouille');
    await accessible(a,'#employeeRoot','poste verrouillé');
    assert.equal(await a.evaluate(()=>sessionStorage.getItem('restomanager.employee.session')),null);
    assert.equal(await a.getByText('Réservation synthétique A',{exact:true}).count(),0,'vues privées masquées pendant le verrouillage');
    assert.equal((await postApi('snapshot',{post:firstPost,session:beforeLock})).status,403,'jeton fermé côté serveur');
    await a.getByRole('button',{name:'Changer d’utilisateur',exact:true}).waitFor();
    await pins(a,pinA);
    await a.getByRole('button',{name:'Changer d’utilisateur · Serveur Alpha',exact:true}).waitFor();
    await assertScope(a,'A','B');
    await b.getByRole('button',{name:'Verrouiller',exact:true}).click();
    await b.getByText('Poste verrouillé',{exact:true}).waitFor();
    await pins(b,pinB);
    await b.getByRole('button',{name:'Changer d’utilisateur · Serveur Bravo',exact:true}).waitFor();
    pass('verrouillage Alt+V et bouton : session fermée en base, vues masquées, reprise par le PIN du même profil');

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

    await b.getByRole('button',{name:/Changer d’utilisateur/}).click();
    await enter(b,'Accueil Charlie',pinHost);
    await b.getByText('Accueil Restaurant',{exact:true}).first().waitFor();
    await b.getByRole('button',{name:'Live Floor',exact:true}).click();
    for (const label of ['Table 21','Table 22','Table 23']) await b.locator('.employee-table-list').getByText(label,{exact:true}).waitFor();
    await b.setViewportSize({width:1440,height:950});
    await capture(b,'pc-06-service-accueil-tout-etablissement');
    await b.setViewportSize({width:834,height:1112});
    await capture(b,'tablette-06-service-accueil-tout-etablissement');
    const hostView=await postApi('snapshot',{post:secondPost,session:await b.evaluate(()=>sessionStorage.getItem('restomanager.employee.session'))});
    assert.deepEqual(hostView.body.rights.scopes,['all']);
    assert.equal(hostView.body.tables.length,3);
    await b.getByRole('button',{name:'Ouvrir le plan Live Floor'}).click();
    const hostFloor=b.locator('#rmLiveFloor');
    await hostFloor.locator('[data-id="t-'+table(21)+'"]').first().waitFor();
    await hostFloor.locator('[data-id="t-'+table(22)+'"]').first().waitFor();
    await b.keyboard.press('Escape');
    pass('Accueil Restaurant : tables de tous les rangs, en liste et dans le plan Live Floor');

    await a.getByRole('button',{name:/Changer d’utilisateur/}).click();
    await a.getByRole('button',{name:'Serveur Alpha · Serveur',exact:true}).click();
    for (let attempt=0;attempt<5;attempt++) {
      await pins(a,wrongPin);
      await a.getByText('Code incorrect. Réessayez.',{exact:true}).waitFor();
    }
    await a.keyboard.press('Escape');
    const lockedTile=a.getByRole('button',{name:'Serveur Alpha · Serveur · PIN verrouillé',exact:true});
    await lockedTile.waitFor();
    await capture(a,'telephone-07-profil-pin-verrouille');
    await lockedTile.click({force:true});
    await a.getByText(/Le code de Serveur Alpha est verrouillé/).waitFor();
    assert.equal(await a.locator('.rmemp-keys').count(),0,'profil verrouillé : aucun pavé');
    if (await pc.locator('#manageEmployees').evaluate(node=>node.open)) await pc.locator('#manageEmployees > summary').click();
    await pc.locator('#manageEmployees > summary').click();
    const alphaCard=management.locator('.employee-manager-row[data-name="Serveur Alpha"]');
    await alphaCard.getByText('PIN verrouillé',{exact:true}).waitFor();
    await alphaCard.scrollIntoViewIfNeeded();
    await capture(pc,'pc-08-gestion-equipe-et-acces');
    // The summary reuses the Gestion group subtitle style (pre-existing 4.31:1 on white).
    await accessible(pc,'#manageEmployees > .rmtm','Équipe et accès');
    await alphaCard.locator('.rmtm-profile-settings > summary').click();
    await alphaCard.getByRole('button',{name:'Débloquer le PIN'}).click();
    await management.locator('[role=status]').getByText('Enregistré.',{exact:true}).waitFor();
    await a.getByRole('button',{name:'Actualiser',exact:true}).click();
    await a.getByRole('button',{name:'Serveur Alpha · Serveur',exact:true}).click();
    await pins(a,pinA);
    await a.getByRole('button',{name:'Changer d’utilisateur · Serveur Alpha',exact:true}).waitFor();
    pass('cinq PIN erronés : profil verrouillé sur le poste et dans Gestion, déblocage par le Responsable puis connexion');

    stationIdle = idleSeconds;
    await a.reload();
    await a.getByRole('button',{name:'Changer d’utilisateur · Serveur Alpha',exact:true}).waitFor();
    stationIdle = 300;
    await a.getByText('Poste verrouillé',{exact:true}).waitFor({timeout:(idleSeconds+10)*1000});
    await a.getByText('Poste verrouillé après inactivité.',{exact:true}).waitFor();
    assert.equal(await a.evaluate(()=>sessionStorage.getItem('restomanager.employee.session')),null);
    pass('verrouillage automatique après '+idleSeconds+' s d’inactivité');

    await db.ok(`insert into auth.users(id) values(${lit(station(4))});
      insert into employee_isolation_private.employee_post_pool(auth_user,restaurant_id) values(${lit(station(4))},${lit(venue)});`);
    const freshPhone=await context({width:390,height:844},true,true);
    const device=await freshPhone.newPage();
    device.setDefaultTimeout(7500);
    await device.goto(stationSite.origin+'/employee-station.html');
    await device.getByText('Poste non associé',{exact:true}).waitFor();
    await capture(device,'telephone-09-poste-non-associe');
    const pairLink=await device.getByRole('link',{name:'Associer avec un compte responsable'}).getAttribute('href');
    assert.equal(pairLink,managerSite.origin+'/v3-connected.html?rm-poste=associer#administration');
    // The responsible signs in on this very device (same browser profile) with the existing access.
    const responsible=await managerPage('fb_admin','dev',freshPhone);
    await responsible.goto(pairLink);
    await responsible.waitForFunction(()=>window.RestoSharedDataLoaded===true);
    const enrollName=responsible.locator('#rmtmEnroll input[name="name"]');
    await enrollName.waitFor();
    await responsible.waitForFunction(()=>document.activeElement?.closest('#rmtmEnroll'));
    assert.equal(new URL(responsible.url()).searchParams.has('rm-poste'),false);
    await enrollName.fill('Téléphone terrasse');
    await capture(responsible,'telephone-10-gestion-associer-cet-appareil',{both:false});
    await Promise.all([
      responsible.waitForURL(url=>url.origin===stationSite.origin),
      responsible.locator('#rmtmEnroll').getByRole('button',{name:'Associer cet appareil',exact:true}).click()
    ]);
    await responsible.getByRole('button',{name:'Serveur Alpha · Serveur',exact:true}).waitFor();
    assert.equal(new URL(responsible.url()).hash,'','code retiré de l’adresse');
    assert.equal(await responsible.evaluate(()=>history.length>0 && !location.href.includes('pair=')),true);
    assert.match(await responsible.evaluate(()=>localStorage.getItem('restomanager.employee.post')),/^[a-f0-9]{64}$/);
    await freshPhone.close();
    pass('association sécurisée de l’appareil via l’accès Responsable existant, code à usage unique transmis en fragment puis effacé');

    const midnight=await db.json(`select to_jsonb(s) from employee_isolation_private.service_at(${lit(venue)},timestamptz '2040-01-03 00:30 Europe/Paris') s;`);
    assert.deepEqual([midnight.service_day,midnight.service_key],['2040-01-02','dinner']);
    const businessDate = rank.body.service.day;
    const parisDate = new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris',dateStyle:'short'}).format(new Date(rank.body.at));
    if (rank.body.service.key==='dinner' && businessDate!==parisDate) pass('le parcours navigateur utilisait le dîner de la veille après minuit à Paris');

    await pins(a,pinA);
    await a.getByRole('button',{name:'Changer d’utilisateur · Serveur Alpha',exact:true}).waitFor();
    await db.ok(`insert into public.service_closures(restaurant_id,service_date,closed_by,close_mode,served_covers,served_groups,walkin_covers,hotel_covers,no_show_groups,cancelled_groups)
      values(${lit(venue)},${lit(businessDate)},${lit(manager)},'manual',0,0,0,0,0,0);`);
    await a.getByText('Qui prend le service ?', {exact:true}).waitFor();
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

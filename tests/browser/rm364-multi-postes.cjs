'use strict';
// Two real browser contexts and the existing gateway, backed by disposable PostgreSQL.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');
const {employeeDatabase, acquirePins, token, jwt, manager, receiver, venue, table, guest, lit, root}
  = require('../postgres/rm-employee-service-support.cjs');

const endpoint = '/functions/v1/rm-employee';
const sql = 'supabase/proposals/rm364-employee-reassignment/reassignment-v1';
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
  '.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
const destination = table(24);
const stations = [
  {name:'Serveur Alpha', label:'Poste Alpha', booking:guest(1), from:table(21), number:21, viewport:{width:1024,height:768}},
  {name:'Serveur Bravo', label:'Poste Bravo', booking:guest(2), from:table(25), number:25, viewport:{width:1280,height:800}}
];

async function loopback(handler) {
  const server = http.createServer(async (req,res)=>{
    try {
      const url = new URL(req.url,'http://127.0.0.1');
      if (url.pathname === endpoint && req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const response = await handler(new Request(url,{method:'POST', headers:req.headers, body:Buffer.concat(chunks)}));
        res.writeHead(response.status,Object.fromEntries(response.headers)).end(await response.text());
        return;
      }
      const file = decodeURIComponent(url.pathname).slice(1);
      const type = mime[path.extname(file)];
      if (req.method !== 'GET' || !type || !/^[\w./-]+$/.test(file) ||
          file.split('/').some(part=>part.startsWith('.')) || file.startsWith('supabase/')) {
        res.writeHead(404).end();return;
      }
      const asset = await fs.readFile(path.join(root,file));
      res.writeHead(200,{'Content-Type':type}).end(asset);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);server.listen(0,'127.0.0.1',resolve);
  });
  return {origin:'http://127.0.0.1:'+server.address().port,
    stop:()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));}};
}

// Hold both existing gateway calls just before PostgreSQL. No write can complete
// until both confirms reach the same boundary. Fail before the station's request timeout.
function confirmationBarrier(database) {
  const arrivals = [];
  let release;
  const ready = new Promise(resolve=>{release=resolve;});
  let timer;
  return {
    arrivals,
    async reassign(...args) {
      if (args[4] !== destination) return database.reassignment(...args);
      arrivals.push(args[2]);
      if (arrivals.length === 1) timer = setTimeout(()=>release(false),4_000);
      if (arrivals.length === 2) {clearTimeout(timer);release(true);}
      if (!await ready) throw Error('Les deux confirmations ne sont pas arrivées.');
      return database.reassignment(...args);
    },
    close(){clearTimeout(timer);release(false);}
  };
}

const control = (page,text) => page.getByRole('button',{name:text,exact:true});
const choose = page => page.getByRole('button',{name:/^Choisir Table 24 ·/});
const status = (page,text) => page.getByText(text,{exact:true}).first();
const responseFor = (page,operation,dest) => page.waitForResponse(response=>{
  if (new URL(response.url()).pathname !== endpoint || response.request().method() !== 'POST') return false;
  const request = response.request().postDataJSON();
  return request.operation === operation && (dest === undefined || request.destination === dest);
});

async function openStation(browser,origin,station,pin,code) {
  const ctx = await browser.newContext({viewport:station.viewport,hasTouch:true,serviceWorkers:'block',timezoneId:'Europe/Paris'});
  await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
  await ctx.routeWebSocket('**/*',socket=>socket.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(12_000);
  await page.goto(origin+'/employee-station.html');
  await status(page,'J’ai un code d’association').click();
  const form = page.locator('#employeePair');
  const paired = responseFor(page,'pair');
  await form.evaluate((node,value)=>{node.elements.credential.value=value;node.requestSubmit();},code);
  assert.equal((await paired).status(),200);
  await page.getByRole('button',{name:new RegExp(station.name)}).first().click();
  await page.locator('.rmemp-keys [data-rmemp-action="pin-digit"]').first().waitFor();
  const opened = responseFor(page,'open');
  await page.evaluate(value=>{
    for (const key of value) document.querySelector('.rmemp-keys [data-rmemp-action="pin-digit"]')
      .dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key}));
  },pin);
  assert.equal((await opened).status(),200);
  await control(page,'Changer d’utilisateur · '+station.name).waitFor();
  await control(page,'Ouvrir le plan Live Floor').click();
  await page.locator('#rmLiveFloor [data-id="t-'+station.from+'"]').first().click();
  await page.locator('#rmLiveFloor').getByRole('button',{name:'Placer la réservation',exact:true}).click();
  await control(page,'Installer à Table '+station.number).waitFor();
  return page;
}

async function main() {
  const db = await employeeDatabase();
  let browser,site,barrier,handler;
  try {
    await db.apply('supabase/proposals/rm-release-05-capacity/capacity-v1.PROPOSAL.sql');
    await db.apply(sql+'.PROPOSAL.sql');
    await db.enable();
    const signature = 'employee_isolation_private.reassignment(bytea,bytea,uuid,uuid,uuid)';
    assert.deepEqual(await db.json(`select jsonb_object_agg(role,has_function_privilege(role,${lit(signature)},'EXECUTE'))
      from unnest(array['anon','authenticated','service_role','rm_employee_isolation_service']) role`),
      {anon:false,authenticated:false,service_role:false,rm_employee_isolation_service:true});
    await db.ok(`insert into public.restaurant_tables(id,restaurant_id,room_id,label,seats)
      select fixtures.id,t.restaurant_id,t.room_id,fixtures.label,4 from public.restaurant_tables t
      cross join (values (${lit(destination)}::uuid,'Table 24'),(${lit(stations[1].from)}::uuid,'Table 25')) fixtures(id,label)
      where t.id=${lit(stations[0].from)};
      update public.reservation_tables set table_id=${lit(stations[1].from)} where reservation_id=${lit(stations[1].booking)};
      update public.live_floor_service_ranks set sections=jsonb_set(sections,'{0,tables}',
        (sections#>'{0,tables}')||jsonb_build_array(${lit(destination)}::text,${lit(stations[1].from)}::text))
      where restaurant_id=${lit(venue)};`);
    const reservations = () => db.json(`select jsonb_object_agg(r.id,jsonb_build_object(
      'status',r.status,'version',r.edit_version,'tables',array(select t.table_id from public.reservation_tables t
      where t.reservation_id=r.id order by t.table_id)))
      from public.reservations r where r.id in (${stations.map(s=>lit(s.booking)).join(',')})`);
    const actions = () => db.ok("select count(*) from employee_isolation_private.employee_actions where action='reassign'");

    const {employeeHandler} = await import('../../supabase/functions/_shared/rm-employee-gateway.mjs');
    site = await loopback(request=>handler(request));
    barrier = confirmationBarrier(db.database);
    const managerOrigin = 'http://127.0.0.1:1';
    const adminJwt = jwt(), receptionJwt = jwt();
    const config = {managerOrigin,stationOrigin:site.origin,pepper:token()};
    const managerId = async header=>header==='Bearer '+adminJwt?manager:header==='Bearer '+receptionJwt?receiver:null;
    const serve = database=>employeeHandler({config,managerId,database});
    handler = serve({...db.database,reassignment:barrier.reassign});
    const adminRequest = (operation,fields={},authorization=adminJwt)=>handler(new Request(managerOrigin+endpoint,{
      method:'POST',headers:{Origin:managerOrigin,Authorization:'Bearer '+authorization,'Content-Type':'application/json'},
      body:JSON.stringify({operation,...fields})
    }));
    async function admin(operation,fields) {
      const response = await adminRequest(operation,fields);
      assert.equal(response.status,200,'Opération de préparation locale refusée');
      return response.json();
    }
    assert.equal((await adminRequest('list',{},receptionJwt)).status,403);
    const pins = acquirePins();
    for (const [i,station] of stations.entries())await admin('create-profile',{name:station.name,role:'server',pin:pins[i]});
    const roster = await admin('list');
    assert.ok(roster.service?.day&&roster.service.key,'Service fictif ouvert');
    const codes = [];
    for (const station of stations) {
      const profile = roster.profiles.find(row=>row.name === station.name);
      await admin('assign-rank',{id:profile.id,rank:'rang-a',address:roster.service.day+':'+roster.service.key});
      codes.push((await admin('enroll',{name:station.label})).pairCode);
    }
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
    const pages = await Promise.all(stations.map((station,i)=>openStation(browser,site.origin,station,pins[i],codes[i])));
    assert.notEqual(pages[0].context(),pages[1].context());
    const distinct = await Promise.all(pages.map(page=>page.evaluate(()=>localStorage.getItem('restomanager.employee.post'))));
    assert.ok(distinct[0]&&distinct[1]&&distinct[0]!==distinct[1],'Postes associés séparément');
    const before = await reservations();
    for (const [i,page] of pages.entries()) {
      assert.equal(await page.locator('#rmLiveFloor [data-id="t-'+table(22)+'"]').count(),0,'Table hors rang invisible');
      assert.deepEqual(before[stations[i].booking].tables,[stations[i].from]);
      await control(page,'Changer de table').click();
      await choose(page).waitFor();
      assert.equal(await page.getByRole('button',{name:/^Choisir Table 22 ·/}).count(),0);
    }
    await control(pages[0],'Garder la table actuelle').click();
    assert.deepEqual(await reservations(),before,'Annulation locale sans changement');
    await control(pages[0],'Changer de table').click();
    await choose(pages[0]).waitFor();
    assert.equal(await actions(),'0');
    const refreshed = Promise.all(pages.map(page=>page.waitForResponse(async response=>{
      if (new URL(response.url()).pathname!==endpoint || response.request().postDataJSON()?.operation!=='snapshot') return false;
      const {reservations:rows} = await response.json();
      const moved = rows?.find(row=>row.table_ids.includes(destination));
      if (!moved) return false;
      const other = stations.find(station=>station.booking!==moved.id);
      return rows.some(row=>row.id===other?.booking&&row.table_ids.includes(other.from));
    },{timeout:20_000}))).then(()=>true,()=>false);
    const confirmations = pages.map(async page=>{
      const response = responseFor(page,'reassignment',destination);
      await choose(page).click();
      return response;
    });
    const results = await Promise.all(confirmations);
    assert.deepEqual(barrier.arrivals.slice().sort(),stations.map(s=>s.booking).sort());
    assert.deepEqual(results.map(r=>r.status()).sort(),[200,409]);
    const winner = results.findIndex(r=>r.status()===200), loser = 1-winner;
    assert.equal((await results[loser].json()).code,'conflict');
    await status(pages[winner],'Table modifiée. Le client n’est pas encore installé.').waitFor();
    await status(pages[loser],'Changement refusé. La table prévue est conservée.').waitFor();
    const after = await reservations();
    const accepted = stations[winner], refused = stations[loser];
    assert.deepEqual(after[accepted.booking].tables,[destination]);
    assert.equal(after[accepted.booking].status,'arrived');
    assert.notEqual(after[accepted.booking].version,before[accepted.booking].version);
    assert.deepEqual(after[refused.booking],before[refused.booking],'Refus : affectation, statut et version conservés');
    assert.equal(await actions(),'1');
    assert.equal(await db.ok(`select count(*) from public.reservation_tables where table_id=${lit(destination)}`),'1');
    await control(pages[winner],'Installer à Table 24').waitFor();
    await control(pages[loser],'Installer à Table '+refused.number).waitFor();
    // Both stations receive the corrected projection without a forced reload.
    assert.ok(await refreshed,'Les deux postes ont reçu les nouvelles affectations');
    await control(pages[loser],'Changer de table').click();
    await status(pages[loser],'Tables disponibles dans ton rang').waitFor();
    assert.equal(await choose(pages[loser]).count(),0,'La destination prise ne peut plus être proposée');
    await control(pages[loser],'Garder la table actuelle').click();
    console.log('PASS concurrence réelle, une affectation, refus conservé et synchronisation des deux postes');

    // Simulate withdrawal of the operation at the local gateway before SQL rollback.
    handler = serve({...db.database,reassignment:async()=>({ok:false,code:'denied'})});
    await db.apply(sql+'.ROLLBACK.sql');
    assert.equal(await db.ok(`select to_regprocedure(${lit(signature)}) is null`),'t');
    const denied = responseFor(pages[loser],'reassignment',null);
    await control(pages[loser],'Changer de table').click();
    assert.equal((await denied).status(),403);
    await status(pages[loser],'Changement de table indisponible.').waitFor();
    await control(pages[loser],'Installer à Table '+refused.number).waitFor();
    assert.deepEqual(await reservations(),after);
    assert.equal(await actions(),'1');
    console.log('PASS repli isolé : opération retirée, affectations et journal conservés');
  } finally {
    barrier?.close();
    await browser?.close();
    await site?.stop();
    await db.stop();
  }
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});

'use strict';
// The production connection module and generated editor run against a local, in-memory Data API.
const path=require('node:path'),fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const site='http://localhost:38383';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const restaurant='6a750000-0000-4000-8000-000000000001';
const [user,room,table,prestige]=[2,3,4,5].map(id);
const html='<meta name="restomanager-channel" content="dev"><div id="liveFloorMount" data-shell-ready="true"></div>'+
  '<script src="/reservation-engine.js"></script><script type="module" src="/rm-livefloor-connection.mjs"></script>';
const apiModule=`export const supabase={
 from(table){const keys={},q={select(){return q},eq(k,r){if(k==='restaurant_id'&&r!==window.RestoNotificationContext.restaurantId)throw Error('scope');keys[k]=r;return q},
 order(){return q},limit(){return window.fixture(table==='live_floor_rank_templates'?'rank-templates':'history')},maybeSingle(){return window.fixture(table==='live_floor_service_ranks'?'rank-read':'read',keys)}};return q},
 rpc:(name,args)=>window.fixture(name,args)
};`;
const allowed=new Set(['/ui/fullscreen/native-fullscreen.mjs','/reservation-engine.js','/rm-livefloor-connection.mjs','/rm-livefloor-data.mjs',
  '/service-v3-express-data.mjs','/placement-express-adapter.mjs','/rm-livefloor.js',
  '/service-rooms/placement-scope.mjs', // Exact local module required by the production connection (RM384/RM393).
  '/ui/live-floor/lf-toolbar.mjs','/ui/live-floor/lf-expected-panel.mjs','/ui/live-floor/lf-passage.mjs',
  '/ui/live-floor/lf-guest-mentions.mjs','/ui/live-floor/lf-guest-mentions-ui.mjs','/ui/live-floor/lf-icons.mjs']);
let head=null,publishedCount=0;
const serviceRanks=new Map(), rankTemplates=[];
const catalogueTables=[{id:table,number:1,roomId:room,capacity:2}];
const catalogueWrites=[],tableEdits=[];
const roomCatalogue=[{id:room,name:'Salle fictive'},{id:prestige,name:'Prestige fictive'}];
const roomWrites=[];

async function fixture(op,args) {
  if (op==='room-list') return roomCatalogue;
  if (op==='room-create') {
    assert.equal(args,'Terrasse fictive');
    const entry={id:id(61),name:args};
    roomWrites.push({create:args});
    roomCatalogue.push(entry);
    return entry;
  }
  if (op==='room-rename') {
    assert.equal(args.id,prestige);
    assert.equal(args.name,'Prestige renommée');
    roomWrites.push(args);
    const entry=roomCatalogue.find(r=>r.id===args.id);
    entry.name=args.name;
    return entry;
  }
  if (op==='catalogue-edit') {
    assert.deepEqual(args,{id:id(44),label:'Table 45',seats:6,roomId:prestige});
    tableEdits.push(args);
    const target=catalogueTables.find(entry=>entry.id===args.id);
    Object.assign(target,{number:45,capacity:6,roomId:args.roomId});
    return true;
  }
  if (op==='catalogue-list') return catalogueTables;
  if (op==='catalogue-create') {
    assert.equal(args.roomId,prestige);
    assert.equal(args.label,'Table 44');
    assert.equal(args.seats,4);
    catalogueWrites.push(args);
    const created={id:id(44),number:44,roomId:prestige,capacity:4};
    catalogueTables.push(created);
    return created;
  }

  if (op==='rank-templates') return {data:rankTemplates,error:null};
  if (op==='rank-read') {
    await new Promise(resolve=>setTimeout(resolve,300));
    return {data:serviceRanks.get(args.service_day+':'+args.service_key) ?? null,error:null};
  }
  if (op==='read') return {data:head,error:null};
  if (op==='history') return {data:publishedCount?[{version:1,draft_version:1,published_at:'2032-01-01T00:00:00Z'}]:[],error:null};
  assert.equal(args.p_restaurant,restaurant);assert.equal(args.p_user,user);
  if (op==='save_live_floor_ranks_v1') {
    const key=args.p_day+':'+args.p_service, revision=serviceRanks.get(key)?.revision ?? 0;
    if (args.p_revision!==revision) return {error:{code:'40001'}};
    serviceRanks.set(key,{revision:revision+1,sections:args.p_sections});return {data:revision+1};
  }
  if (op==='create_live_floor_rank_template_v1') {
    rankTemplates.push({name:args.p_name,sections:args.p_sections});return {data:null};
  }
  if (args.p_expected_version!==(head?.draft_version ?? 0)) return {error:{code:'40001'}};
  if (op==='save_live_floor_draft_v1') {
    head??={restaurant_id:restaurant,draft_version:0,published_version:0,published:null};
    head.draft=args.p_payload;return {data:++head.draft_version};
  }
  assert.equal(op,'publish_live_floor_v1');assert.equal(args.p_expected_published,head.published_version);
  head.published=head.draft;publishedCount++;return {data:++head.published_version};
}
async function device(browser, viewport, {dimensions=false}={}) {
  const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce',viewport});
  await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if (u.origin!==site) throw Error('External request');
    if (u.pathname==='/') return route.fulfill({contentType:'text/html',body:(dimensions?'<meta name="restomanager-live-floor-dimensions" content="qa">':'')+html});
    if (u.pathname==='/supabase-service-bridge.js') return route.fulfill({contentType:'text/javascript',body:apiModule});
    assert.ok(allowed.has(u.pathname),u.pathname);
    return route.fulfill({contentType:'text/javascript',body:await fs.readFile(path.join(root,u.pathname))});
  });
  await ctx.exposeFunction('fixture',fixture);
  await ctx.addInitScript(({restaurant,user,room,table,prestige})=>{
    window.RestoScreens={current:()=>'live-floor',request:async()=>true};
    window.RestoNotificationContext={role:'fb_admin',userId:user,restaurantId:restaurant};
    window.RestoLiveFloorSnapshotScope=JSON.stringify([restaurant,user]);
    window.RestoExpressSnapshotRestaurantId=restaurant;window.RestoSharedDataLoaded=true;
    window.RestoSharedReservations=[];window.RestoSyncState='ok';window.RestoFusionLinks=[];
    let tables=[{id:table,number:1,roomId:room,capacity:2}];
    let rooms=[{id:room,name:'Salle fictive'},{id:prestige,name:'Prestige fictive'}];
    Promise.all([window.fixture('room-list'),window.fixture('catalogue-list')]).then(([r,t])=>{rooms=r;tables=t;window.dispatchEvent(new Event('restomanager:supabase-snapshot'));});
    window.TableStore={get:()=>({rooms,tables})};
    window.RestoSupabaseReady=true;
    window.RestoUpdateRestaurantTable=args=>window.fixture('catalogue-edit',args);
    window.RestoCreateRestaurantTable=args=>window.fixture('catalogue-create',args);
    window.RestoCreateRestaurantRoom=name=>window.fixture('room-create',name);
    window.RestoRenameRestaurantRoom=(id,name)=>window.fixture('room-rename',{id,name});
    window.RestoRefreshSharedService=async()=>{
      rooms=await window.fixture('room-list');
      tables=await window.fixture('catalogue-list');
      window.dispatchEvent(new Event('restomanager:supabase-snapshot'));
    };
  },{restaurant,user,room,table,prestige});
  return {ctx,page:await ctx.newPage()};
}
async function openEditor(page) {
  await page.goto(site);await page.locator('#navEdit').click();
  await page.locator('#floorStatus').filter({hasText:/Brouillon à jour/}).waitFor();
}
const status=(p,re)=>p.locator('#floorStatus').filter({hasText:re}).waitFor();
async function resize(p,meters) {
  const w=p.locator('[data-rmw="'+room+'"]');await w.fill(String(meters));await w.press('Tab');
}
const action=(p,name)=>p.locator('[data-floor-action="'+name+'"]').click();
async function run() {
  const browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : undefined);
  try {
    const a=await device(browser,{width:1440,height:900}),b=await device(browser,{width:1280,height:800});
    // Real menu path, including the narrow portrait clip reported on Android.
    for(const viewport of [{width:360,height:720},{width:390,height:700},{width:360,height:300},{width:834,height:620},{width:1280,height:800}]){
      const {ctx,page}=await device(browser,viewport);
      await page.goto(site);
      const toggle=page.locator('#meBtn'), menu=page.locator('#menu');
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'),'true');
      const box=await menu.boundingBox();
      assert.ok(box && box.x>=0 && box.x+box.width<=viewport.width+1 &&
        box.y>=0 && box.y+box.height<=viewport.height+1,
        'menu entièrement dans la fenêtre '+JSON.stringify({viewport,box}));
      if(viewport.height===300)assert.ok(await menu.evaluate(n=>n.scrollHeight>n.clientHeight),'Le menu court défile');
      await page.keyboard.press('Escape');
      assert.equal(await toggle.getAttribute('aria-expanded'),'false');
      assert.ok(await toggle.evaluate(n=>n.getRootNode().activeElement===n));
      await toggle.click();
      // LF454 : une seule entrée visible — la colonne à partir de 1 024 px, le menu en dessous.
      const wide=viewport.width>=1024;
      assert.equal(await menu.getByRole('button',{name:'Disposition du plan'}).count(),wide?0:1);
      if(wide)await page.keyboard.press('Escape');
      const entry=wide?page.locator('#navEdit'):menu.getByRole('button',{name:'Disposition du plan'});
      assert.ok((await entry.boundingBox()).height>=44);
      await entry.click();
      await status(page,/Brouillon à jour/);
      assert.equal(await toggle.getAttribute('aria-expanded'),'false');
      assert.equal(head,null,'ouvrir le menu et l’éditeur ne doit rien enregistrer');
      await page.locator('#plan [data-id="t-'+table+'"]').click();
      await page.locator('#pType').waitFor();
      await toggle.click();
      await page.keyboard.press('Escape');
      assert.equal(await toggle.getAttribute('aria-expanded'),'false');
      assert.equal(await page.locator('#pType').count(),1,'Échap dans le menu conserve la table sélectionnée');

      await ctx.close();
    }
    await a.page.goto(site);
    await a.page.locator('#zfull').click();
    await a.page.locator('#fullDisposition').click();
    await status(a.page,/Brouillon à jour/);
    assert.ok(await a.page.locator('#fullService').isVisible());
    await resize(a.page,15);
    await status(a.page,/Brouillon enregistré.*v1/);
    assert.equal(head.draft.rooms[0].w,1500);
    assert.deepEqual(Object.keys(head.draft.pos),['t-'+table]);
    await action(a.page,'publish');
    const notice=a.page.getByRole('dialog',{name:/Publier le brouillon enregistré v1/});
    await notice.getByRole('button',{name:'Continuer à modifier'}).click();
    assert.equal(publishedCount,0,'annuler le dialogue plein écran ne publie rien');
    await a.page.locator('#fullService').click();
    assert.ok(await a.page.locator('#fullExit').isVisible());
    await a.page.locator('#fullDisposition').click();
    assert.equal(await a.page.locator('[data-rmw="'+room+'"]').inputValue(),'15.0');
    assert.equal(head.published,null);assert.ok(!JSON.stringify(head.draft).includes('Salle fictive'));
    // Seed décor in the otherwise empty room of the server-backed fixture.
    const emptyDraftRoom=head.draft.rooms.find(r=>r.id===prestige);
    assert.ok(emptyDraftRoom);
    head.draft.decor.push({id:'d'+id(6),room:prestige,type:'plant',label:'',
      x:emptyDraftRoom.x+65,y:emptyDraftRoom.y+65,w:40,h:40,r:0});
    await openEditor(b.page);
    assert.equal(await b.page.locator('[data-rmw="'+room+'"]').inputValue(),'15.0');
    await a.page.goto(site);
    await a.page.locator('#zfull').click();
    await a.page.locator('#fullDisposition').click();
    await status(a.page,/Brouillon à jour/);
    assert.equal(await a.page.locator('[data-rmw="'+room+'"]').inputValue(),'15.0');
    await action(a.page,'publish');
    await notice.getByRole('button',{name:'Confirmer la publication'}).click();
    assert.ok(await a.page.locator('#fullService').isVisible());
    await status(a.page,/Publié v1/);
    await action(a.page,'history');await a.page.locator('#floorHistory').filter({hasText:'brouillon v1'}).waitFor();
    await a.page.locator('#fullExit').click();
    await a.page.locator('#navEdit').click();
    await status(a.page,/Publié v1/);

    await b.ctx.setOffline(true);
    await resize(b.page,17);await status(b.page,/Hors ligne/);
    assert.equal(head.draft_version,1);
    await resize(a.page,16);await status(a.page,/enregistré.*v2/);
    await b.ctx.setOffline(false);await status(b.page,/Conflit/);
    assert.equal(await b.page.locator('[data-rmw="'+room+'"]').inputValue(),'17.0');
    await b.page.reload();await b.page.locator('#navEdit').click();await status(b.page,/Conflit/);
    assert.equal(await b.page.locator('[data-rmw="'+room+'"]').inputValue(),'17.0');

    const download=b.page.waitForEvent('download');await action(b.page,'export');
    const backup=JSON.parse(await fs.readFile(await (await download).path(),'utf8'));
    assert.equal(backup.payload.rooms[0].w,1700);
    b.page.once('dialog',d=>d.dismiss());await action(b.page,'reload');
    assert.equal(await b.page.locator('[data-rmw="'+room+'"]').inputValue(),'17.0');
    b.page.once('dialog',d=>d.accept());await action(b.page,'reload');
    await status(b.page,/à jour/);assert.equal(await b.page.locator('[data-rmw="'+room+'"]').inputValue(),'16.0');
    const importFile=payload=>b.page.locator('#floorImport').setInputFiles({
      name:'fictif.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
    const invalid=structuredClone(backup);invalid.payload.rooms[0].id=id(999);
    await importFile(invalid);await b.page.locator('#toastT').filter({hasText:'Import refusé'}).waitFor();
    assert.equal(head.draft_version,2);
    const cancelled=b.page.waitForEvent('dialog').then(dialog=>dialog.dismiss());
    await Promise.all([cancelled,importFile(backup)]);
    assert.equal(head.draft_version,2);
    const accepted=b.page.waitForEvent('dialog').then(dialog=>dialog.accept());
    await Promise.all([accepted,importFile(backup)]);
    await status(b.page,/enregistré.*v3/);
    assert.equal(head.draft.rooms[0].w,1700);assert.equal(head.published.rooms[0].w,1500);
    await b.page.locator('[data-nav=floor]').click();
    assert.equal(await b.page.evaluate(()=>RestoLiveFloor.layout().rooms[0].w),1500);
    assert.equal(publishedCount,1);
    const emptyRoom=head.published.rooms.find(r=>r.id===prestige);
    const roomDecor=head.published.decor.filter(d=>d.room===prestige);
    assert.ok(emptyRoom && roomDecor.length,'Fixture : salle publiée avec décor mais sans table');
    assert.ok(Object.values(head.published.pos).every(pos=>pos.room!==prestige));
    async function checkPublishedRoom(p) {
      const roomFilter=p.locator('[data-room="'+prestige+'"]');
      await roomFilter.waitFor({timeout:3000});
      await p.locator('#plan .rlab').filter({hasText:'Prestige fictive'}).waitFor();
      await p.locator('#plan [data-id="'+roomDecor[0].id+'"]').waitFor({state:'attached'});
      await p.waitForFunction(({x,y,w,h})=>{
        const plan=document.querySelector('#rmLiveFloor').shadowRoot.querySelector('#plan');
        const b=plan.viewBox.baseVal;
        return b.x<=x && b.x+b.width>=x+w && b.y<=y && b.y+b.height>=y+h;
      },emptyRoom,{timeout:3000});
      await roomFilter.click();
      assert.equal(await roomFilter.getAttribute('aria-pressed'),'true');
      await p.locator('[data-room="all"]').click();
    }
    await a.page.locator('[data-nav=floor]').click();
    await checkPublishedRoom(a.page);
    await b.page.reload();
    await checkPublishedRoom(b.page);
    const mobile=await device(browser,{width:390,height:844});
    await mobile.page.goto(site);
    await checkPublishedRoom(mobile.page);
    console.log('PASS salle sans table, décor et cadrage après publication, après actualisation et sur un second appareil.');
    // A wall-hugging decoration in a previously saved draft must not make
    // the numeric width field grow on successive reductions.
    const beforeResize=structuredClone(head.draft);
    const mainDraftRoom=beforeResize.rooms.find(r=>r.id===room);
    beforeResize.decor.push({id:'d'+id(7),room,type:'wall',label:'',
      x:mainDraftRoom.x+mainDraftRoom.w-15,y:mainDraftRoom.y+200,w:80,h:20,r:0});
    head.draft=beforeResize;
    const resizeDevice=await device(browser,{width:1440,height:900},{dimensions:true});
    await openEditor(resizeDevice.page);
    for(const [meters,version] of [[15,4],[13.9,5]]) {
      await resize(resizeDevice.page,meters);
      await status(resizeDevice.page,new RegExp('Brouillon enregistré.*v'+version));
      assert.equal(head.draft.rooms.find(r=>r.id===room).w,meters*100);
      assert.equal(head.draft.rooms.find(r=>r.id===room).h,mainDraftRoom.h);
      assert.equal(head.published_version,1);
    }
    await openEditor(resizeDevice.page);
    assert.equal(await resizeDevice.page.locator('[data-rmw="'+room+'"]').inputValue(),'13.9');
    console.log('PASS largeur avec cloison au bord : réductions successives, autosave et rechargement, publication inchangée.');
    const draftVersion=head.draft_version;
    const beforeCatalogue=structuredClone(head);
    await resizeDevice.page.locator('#floorCatalogOpen').click({timeout:3000});
    await resizeDevice.page.locator('#floorCatalogRoom').selectOption(prestige);
    await resizeDevice.page.locator('#floorCatalogNumber').fill('44');
    await resizeDevice.page.locator('#floorCatalogCapacity').fill('4');
    assert.equal(catalogueWrites.length,0);
    await resizeDevice.page.locator('#floorCatalogConfirm').click();
    await resizeDevice.page.locator('[data-place="44"]').waitFor({timeout:5000});
    assert.equal(catalogueWrites.length,1);
    assert.deepEqual(head,beforeCatalogue);
    await resizeDevice.page.locator('[data-place="44"]').click();
    await status(resizeDevice.page,new RegExp('Brouillon enregistré.*v'+(draftVersion+1)));
    assert.equal(head.draft.pos['t-'+id(44)].room,prestige);
    assert.equal(head.published_version,1);
    assert.equal(head.published.pos['t-'+id(44)],undefined);
    await resizeDevice.page.locator('#floorCatalogOpen').click();
    await resizeDevice.page.locator('#floorCatalogRoom').selectOption(prestige);
    await resizeDevice.page.locator('#floorCatalogNumber').fill('44');
    await resizeDevice.page.locator('#floorCatalogCapacity').fill('4');
    await resizeDevice.page.locator('#floorCatalogConfirm').click();
    await resizeDevice.page.locator('#toastT').filter({hasText:'Ce numéro de table existe déjà.'}).waitFor();
    assert.equal(catalogueWrites.length,1);

    await resizeDevice.page.locator('#floorCatalogCancel').click();
    const beforeRename=structuredClone(head);
    await resizeDevice.page.locator('[data-floor-rename="'+prestige+'"]').click({timeout:3000});
    await resizeDevice.page.locator('#floorRenameName').fill('Prestige renommée');
    assert.equal(roomWrites.length,0);
    await resizeDevice.page.locator('#floorRenameConfirm').click();
    await resizeDevice.page.locator('#plan .rlab').filter({hasText:'Prestige renommée'}).waitFor({timeout:4000});
    assert.deepEqual(roomWrites,[{id:prestige,name:'Prestige renommée'}]);
    assert.deepEqual(head,beforeRename,'Renommer préserve tous les plans, les rangs et leurs révisions');
    await b.page.evaluate(()=>RestoRefreshSharedService());
    await b.page.locator('#plan .rlab').filter({hasText:'Prestige renommée'}).waitFor({timeout:4000});
    console.log('PASS renommage explicite dans Gestion, propagation sur le deuxième appareil sans réécriture du plan.');

    const beforeCreate=structuredClone(head);
    await resizeDevice.page.locator('#floorRoomCreate').click({timeout:3000});
    await resizeDevice.page.locator('#floorRenameName').fill('Terrasse fictive');
    assert.equal(roomWrites.length,1);
    await resizeDevice.page.locator('#floorRenameConfirm').click();
    await resizeDevice.page.locator('#plan .rlab').filter({hasText:'Terrasse fictive'}).waitFor({timeout:4000});
    await status(resizeDevice.page,new RegExp('Brouillon enregistré.*v'+(beforeCreate.draft_version+1)));
    assert.deepEqual(roomWrites.slice(1),[{create:'Terrasse fictive'}]);
    assert.deepEqual(head.draft.rooms.slice(0,-1),beforeCreate.draft.rooms);
    for(const key of ['pos','decor','sections'])assert.deepEqual(head.draft[key],beforeCreate.draft[key]);
    assert.deepEqual(head.published,beforeCreate.published);
    assert.equal(head.published_version,beforeCreate.published_version);
    const another=await device(browser,{width:1280,height:800});
    await another.page.goto(site);
    await another.page.locator('#plan .rlab').filter({hasText:'Prestige renommée'}).waitFor({timeout:4000});
    assert.equal(await another.page.locator('#plan .rlab').filter({hasText:'Terrasse fictive'}).count(),0);
    await another.page.locator('#navEdit').click();
    await another.page.locator('#plan .rlab').filter({hasText:'Terrasse fictive'}).waitFor({timeout:4000});
    console.log('PASS création dans Gestion, brouillon retrouvé sur une autre session, publication intacte.');

    const beforeTableEdit=structuredClone(head);
    await resizeDevice.page.locator('[data-floor-table-edit="'+id(44)+'"]').click({timeout:3000});
    await resizeDevice.page.locator('#floorCatalogNumber').fill('45');
    await resizeDevice.page.locator('#floorCatalogCapacity').fill('6');
    assert.equal(tableEdits.length,0);
    await resizeDevice.page.locator('#floorCatalogConfirm').click();
    await resizeDevice.page.getByRole('heading',{name:'Table T45'}).waitFor({timeout:4000});
    assert.equal(tableEdits.length,1);
    assert.deepEqual(head,beforeTableEdit,'Identifiant, emplacement, rang et révisions restent intacts');
    assert.deepEqual(catalogueTables.find(t=>t.id===id(44)),{id:id(44),number:45,roomId:prestige,capacity:6});
    await resizeDevice.page.locator('[data-floor-table-edit="'+id(44)+'"]').click();
    await resizeDevice.page.locator('#floorCatalogNumber').fill('1');
    await resizeDevice.page.locator('#floorCatalogConfirm').click();
    await resizeDevice.page.locator('#toastT').filter({hasText:'Ce numéro de table existe déjà.'}).waitFor();
    assert.equal(tableEdits.length,1);
    console.log('PASS numéro et capacité mis à jour dans Gestion, doublon refusé, plan intact.');
    // A catalogue move must not update the published drawing implicitly.
    await resizeDevice.page.locator('#floorCatalogCancel').click();
    // Shape and custom geometry are plan-only changes, not catalogue capacity.
    await resizeDevice.page.locator('#plan [data-id="t-'+id(44)+'"]').click();
    await resizeDevice.page.locator('#pType').selectOption('rect6');
    await resizeDevice.page.locator('#pTableWidth').fill('160');
    await resizeDevice.page.locator('#pTableWidth').press('Tab');
    await resizeDevice.page.locator('#pTableDepth').fill('85');
    await resizeDevice.page.locator('#pTableDepth').press('Tab');
    await status(resizeDevice.page,/Brouillon enregistré/);
    const sizedKey='t-'+id(44);
    assert.deepEqual([head.draft.pos[sizedKey].type,head.draft.pos[sizedKey].w,head.draft.pos[sizedKey].h],['rect6',160,85]);
    assert.deepEqual(head.published,beforeTableEdit.published);
    assert.equal(catalogueTables.find(t=>t.id===id(44)).capacity,6);
    await openEditor(resizeDevice.page);
    await resizeDevice.page.locator('#plan [data-id="'+sizedKey+'"]').click();
    assert.equal(await resizeDevice.page.locator('#pTableWidth').inputValue(),'160');
    assert.equal(await resizeDevice.page.locator('#pTableDepth').inputValue(),'85');
    const publishBefore=resizeDevice.page.waitForEvent('dialog').then(dialog=>dialog.accept());
    await Promise.all([publishBefore,action(resizeDevice.page,'publish')]);
    await status(resizeDevice.page,/Plan publié/);
    const beforeMove=structuredClone(head);
    assert.equal(beforeMove.published.pos['t-'+id(44)].room,prestige);
    await resizeDevice.page.locator('[data-floor-table-edit="'+id(44)+'"]').click();
    const roomControl=resizeDevice.page.locator('#floorCatalogRoom');
    assert.equal(await roomControl.count(),0,'Le catalogue n’offre pas un second parcours de déplacement');
    assert.deepEqual(head,beforeMove);
    assert.equal(tableEdits.length,1);
    // An external move through Gestion must not hide a potentially occupied table.
    const key='t-'+id(44);
    const movedTable=catalogueTables.find(t=>t.id===id(44));
    movedTable.roomId=room;
    await another.page.reload();
    await another.page.locator('#srcBtn').filter({hasText:'plan publié à adapter'}).waitFor({timeout:4000});
    await another.page.locator('#plan [data-id="'+key+'"]').waitFor({state:'attached',timeout:4000});
    assert.deepEqual(head,beforeMove);
    movedTable.roomId=prestige;

    // A client with the feature disabled can still re-open and edit a sized revision.
    const rollback=await device(browser,{width:1280,height:800});
    await openEditor(rollback.page);
    await rollback.page.locator('#plan [data-id="'+key+'"]').click();
    assert.equal(await rollback.page.locator('#pTableWidth').count(),0);
    assert.equal(await rollback.page.locator('#pTableDepth').count(),0);
    assert.equal(await rollback.page.locator('#pType').isDisabled(),true);
    const previous=structuredClone(head);
    await rollback.page.locator('[data-rot="15"]').click();
    await status(rollback.page,new RegExp('Brouillon enregistré.*v'+(previous.draft_version+1)));
    assert.deepEqual(head.draft.pos[key],{...previous.draft.pos[key],r:(previous.draft.pos[key].r+15)%360});
    assert.deepEqual(head.published,previous.published);
    console.log('PASS repli : édition des dimensions désactivée, rotation enregistrée sans perdre les dimensions.');
    console.log('PASS déplacement catalogue non doublonné et table toujours visible après changement externe.');

    head.draft={...head.draft,sections:[{id:'draft',name:'Brouillon',color:'#abcdef',tables:['t-'+table]}]};
    head.published={...head.published,sections:[{id:'published',name:'Publié',color:'#123abc',tables:['t-'+table]}]};
    const beforeRanks=structuredClone(head);
    const lunch={revision:1,sections:[{id:'midi',name:'Camille',color:'#123456',tables:[table]}]};
    serviceRanks.set('2032-11-08:lunch',lunch);
    async function ranksDevice() {
      const session=await device(browser,{width:1024,height:768});
      await session.page.clock.setFixedTime(new Date('2032-11-08T23:15:00Z'));
      await session.ctx.addInitScript(()=>{ window.RestoSharedHours={duration:90,shifts:{
        lunch:{enabled:true,start:'12:00',end:'15:00'},dinner:{enabled:true,start:'19:00',end:'01:00'}
      }}; });
      await session.page.goto(site);
      return session;
    }
    async function openRanks(page) {
      await page.locator('#meBtn').click();
      await page.getByRole('button',{name:'Rangs du service',exact:true}).click();
      await page.locator('#serviceRankDialog button[data-shift-rank=add]:enabled').waitFor();
    }
    const savedPublished=head.published;
    head.published={...savedPublished,sections:[]};
    const empty=await ranksDevice();
    await empty.page.locator('#plan [data-id="t-'+table+'"]').waitFor();
    await empty.page.locator('#meBtn').click();
    await empty.page.getByRole('button',{name:'Rangs du service',exact:true}).waitFor();
    assert.match(await empty.page.locator('#menu .hint').innerText(),/Ouvre « Rangs du service »/);
    await empty.ctx.close();
    head.published=savedPublished;
    const ra=await ranksDevice(), rb=await ranksDevice();
    await openRanks(ra.page);
    const dialog=ra.page.locator('#serviceRankDialog');
    assert.match(await dialog.innerText(),/Dîner · 2032-11-08/);
    await dialog.locator('#shiftRankName').fill('Sacha');
    await dialog.getByRole('button',{name:'Ajouter un rang'}).click();
    const select=dialog.locator('[data-service-rank-table="'+table+'"]');
    await select.selectOption({label:'Sacha'});
    await dialog.locator('#shiftRankTemplateName').fill('Dîner fictif');
    await dialog.getByRole('button',{name:'Enregistrer comme modèle'}).click();
    await dialog.getByRole('status').filter({hasText:'Modèle enregistré'}).waitFor();
    await dialog.getByRole('button',{name:'Enregistrer pour ce service'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(serviceRanks.get('2032-11-08:dinner').sections[0].tables,[table]);
    assert.deepEqual(serviceRanks.get('2032-11-08:lunch'),lunch);
    const originalRank=structuredClone(serviceRanks.get('2032-11-08:dinner').sections[0]);
    const originalTemplate=structuredClone(rankTemplates);
    await openRanks(ra.page);
    await dialog.getByRole('button',{name:'Renommer Sacha',exact:true}).click({timeout:3000});
    const newName=dialog.getByRole('textbox',{name:'Nouveau prénom'});
    await newName.fill('   ');
    await dialog.getByRole('button',{name:'Appliquer le prénom'}).click();
    assert.equal(await newName.inputValue(),'   ');
    await newName.fill('  Sasha  ');
    await newName.press('Enter');
    assert.equal(await select.locator('option:checked').innerText(),'Sasha');
    assert.deepEqual(serviceRanks.get('2032-11-08:dinner').sections,[originalRank]);
    await dialog.getByRole('button',{name:'Enregistrer pour ce service'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(serviceRanks.get('2032-11-08:dinner').sections,[{...originalRank,name:'Sasha'}]);
    assert.deepEqual(rankTemplates,originalTemplate);
    assert.deepEqual(serviceRanks.get('2032-11-08:lunch'),lunch);
    await rb.page.reload();
    await openRanks(rb.page);
    const second=rb.page.locator('#serviceRankDialog');
    assert.equal(await second.locator('[data-service-rank-table="'+table+'"] option:checked').innerText(),'Sasha');
    assert.equal(await second.locator('#shiftRankTemplate option').innerText(),'Dîner fictif');
    const secondTable=second.locator('[data-service-rank-table="'+table+'"]');
    await secondTable.selectOption({label:'Sans rang'});
    await second.getByRole('button',{name:'Utiliser le modèle'}).click();
    assert.equal(await secondTable.locator('option:checked').innerText(),'Sacha');
    await second.getByRole('button',{name:'Fermer'}).click();
    await rb.page.locator('#navEdit').click();
    await rb.page.waitForTimeout(950);
    assert.deepEqual(head,beforeRanks);
    assert.equal(serviceRanks.get('2032-11-08:dinner').revision,2);
    console.log('PASS renommage : identifiant, couleur, affectations et modèle source inchangés.');
    console.log('PASS rangs : dîner après minuit, deuxième session, midi et plan inchangés, modèle réutilisable.');
    console.log('PASS confirmation catalogue unique, éditeur conservé et placement uniquement dans le brouillon.');
    console.log('PASS éditeur réel, autosave, deux appareils, recharge, conflit, export/import, historique et publication explicite.');
  } finally {await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1});

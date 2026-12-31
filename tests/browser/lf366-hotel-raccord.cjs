'use strict';
// Raccord dans la vraie page Gestion : v3-connected.html et v3-connected-auth.js, raccordés par scripts/lf366-hotel-integration.cjs
// dans une copie jetable. Clavier, clair et sombre à 390, 834 et 1440 px. L'entrée Edge et PostgreSQL sont réels ; données fictives.
// Argument facultatif : garde | 390 | 834 | 1440, pour lancer les groupes en parallèle.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {execFileSync} = require('node:child_process');
const {hotelPostFixture,edgeUrl,managerOrigin,manager,receiver,venue,token,lit,root} = require('../postgres/lf366-hotel-post-support.cjs');
const {bench,launch,shot,layout,pass} = require('./fixtures/lf366-hotel-post-browser.cjs');
const {integrate} = require('../../scripts/lf366-hotel-integration.cjs');
const only = process.argv[2], axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const bridge = `
export async function requireStaff(){return {user:{id:window.testUser},profile:{role:window.testRole,active:true,display_name:'Compte fictif',restaurant_id:window.testVenue}}}
export async function loadSharedService(){return window.testSnapshot}
export async function subscribeSharedService(onSnapshot,onError,onConnection){onConnection(true);await onSnapshot(window.testSnapshot);return ()=>{};}
function query(table){const q={then:(yes,no)=>Promise.resolve({data:table==='restaurants'?{name:'Établissement fictif'}:[],error:null}).then(yes,no)};for(const name of ['select','eq','order','limit','range','in','is','single','maybeSingle','gte','lte'])q[name]=()=>q;return q;}
export const supabase={from:query,rpc:async()=>({data:null,error:{message:'RPC hors scénario'}}),auth:{getSession:async()=>({data:{session:{user:{id:window.testUser},access_token:window.testJwt}}}),
 getUser:async()=>({data:{user:{id:window.testUser}}}),signOut:async()=>({error:null})},removeChannel:async()=>{},channel:()=>({on(){return this},subscribe(){return this}})};`;

(async () => {
  const copy = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(),'lf366-raccord-'));
  const f = await hotelPostFixture(), {calls,errors} = bench, server = bench.handler = f.serve();
  let tools;
  try {
    await f.install();
    const list = execFileSync('git',['ls-files','-z','-co','--exclude-standard'],{cwd:root,encoding:'utf8'}).split('\0').filter(x=>/\.(?:html|m?js|css|svg|png|json|webmanifest)$/.test(x)&&!/^(?:tests|docs|node_modules)\b/.test(x));
    for (const file of list) { fs.mkdirSync(path.dirname(path.join(copy,file)),{recursive:true}); fs.copyFileSync(path.join(root,file),path.join(copy,file)); }
    // Arbre déjà raccordé (après intégration) : testé tel quel.
    if (!fs.readFileSync(path.join(root,'sw.js'),'utf8').includes('lf366resp1')) for (const [file,text] of integrate(root)) if (!file.startsWith('tests/')) fs.writeFileSync(path.join(copy,file),text);
    bench.files = copy; bench.pages.set(managerOrigin+'/supabase-service-bridge.js',bridge);
    const html = fs.readFileSync(path.join(copy,'v3-connected.html'),'utf8');
    const snapshot = {...await f.db.snapshot(39),restaurantId:venue,capabilities:{snapshot:1,reservation_edits:4,booking_recovery:1},serviceClosures:[],syncSequence:1};
    tools = await launch(); const {context} = tools;
    const page = async (c,{user = manager,role = 'fb_admin',flags = ['reception','post'],channel = 'dev'} = {}) => {
      bench.pages.set(managerOrigin+'/v3-connected.html',flags.reduce((x,flag)=>x.replace(`restomanager-hotel-${flag}" content="off"`,`restomanager-hotel-${flag}" content="on"`),html).replace('name="restomanager-channel" content="dev"',`name="restomanager-channel" content="${channel}"`));
      const p = await c.newPage(); p.loaded = []; p.on('request',r=>p.loaded.push(r.url()));
      await p.addInitScript(x=>Object.assign(window,x),{testUser:user,testRole:role,testVenue:venue,testJwt:token(user),testSnapshot:snapshot});
      await p.goto(managerOrigin+'/v3-connected.html'); if (role==='reception') await p.waitForLoadState('networkidle'); else await p.waitForFunction(()=>window.RestoSharedDataLoaded===true);
      return p;
    };
    const establishment = async p => { await p.evaluate(()=>{location.hash='#administration';}); const t = p.locator('#manageEstablishmentToggle'); await t.waitFor({state:'attached'});
      if (await t.isVisible() && await t.getAttribute('aria-expanded')!=='true') await t.click(); };
    if (!only || only==='garde') {
      const c = await context(1280,900);
      const quiet = async (label,options) => { const n = calls.length, p = await page(c,options); await establishment(p); await p.waitForLoadState('networkidle');
        assert.equal(await p.locator('#manageHotelReception').count(),0,label); assert.equal(calls.length,n,label+' : aucune requête Hôtel');
        assert.equal(p.loaded.some(u=>u.includes('hotel-reception-manager')),false,label+' : module non chargé'); await p.close(); };
      assert.equal((html.match(/restomanager-hotel-(?:reception|post)" content="off"/g)??[]).length,2,'drapeaux livrés éteints');
      await quiet('drapeaux éteints',{flags:[]}); await quiet('drapeau du poste seul',{flags:['post']});
      await quiet('Réceptionniste',{user:receiver,role:'reception'}); await quiet('canal MAIN',{channel:'main'});
      pass('aucun module ni requête : drapeaux éteints, Réceptionniste, canal MAIN');
      // Page trompée sur le rôle : le serveur refuse, rien ne s'affiche.
      const p = await page(c,{user:receiver,role:'fb_admin'}); await establishment(p); await p.waitForLoadState('networkidle');
      assert.deepEqual(calls.filter(x=>x.origin===managerOrigin).map(x=>x.operation),['list']); assert.equal(await p.locator('#manageHotelReception').count(),0); await p.close();
      pass('rôle falsifié dans la page : refusé par le serveur, aucun écran');
      const legacy = await page(c,{flags:['reception']}); await establishment(legacy); await legacy.locator('#manageHotelReception > summary').click(); await legacy.getByRole('button',{name:'Associer un poste'}).waitFor();
      bench.handler = f.serve({RM_HOTEL_RECEPTION_POST:'off'}); const strict = await page(c); await establishment(strict); await strict.locator('#manageHotelReception > summary').click();
      await strict.getByText('Choix du nom demandé, mais indisponible sur le serveur').waitFor(); assert.equal(await strict.getByRole('button',{name:'Associer un poste'}).isDisabled(),true); bench.handler = server;
      pass('second drapeau transmis à la gestion : serveur incomplet annoncé, association bloquée'); await c.close();
    }
    for (const [width,height] of [[390,844],[834,1112],[1440,900]].filter(([w])=>!only||+only===w)) for (const theme of ['light','dark']) {
      const c = await context(width,height,{colorScheme:theme}), p = await page(c), name = `Clavier ${width} ${theme}`;
      await p.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);
      await establishment(p); const group = p.locator('#manageEstablishmentPanel > #manageHotelReception'), panel = p.locator('dialog.hrm-panel');
      await group.waitFor(); assert.equal(await p.locator('#manageEmployees').count(),0); // Équipe et accès : hors de ce banc
      const focused = () => p.evaluate(()=>{const e=document.activeElement,s=getComputedStyle(e);return {text:(e.textContent||e.name||'').trim().slice(0,40),ring:s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>=2||s.boxShadow!=='none',inside:e===document.body||Boolean(e.closest('dialog.hrm-panel'))};});
      const tab = async (want,max = 14) => { for (let i=0;i<max;i++) { await p.keyboard.press('Tab'); const at = await focused(); if (at.text===want) { assert.ok(at.ring,'focus visible : '+want); return; } } assert.fail('inatteignable au clavier : '+want); };
      const check = async where => { await layout(p,`${where} ${width} ${theme}`,'#manageHotelReception'); await p.waitForTimeout(250); await p.evaluate(axe);
        assert.deepEqual(await p.evaluate(async()=>(await window.axe.run(document.querySelector('dialog[open]')??document.querySelector('#manageHotelReception'),{resultTypes:['violations']})).violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>v.id+' '+v.nodes.map(n=>n.target.join(' ')).join('|'))),[],where+' '+width+' '+theme); };
      await group.locator(':scope > summary').focus(); await p.keyboard.press('Enter'); await tab('Ajouter un salarié'); await p.keyboard.press('Enter');
      await panel.waitFor(); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.press('Space');
      for (let i=0;i<3;i++) await p.keyboard.press('Tab'); await p.keyboard.type('1357'); await p.keyboard.press('Tab'); await p.keyboard.type('1357');
      assert.equal(await panel.getByLabel('Créer',{exact:true}).isChecked(),true); await check('création'); await shot(p,`raccord-ajout-${width}-${theme}`);
      await p.keyboard.press('Enter'); await p.getByText(name+' est ajouté.').waitFor(); assert.equal(await panel.locator('*').count(),0);
      assert.equal((await focused()).text,'Ajouter un salarié','focus rendu');
      await tab('Associer un poste',20); await p.keyboard.press('Enter'); await panel.waitFor(); await p.keyboard.type('Poste '+name); await p.keyboard.press('Enter');
      await panel.getByLabel('Lien du poste').waitFor(); await panel.locator('.hrm-qr svg').waitFor(); await check('code');
      for (let i=0;i<6;i++) { await p.keyboard.press('Tab'); const at = await focused(); assert.ok(at.inside, // body : passage natif par la barre du navigateur
        'focus gardé dans le panneau : '+at.text); }
      await p.keyboard.press('Escape'); await panel.waitFor({state:'hidden'}); await p.waitForFunction(()=>!document.querySelector('dialog.hrm-panel').childElementCount); assert.equal((await p.content()).includes('#pair='),false,'code retiré de la page');
      await p.locator('.hrm-row').filter({hasText:'Poste '+name}).getByRole('button').press('Enter'); await panel.getByLabel(name,{exact:true}).focus(); await p.keyboard.press('Space');
      await tab('Enregistrer',20); await check('noms'); await p.keyboard.press('Enter'); await p.getByText('Noms autorisés enregistrés.').waitFor(); await check('liste'); await shot(p,`raccord-liste-${width}-${theme}`);
      assert.equal(await f.ok(`select count(*) from hotel_reception_roster_private.post_profiles g join hotel_reception_private.profiles p on p.id=g.employee_id where p.label=${lit(name)}`),'1');
      await c.close(); pass(`vraie page Gestion ${width} px ${theme==='dark'?'sombre':'clair'} : salarié, poste et noms autorisés au clavier, contrastes et cibles`);
    }
    assert.deepEqual(errors,[]);
  } catch (error) { await tools?.failed(); throw error; }
  finally { await tools?.browser.close(); await f.db.stop(); fs.rmSync(copy,{recursive:true,force:true}); }
})().catch(error => { console.error(error); process.exitCode = 1; });

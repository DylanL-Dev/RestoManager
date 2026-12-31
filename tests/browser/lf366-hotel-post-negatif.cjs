'use strict';
// Refus et cas limites du poste Réception : fermeture sans repli, homonymes, écriture partielle, verrouillage, issue incertaine.
// Argument facultatif : ferme | gestion | poste | affichage, pour lancer les quatre groupes en parallèle.
const assert = require('node:assert/strict');
const {hotelPostFixture,edgeUrl,managerOrigin,stationOrigin,manager,venue,token,lit} = require('../postgres/lf366-hotel-post-support.cjs');
const {bench,launch,layout,shot,pass,day} = require('./fixtures/lf366-hotel-post-browser.cjs');
const axe = require('node:fs').readFileSync(require.resolve('axe-core/axe.min.js'),'utf8');
const page$ = stationOrigin+'/reception-hotel-dev.html', wants = name => !process.argv[2] || process.argv[2]===name;

(async () => {
  const f = await hotelPostFixture(), {calls,errors} = bench, server = bench.handler = f.serve();
  await f.install();
  const {browser,context,openGestion,failed} = await launch();
  const submit = async (input,fn = server) => (await fn(new Request(edgeUrl,{method:'POST',headers:{Origin:managerOrigin,'Content-Type':'application/json',Authorization:'Bearer '+token(manager)},body:JSON.stringify(input)}))).json();
  const good = async input => { const r = await submit(input); assert.equal(r.ok,true,JSON.stringify(r)); return r; };
  const count = operation => calls.filter(c=>c.operation===operation).length;
  const counted = (operation,action) => calls.filter(c=>c.operation===operation&&JSON.parse(c.body).action===action).length;
  const card = (post,name) => post.locator('.rmrd-people button').filter({hasText:name});
  const digits = async (post,value) => { for (const d of value) await post.locator(`.rmemp-keys [data-digit="${d}"]`).click(); };
  const openAs = async (post,name,pin) => { await card(post,name).click(); await digits(post,pin); await post.getByText(name+'. Vos réservations').waitFor(); };
  const associate = async (post,code) => { await post.goto(page$+'#pair='+code); await post.getByRole('button',{name:'Associer le poste'}).click(); };
  const newPost = async (label,ids) => { const {pairCode} = await good({operation:'issue-post',label}), {posts} = await good({operation:'list'}), id = posts.find(p=>p.label===label).id;
    await good({operation:'post-profiles',id,profiles:ids.join(',')||'none'}); return {id,code:pairCode}; };
  const person = async (label,pin,rights) => { const {id} = await good({operation:'create-profile',label,pin}); if (rights) await good({operation:'booking-rights',id,rights}); return id; };
  try {
    if (wants('ferme')) {
      const alice = await person('Alice ferme','1357','create'), {code} = await newPost('Comptoir ferme',[alice]);
      const before455 = f.base.hotelReceptionHandler(f.config), postOff = f.serve({RM_HOTEL_RECEPTION_POST:'off',RM_HOTEL_RECEPTION_STATION_PAGE:''});
      const lobby = await context(1280,900), post = await lobby.newPage();
      for (const [name,handler] of [['Edge de #455 : 400',before455],['interrupteur éteint : 404',postOff]]) {
        bench.handler = handler; await associate(post,code);
        await post.getByText('Association impossible : le serveur ne propose pas ce type de poste. Le code n’a pas été utilisé.').waitFor();
        assert.equal(count('pair'),0,name+' : jamais d’ancienne association');
        assert.equal(await post.getByLabel('Référence fournie par le responsable').count(),0,name);
        assert.equal(await f.ok(`select credential_hash is null from hotel_reception_private.posts where label='Comptoir ferme'`),'t',name);
      }
      const direct = await server(new Request(edgeUrl,{method:'POST',headers:{Origin:stationOrigin,'Content-Type':'application/json'},body:JSON.stringify({operation:'pair',code})}));
      assert.equal(direct.status,403,'ancienne association refusée par le serveur aussi');
      const closed = await lobby.newPage(); await closed.addInitScript(()=>{ IDBFactory.prototype.open = () => { throw new DOMException('x','SecurityError'); }; });
      bench.handler = server; await closed.goto(page$+'#pair='+code); await closed.getByText('Ce navigateur bloque son stockage').waitFor();
      await closed.getByRole('button',{name:'Saisir un nouveau code'}).click(); await closed.getByRole('button',{name:'Associer le poste'}).click();
      await closed.getByText('Ce navigateur ne peut pas garder l’association. Le code n’a pas été utilisé.').waitFor();
      assert.equal(count('pair-device'),2); await closed.close(); // les deux essais précédents seulement
      await associate(post,code); await card(post,'Alice ferme').waitFor(); // même code, toujours valable
      await post.getByText('Si les données de ce navigateur sont effacées, il faudra un nouveau code.').waitFor();
      pass('association : serveur ou navigateur sans clé d’appareil = refus nommé, code intact, jamais d’ancienne association');

      bench.handler = postOff; await post.reload(); await post.getByText('Poste fermé : le serveur ne propose plus la reprise').waitFor();
      bench.handler = f.wrapped.hotelReceptionPostHandler({...f.config,rosterEnabled:false}); await post.getByRole('button',{name:'Réessayer'}).click();
      await post.getByText('Poste fermé : le serveur ne propose pas le choix du nom.').waitFor();
      assert.equal(await post.getByLabel('Référence fournie par le responsable').count(),0); assert.equal(count('pair'),0);
      bench.handler = server; await post.getByRole('button',{name:'Réessayer'}).click(); await card(post,'Alice ferme').waitFor();
      pass('poste associé, serveur dégradé : fermé avec alerte, puis repris sans nouveau code');

      const resumed = calls.filter(c=>c.operation==='resume').at(-1).body;
      for (const extra of [{},{Origin:'https://livefloor-employee-dev.onrender.com'}]) assert.notEqual((await server(new Request(edgeUrl,{method:'POST',headers:{Origin:stationOrigin,'Content-Type':'application/json',...extra},body:resumed}))).status,200,'rejeu');
      await good({operation:'revoke-post',id:(await good({operation:'list'})).posts.find(p=>p.label==='Comptoir ferme').id});
      await post.reload(); await post.getByText('Ce poste n’est plus associé.').waitFor();
      pass('reprise capturée puis rejouée refusée ; poste révoqué fermé au rechargement');

      const {code:old} = await newPost('Comptoir éteint',[]); bench.flags = ['reception']; bench.handler = before455;
      await post.goto('about:blank'); await post.goto(page$);
      await post.getByLabel('Code d’association').fill(old); await post.getByRole('button',{name:'Associer le poste'}).click(); await post.getByLabel('Référence fournie par le responsable').waitFor(); assert.equal(count('pair'),1);
      const office = await context(1280,900), legacy = await openGestion(office,manager,'&listed=non'); await legacy.locator('#manageHotelReception > summary').click();
      assert.equal(await legacy.getByRole('button',{name:'Associer un poste'}).isEnabled(),true);
      const strict = await openGestion(office); await strict.locator('#manageHotelReception > summary').click();
      await strict.getByText('Choix du nom demandé, mais indisponible sur le serveur').waitFor();
      assert.equal(await strict.getByRole('button',{name:'Associer un poste'}).isDisabled(),true);
      await strict.locator('.hrm-row').filter({hasText:'Alice ferme'}).getByRole('button').click(); assert.equal(await strict.getByLabel('Référence à saisir sur le poste').count(),0);
      pass('ancien parcours : seulement drapeau éteint ; allumé, la gestion alerte et bloque l’association');
      bench.flags = []; const calm = calls.length; await post.goto('about:blank'); await post.goto(page$); await post.getByText('Ce poste est désarmé.').waitFor(); assert.equal(calls.length,calm);
      pass('deux drapeaux éteints : aucune requête du poste'); bench.flags = ['reception','post']; bench.handler = server;
      await lobby.close(); await office.close();
    }
    if (wants('gestion')) {
      const office = await context(1280,900), page = await openGestion(office), panel = page.locator('dialog.hrm-panel'), row = name => page.locator('.hrm-row').filter({hasText:name});
      await page.locator('#manageHotelReception > summary').click();
      const fill = async (name,pin,rights) => { await page.getByRole('button',{name:'Ajouter un salarié'}).click(); await panel.getByLabel('Prénom et nom').fill(name);
        for (const r of rights) await panel.getByLabel(r,{exact:true}).check(); for (const l of ['Code PIN à 4 chiffres','Répéter le PIN']) await panel.getByLabel(l).fill(pin); await panel.getByRole('button',{name:'Créer le profil'}).click(); };
      const profiles = label => f.ok(`select count(*) from hotel_reception_private.profiles where label=${lit(label)} and revoked_at is null`);
      // Seconde écriture en échec : un seul profil, droits demandés gardés à l'écran.
      bench.handler = async r => { const x = await r.clone().json().catch(()=>({})); return x.operation==='booking-rights'&&x.rights!=='read' ? Response.json({ok:false},{status:503,headers:{'Access-Control-Allow-Origin':managerOrigin}}) : server(r); };
      await fill('Dora partielle','1357',['Créer','Annuler']); await panel.getByText('Enregistrez-les ici, sans recréer le profil.').waitFor();
      assert.deepEqual(await panel.locator('input[name=right]').evaluateAll(n=>n.map(i=>i.checked)),[true,false,true]);
      await panel.getByRole('button',{name:'Enregistrer les droits'}).click(); await panel.getByText('Pas de réponse du service.').waitFor();
      bench.handler = server; assert.equal(await profiles('Dora partielle'),'1');
      for (const [r,on] of [['Créer',true],['Modifier',false],['Annuler',true]]) await panel.getByLabel(r,{exact:true}).setChecked(on);
      await panel.getByRole('button',{name:'Enregistrer les droits'}).click(); await row('Dora partielle').getByText('Créer, Annuler').waitFor();
      assert.equal(await profiles('Dora partielle'),'1');
      bench.cut = 'booking-rights'; await fill('Eva perdue','1357',[]); await page.getByText('Eva perdue est ajouté.').waitFor(); bench.cut = null;
      pass('seconde écriture en échec : un seul profil, droits demandés conservés puis enregistrés');
      // Profil créé ailleurs, puis liste non relue : aucune création.
      await person('Fanny Ailleurs','8642'); await fill('  fanny-AILLEURS ','1357',[]); await panel.getByText('Ce nom existe déjà.').waitFor(); await page.keyboard.press('Escape');
      const made = count('create-profile'); bench.cut = 'list'; await fill('Gaby sans liste','1357',[]); await panel.getByText('aucun profil n’a été créé').waitFor();
      assert.equal(count('create-profile'),made); assert.equal(await profiles('Gaby sans liste'),'0'); await page.keyboard.press('Escape');
      pass('création : liste relue avant l’envoi, aucun doublon entre deux gestions');
      // Homonymes créés hors de cet écran.
      const one = await person('Hélène Martin','1111','create'), two = await person('Helene  MARTIN','2222','create'), hidden = await person('Igor Interdit','3333','create');
      const {code} = await newPost('Comptoir homonymes',[one,two]), mark = id => `(repère ${id.slice(-4).toUpperCase()})`;
      await page.reload(); await page.locator('body[data-ready]').waitFor(); await page.locator('#manageHotelReception > summary').click();
      for (const id of [one,two]) assert.equal(await row(mark(id)).count(),1);
      const lobby = await context(1280,900), post = await lobby.newPage(); await associate(post,code); await card(post,mark(one)).waitFor();
      assert.equal(await post.locator('.rmrd-people button').count(),2,'noms autorisés seulement'); assert.equal(await card(post,'Igor').count(),0); assert.doesNotMatch(await post.content(),new RegExp(hidden));
      await card(post,mark(one)).click(); await digits(post,'2222'); await post.getByText('Code incorrect. Réessayez.').waitFor(); await digits(post,'1111');
      await post.getByText(mark(one)+'. Vos réservations').waitFor(); await layout(post,'homonymes');
      pass('homonymes : même repère chez le Responsable et sur le poste, PIN de l’autre refusé');
      await office.close(); await lobby.close();
    }
    if (wants('poste')) {
      const a = await person('Alice poste','1357','create,edit,cancel'), b = await person('Bruno poste','2468','create'), {id:postId,code} = await newPost('Comptoir poste',[a,b]);
      const lobby = await context(1280,900), post = await lobby.newPage(); await post.clock.install(); await associate(post,code); await openAs(post,'Alice poste','1357');
      const start = async (room,name) => { await post.locator('nav [data-v="book"]').click(); await post.locator('[data-pane="book"] [name="room"]').fill(room); await post.locator('[data-pane="book"] [name="name"]').fill(name); };
      // Témoin indépendant : une session d'un autre poste doit rester intacte.
      // Un contexte fermé dans le groupe gestion peut laisser une session jusqu'à expiration.
      const {id:peerId,code:peerCode} = await newPost('Comptoir voisin témoin',[b]);
      const peerLobby = await context(1280,900), peer = await peerLobby.newPage(); await peer.clock.install();
      await associate(peer,peerCode); await openAs(peer,'Bruno poste','2468');
      await peer.clock.pauseAt(new Date(await peer.evaluate(()=>Date.now())+1000));
      assert.notEqual(peerId,postId);
      const scope = id => `restaurant_id=${lit(venue)} and post_id=${lit(id)}`;
      const sessions = id => f.ok(`select count(*) from hotel_reception_private.sessions where ${scope(id)}`);
      const active = (id,person) => f.ok(`select count(*) from hotel_reception_private.sessions where ${scope(id)} and employee_id=${lit(person)} and expires_at>statement_timestamp()`);
      const peerState = () => f.ok(`select employee_id::text||'|'||expires_at::text from hotel_reception_private.sessions where ${scope(peerId)}`);
      assert.equal(await sessions(postId),'1'); assert.equal(await active(postId,a),'1');
      assert.equal(await sessions(peerId),'1'); assert.equal(await active(peerId,b),'1'); const unchangedPeer = await peerState();
      const held = async (act,notice) => { // écran vidé avant la réponse, choix du nom seulement après
        const proof = JSON.parse(calls.filter(c=>c.operation==='open'&&JSON.parse(c.body).employee===a).at(-1).body).post;
        assert.equal(typeof proof,'string');
        const ownCloses = () => calls.filter(c=>c.operation==='close'&&JSON.parse(c.body).post===proof).length;
        let release; bench.hold = ['close',new Promise(done=>{release = done;})]; const closes = ownCloses();
        try {
          await act(); await post.getByText('Verrouillage…').waitFor(); while (ownCloses()===closes) await new Promise(r=>setTimeout(r,20));
          const body = await post.locator('body').innerHTML(); assert.doesNotMatch(body,/Client secret|Alice poste|data-hotel-post|<input/); assert.equal(await sessions(postId),'1');
          assert.equal(await active(postId,a),'1'); assert.equal(await sessions(peerId),'1'); assert.equal(await active(peerId,b),'1'); assert.equal(await peerState(),unchangedPeer);
          assert.equal(await post.locator('.rmrd-people button').count(),0,'aucun nom avant la fermeture');
        } finally { bench.hold = null; release(); }
        await card(post,'Bruno poste').waitFor(); assert.equal(await sessions(postId),'0'); assert.equal(ownCloses(),closes+1);
        assert.equal(await sessions(peerId),'1'); assert.equal(await active(peerId,b),'1'); assert.equal(await peerState(),unchangedPeer);
        if (notice) await post.getByText(notice).waitFor();
      };
      await start('71','Client secret'); await post.getByRole('button',{name:'Changer de profil'}).click(); await post.getByText('La saisie en cours n’est pas enregistrée.').waitFor();
      await held(()=>post.getByRole('button',{name:'Changer sans enregistrer'}).click());
      await openAs(post,'Alice poste','1357'); await start('72','Client secret');
      await held(()=>post.clock.fastForward(121000),'Poste verrouillé après inactivité. La saisie non enregistrée a été effacée.');
      await peer.clock.resume(); await peer.getByRole('button',{name:'Changer de profil'}).click(); await card(peer,'Bruno poste').waitFor(); assert.equal(await sessions(peerId),'0'); await peerLobby.close();
      pass('changement et verrouillage : écran vidé, puis fermeture attendue, puis noms ; brouillon annoncé ; session du poste voisin intacte');
      await openAs(post,'Alice poste','1357'); bench.handler = async r => { const x = await r.clone().json().catch(()=>({})); return x.operation==='close' ? Response.json({ok:false},{status:503,headers:{'Access-Control-Allow-Origin':stationOrigin}}) : server(r); };
      await post.getByRole('button',{name:'Changer de profil'}).click(); await post.getByText('Session masquée. Confirmez la fermeture du poste.').waitFor(); assert.equal(await post.locator('.rmrd-people button').count(),0);
      bench.handler = server; await post.getByRole('button',{name:'Confirmer la fermeture'}).click(); await card(post,'Bruno poste').waitFor();
      pass('fermeture non confirmée : écran masqué, aucun nom proposé');

      // Enregistrée côté serveur, réponse et vérification perdues.
      await openAs(post,'Alice poste','1357'); await start('73','Client incertain');
      await post.locator(`[data-act="day"][data-v="${day}"]`).click(); await post.locator('[data-act="service"][data-v="lunch"]').click(); await post.locator('[data-act="time"]:enabled').first().click();
      bench.handler = async r => { const x = await r.clone().json().catch(()=>({})); const reply = x.operation==='booking'&&x.action==='settle' ? null : await server(r);
        return x.operation==='booking'&&['create','settle'].includes(x.action) ? Response.json({ok:false},{status:503,headers:{'Access-Control-Allow-Origin':stationOrigin}}) : reply; };
      await post.getByRole('button',{name:'Confirmer la réservation'}).click();
      await post.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith('lf366-hotel-pending-v1:')));
      const stored = () => f.ok(`select count(*) from public.reservations where restaurant_id=${lit(venue)} and guest_name='Client incertain'`);
      while (await stored()!=='1') await new Promise(r=>setTimeout(r,50));
      while (counted('booking','settle')===0) await new Promise(r=>setTimeout(r,50));
      await post.getByRole('button',{name:'Changer de profil'}).click(); await post.getByText('seul son auteur pourra la vérifier').first().waitFor(); await post.getByRole('button',{name:'Changer sans enregistrer'}).click();
      await card(post,'Bruno poste').waitFor(); bench.handler = server; await post.reload(); // nouvelle preuve de poste, même journal
      const settled = counted('booking','settle'); await openAs(post,'Bruno poste','2468'); await post.getByText('seul ce profil peut la vérifier').waitFor();
      assert.equal(counted('booking','settle'),settled,'aucune vérification par un autre'); assert.equal(await post.evaluate(()=>Object.keys(localStorage).length),1);
      await post.getByRole('button',{name:'Changer de profil'}).click(); await card(post,'Alice poste').waitFor(); await openAs(post,'Alice poste','1357');
      await post.getByText(/Vérifié : la réservation envoyée avant la coupure est bien enregistrée/).waitFor(); assert.equal(await stored(),'1');
      assert.equal(await f.ok(`select string_agg(distinct p.label,',') from hotel_reception_private.booking_operations o join hotel_reception_private.profiles p on p.id=o.employee_id join public.reservations r on r.id=o.reservation_id where r.guest_name='Client incertain'`),'Alice poste');
      pass('issue incertaine : seul l’auteur la vérifie, même après rechargement ; une seule réservation');
      await lobby.close();
    }
    if (wants('affichage')) {
      const a = await person('Alice clavier','1357','create,edit,cancel'), b = await person('Bruno clavier','2468');
      for (const [width,height] of [[390,844],[834,1112],[1440,900]]) for (const colorScheme of ['light','dark']) {
        const {code} = await newPost(`Comptoir ${width} ${colorScheme}`,[a,b]), c = await context(width,height,{colorScheme}), post = await c.newPage(), where = `${width} ${colorScheme}`;
        const check = async step => { await layout(post,step+' '+where); await post.waitForTimeout(250); await post.evaluate(axe);
          assert.deepEqual(await post.evaluate(async()=>(await window.axe.run(document,{resultTypes:['violations']})).violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>v.id+' '+v.nodes.map(n=>n.target.join(' ')+' '+(n.any[0]?.message??'')).join('|'))),[],step+' '+where); };
        const tab = async want => { for (let i=0;i<16;i++) { await post.keyboard.press('Tab'); if (await post.evaluate(t=>document.activeElement?.textContent.includes(t)&&document.activeElement.matches('button'),want)) return; } assert.fail('inatteignable au clavier : '+want+' '+where); };
        await post.goto(page$+'#pair='+code); await check('association'); await tab('Associer le poste'); await post.keyboard.press('Enter');
        await card(post,'Alice clavier').waitFor(); await check('noms'); await tab('Alice clavier'); await post.keyboard.press('Enter');
        await post.locator('.rmemp-keys').waitFor(); await check('PIN'); await post.keyboard.type('1357'); await post.getByText('Alice clavier. Vos réservations').waitFor();
        await check('suivi'); await shot(post,`poste-suivi-${width}-${colorScheme}`); await post.locator('nav [data-v="book"]').press('Enter'); await post.locator('[data-pane="book"] [name="room"]').fill('7');
        await post.getByRole('button',{name:'Changer de profil'}).press('Enter'); await post.getByText('La saisie en cours n’est pas enregistrée.').waitFor();
        assert.equal(await post.evaluate(()=>document.activeElement.textContent),'Continuer la saisie'); await check('alerte'); await tab('Changer sans enregistrer'); await post.keyboard.press('Enter'); await card(post,'Bruno clavier').waitFor();
        await c.close(); pass(`poste ${where} : association, nom, PIN et changement au clavier, contrastes et cibles`);
      }
    }
    assert.deepEqual(errors,[]);
  } catch (error) { await failed(); throw error; }
  finally { await browser.close(); await f.db.stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

'use strict';
// Parcours réel : le Responsable crée les profils et le poste, l'appareil s'associe une fois, chaque salarié choisit
// son nom et son PIN. Chromium, vrais modules, vrai code Edge et vrai PostgreSQL jetable. GoTrue seul est simulé.
// Largeur facultative en argument (390, 834 ou 1440) pour lancer les trois en parallèle.
const assert = require('node:assert/strict');
const {hotelPostFixture,stationOrigin,receiver,venue,lit} = require('../postgres/lf366-hotel-post-support.cjs');
const {bench,launch,shot,layout,pass,day} = require('./fixtures/lf366-hotel-post-browser.cjs');

(async () => {
  const f = await hotelPostFixture(), {calls,errors} = bench; bench.handler = f.serve(); // entrée Edge complète
  await f.install();
  const {browser,context,openGestion,failed} = await launch();
  try {
    /* ---------- Un compte Réception ne voit pas l'écran Responsable ---------- */
    const denied = await context(1280,900), hidden = await openGestion(denied,receiver);
    assert.equal(await hidden.locator('#manageHotelReception').count(),0); await denied.close();
    pass('compte non Responsable : aucun écran de gestion');

    for (const [width,height,label] of [[390,844,'téléphone'],[834,1112,'tablette'],[1440,900,'ordinateur']].filter(([w])=>!process.argv[2]||+process.argv[2]===w)) {
      const dark = width===834 ? {colorScheme:'dark'} : {};
      const office = await context(width,height,dark), page = await openGestion(office);
      const A = 'Alice '+label, B = 'Bruno '+label, desk = 'Comptoir '+label;
      const panel = page.locator('dialog.hrm-panel'), row = name => page.locator('.hrm-row').filter({hasText:name});
      await page.locator('#manageHotelReception > summary').click();
      const create = async (name,pin,rights) => {
        await page.getByRole('button',{name:'Ajouter un salarié'}).click();
        await panel.getByLabel('Prénom et nom').fill(name);
        for (const right of rights) await panel.getByLabel(right,{exact:true}).check();
        await panel.getByLabel('Code PIN à 4 chiffres').fill(pin);
        await panel.getByLabel('Répéter le PIN').fill('0000');
        await panel.getByRole('button',{name:'Créer le profil'}).click();
        await panel.getByText('Les deux PIN sont différents.').waitFor();
        assert.equal(await panel.getByLabel('Code PIN à 4 chiffres').inputValue(),'');
        await panel.getByLabel('Code PIN à 4 chiffres').fill(pin); await panel.getByLabel('Répéter le PIN').fill(pin);
        await layout(page,'création '+width); await shot(page,`gestion-ajout-${width}`);
        await panel.getByRole('button',{name:'Créer le profil'}).click();
        await page.getByText(name+' est ajouté.').waitFor();
        assert.equal(await panel.locator('*').count(),0,'PIN retiré de la page');
      };
      await create(A,'1357',['Créer','Modifier','Annuler']); await create(B,'2468',['Créer']);
      await row(A).getByText('Créer, Modifier, Annuler').waitFor(); await row(B).getByText('Créer',{exact:true}).waitFor();

      await page.getByRole('button',{name:'Associer un poste'}).click();
      await panel.getByLabel('Nom du poste').fill(desk);
      await panel.getByRole('button',{name:'Obtenir le code'}).click();
      const link = await panel.getByLabel('Lien du poste').inputValue();
      assert.match(link,new RegExp('^'+stationOrigin+'/reception-hotel-dev\\.html#pair=[a-f0-9]{64}$'));
      await panel.locator('.hrm-qr svg').waitFor(); await panel.getByText(/Valable encore (9|10) min/).waitFor();
      await layout(page,'code '+width); await shot(page,`gestion-code-${width}`);
      await panel.getByRole('button',{name:'Fermer'}).click();
      assert.doesNotMatch(await page.content(),/#pair=/);
      const allow = async names => {
        await row(desk).getByRole('button').click();
        for (const name of [A,B]) await panel.getByLabel(name,{exact:true}).setChecked(names.includes(name));
        await layout(page,'noms autorisés '+width); await shot(page,`gestion-noms-${width}`);
        await panel.getByRole('button',{name:'Enregistrer',exact:true}).click();
        await page.getByText('Noms autorisés enregistrés.').waitFor();
      };
      await allow([A]);
      await page.waitForFunction(name=>document.activeElement?.textContent.includes(name),desk); // focus rendu à la ligne

      /* ---------- Poste ---------- */
      const lobby = await context(width,height,dark), post = await lobby.newPage();
      await post.goto(link);
      assert.equal(new URL(post.url()).hash,'','code effacé de l’adresse');
      await post.getByRole('button',{name:'Associer le poste'}).click();
      const card = name => post.locator('.rmrd-people button').filter({hasText:name});
      await card(A).waitFor(); assert.equal(await card(B).count(),0,'nom non autorisé absent');
      await allow([A,B]);
      const paired = calls.filter(c=>c.operation==='pair-device').length;
      await post.reload(); await card(B).waitFor(); await card(A).waitFor();
      assert.equal(calls.filter(c=>c.operation==='pair-device').length,paired,'aucune nouvelle association');
      assert.equal(await post.getByLabel('Code d’association').count(),0);
      assert.equal(await post.getByRole('button',{name:'Changer de profil'}).isVisible(),false);
      await layout(post,'choix du nom '+width); await shot(post,`poste-noms-${width}`);
      const saved = await post.evaluate(async () => {
        const db = await new Promise(d=>{const r=indexedDB.open('livefloor-hotel-post');r.onsuccess=()=>d(r.result);});
        const v = await new Promise(d=>{const r=db.transaction('post').objectStore('post').get('current');r.onsuccess=()=>d(r.result);}); db.close();
        return {keys:Object.keys(v).sort(),extractable:v.privateKey.extractable,exported:await crypto.subtle.exportKey('pkcs8',v.privateKey).then(()=>true,()=>false),local:localStorage.length,session:sessionStorage.length};
      });
      assert.deepEqual(saved,{keys:['id','privateKey'],extractable:false,exported:false,local:0,session:0});

      const pin = async (name,value) => { await card(name).click(); for (const d of value) await post.locator(`.rmemp-keys [data-digit="${d}"]`).click(); };
      await pin(A,'9999'); await post.getByText('Code incorrect. Réessayez.').waitFor(); await shot(post,`poste-pin-${width}`);
      for (const d of '1357') await post.locator(`.rmemp-keys [data-digit="${d}"]`).click();
      await post.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
      const reserve = async (roomNumber,name) => {
        await post.locator('nav [data-v="book"]').click();
        await post.locator('[data-pane="book"] [name="room"]').fill(roomNumber); await post.locator('[data-pane="book"] [name="name"]').fill(name);
        await post.locator(`[data-act="day"][data-v="${day}"]`).click(); await post.locator('[data-act="service"][data-v="lunch"]').click();
        await post.locator('[data-act="time"]:enabled').first().click();
        await post.getByRole('button',{name:'Confirmer la réservation'}).click();
        await post.getByRole('heading',{name:'Réservation confirmée'}).waitFor();
      };
      await post.getByText(A+'. Vos réservations').waitFor(); // nom visible, même sur téléphone
      await reserve('1'+width,'Client de '+A); await shot(post,`poste-confirme-${width}`);
      // Saisie commencée : jamais perdue sans un second geste.
      await post.getByRole('button',{name:'Voir dans le suivi'}).click();
      await post.locator('nav [data-v="book"]').click(); await post.locator('[data-pane="book"] [name="room"]').fill('77');
      await post.getByRole('button',{name:'Changer de profil'}).click();
      await post.getByText('La saisie en cours n’est pas enregistrée.').waitFor();
      await post.getByRole('button',{name:'Continuer la saisie'}).click();
      assert.equal(await post.locator('[data-pane="book"] [name="room"]').inputValue(),'77');
      await post.getByRole('button',{name:'Changer de profil'}).click(); await post.getByRole('button',{name:'Changer sans enregistrer'}).click();
      await pin(B,'2468'); await post.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
      assert.equal(await post.locator('[data-act="edit"]:visible,[data-act="cancel"]:visible').count(),0);
      await reserve('2'+width,'Client de '+B);
      const authors = await f.db.json(`select jsonb_object_agg(r.guest_name,p.label) from hotel_reception_private.booking_operations o
        join public.reservations r on r.id=o.reservation_id join hotel_reception_private.profiles p on p.id=o.employee_id
        where r.restaurant_id=${lit(venue)} and r.hotel_room in ('1${width}','2${width}')`);
      assert.deepEqual(authors,{['Client de '+A]:A,['Client de '+B]:B});

      if (width===1440) {
        // Second onglet : un seul écran actif, reprise volontaire de l'autre.
        const twin = await lobby.newPage(); await twin.goto(stationOrigin+'/reception-hotel-dev.html');
        await twin.locator('.rmrd-people button').first().waitFor();
        await post.getByRole('button',{name:'Changer de profil'}).click();
        await post.getByText('Ce poste a été repris dans un autre onglet').waitFor();
        await post.getByRole('button',{name:'Reprendre ce poste ici'}).click(); await card(A).waitFor(); await twin.close();
        // Panne au démarrage : l'association est conservée.
        bench.cut = 'avant'; await post.reload(); await post.getByText('Service indisponible. L’association de ce poste est conservée.').waitFor();
        bench.cut = null; await post.getByRole('button',{name:'Réessayer'}).click(); await card(A).waitFor();
        // Inactivité.
        await post.clock.install(); await post.reload(); await card(A).waitFor(); await pin(A,'1357');
        await post.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
        await post.clock.fastForward(121000); await post.getByText('Poste verrouillé après inactivité.').waitFor(); await card(A).waitFor();
        assert.equal(await post.getByText('Client de '+A).count(),0);
        assert.equal(await f.ok(`select count(*) from hotel_reception_private.sessions s join hotel_reception_private.posts p on p.id=s.post_id where p.label=${lit(desk)}`),'0');
        pass('second onglet, panne au démarrage et verrouillage après inactivité');
        // Réponse perdue côté Responsable : annoncée, liste relue, aucun doublon.
        await page.getByRole('button',{name:'Ajouter un salarié'}).click();
        await panel.getByLabel('Prénom et nom').fill('Chloé réseau'); for (const l of ['Code PIN à 4 chiffres','Répéter le PIN']) await panel.getByLabel(l).fill('8642');
        bench.cut = 'create-profile'; await panel.getByRole('button',{name:'Créer le profil'}).click();
        await panel.getByText('Profil créé, mais la réponse s’est perdue.').waitFor(); await row('Chloé réseau').waitFor({state:'attached'});
        await page.keyboard.press('Escape'); assert.equal(await row('Chloé réseau').count(),1);
        pass('réponse perdue à la création : profil retrouvé, pas de doublon');
      }
      /* ---------- Effets du Responsable sur le poste ---------- */
      await row(B).getByRole('button').click(); await panel.getByLabel('Créer',{exact:true}).uncheck();
      await panel.getByRole('button',{name:'Enregistrer les droits'}).click(); await row(B).getByText('Consultation seule').waitFor();
      await row(A).getByRole('button').click();
      await panel.getByLabel('Code PIN à 4 chiffres').fill('4321'); await panel.getByLabel('Répéter le PIN').fill('4321');
      await panel.getByRole('button',{name:'Changer le PIN'}).click(); await page.getByText('PIN changé.').waitFor();
      await post.reload(); await pin(A,'1357'); await post.getByText('Code incorrect. Réessayez.').waitFor();
      for (const d of '4321') await post.locator(`.rmemp-keys [data-digit="${d}"]`).click();
      await post.getByText('Vos réservations sont enregistrées à votre nom.').waitFor();
      await row(A).getByRole('button').click(); await panel.getByRole('button',{name:'Retirer ce profil'}).click();
      await panel.getByText('Ses réservations sont conservées.').waitFor(); await panel.getByRole('button',{name:'Confirmer le retrait'}).click();
      await page.getByText('Profil retiré.').waitFor(); assert.equal(await row(A).count(),0);
      await post.getByRole('button',{name:'Changer de profil'}).click(); await card(B).waitFor(); assert.equal(await card(A).count(),0);
      await pin(B,'2468'); await post.getByRole('heading',{name:'Réservations',exact:true}).waitFor();
      assert.equal(await post.locator('nav [data-v="book"]').isVisible(),false,'droit retiré');
      await row(desk).getByRole('button').click(); await panel.getByRole('button',{name:'Retirer ce poste'}).click();
      await panel.getByRole('button',{name:'Confirmer le retrait'}).click(); await page.getByText('Poste retiré.').waitFor();
      await layout(page,'gestion '+width); await shot(page,`gestion-${width}`);
      await post.reload(); await post.getByText('Ce poste n’est plus associé.').waitFor();
      await post.getByRole('button',{name:'Saisir un nouveau code'}).click(); await post.getByLabel('Code d’association').waitFor();
      await office.close(); await lobby.close();
      pass(`${label} ${width} px : création, droits, association unique, noms autorisés, PIN, relais de deux salariés, retraits`);
    }

    assert.ok(calls.filter(c=>c.origin===stationOrigin).every(c=>!/"(?:restaurant|venue|table)/.test(c.body)));
    assert.deepEqual(errors,[]);
  } catch (error) { await failed(); throw error; }
  finally { await browser.close(); await f.db.stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

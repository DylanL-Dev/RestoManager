'use strict';
// RM-RELEASE-05-SESSIONS · contrat SQL employee-sessions-v2 sur PostgreSQL jetable sans réseau.
// Aucun identifiant hébergé ; PIN et justificatifs générés aléatoirement pour ce seul processus.
const assert = require('node:assert/strict');
const {employeeDatabase,token,hash,manager,venue,guest,lit} = require('./rm-employee-service-support.cjs');
const pass = label=>console.log('PASS '+label);

(async()=>{
  const db = await employeeDatabase();
  try {
    const d = db.database;
    await db.enable();
    const manage = (operation,fields={})=>d.manage(manager,operation,fields.id??null,fields.name??null,fields.rank??null,
      fields.address??null,fields.proof??null,fields.role??null);
    const [alphaPin,hostPin,wrongPin] = [token(),token(),token()];
    assert.deepEqual(await manage('create-profile',{name:'Serveur Alpha',proof:alphaPin,role:'server'}),{ok:true});
    assert.deepEqual(await manage('create-profile',{name:'Accueil Delta',proof:hostPin,role:'host'}),{ok:true});
    assert.deepEqual(await manage('create-profile',{name:'Rôle inconnu',proof:token(),role:'fb_admin'}),{ok:false,code:'denied'});
    let list = await manage('list');
    const alpha = list.profiles.find(p=>p.name==='Serveur Alpha');
    const host = list.profiles.find(p=>p.name==='Accueil Delta');
    assert.equal(alpha.role,'server');
    assert.equal(host.role,'host');
    assert.ok(list.ranks.every(r=>/^#[0-9a-f]{6}$/i.test(r.color)),'couleur des rangs exposée au Responsable');
    assert.equal(list.available,2,'identités de poste disponibles');
    const address = list.service.day+':'+list.service.key;
    assert.deepEqual(await manage('assign-rank',{id:alpha.id,rank:'rang-a',address}),{ok:true});
    assert.deepEqual(await manage('assign-rank',{id:host.id,rank:'rang-a',address}),{ok:false,code:'denied'},
      'l’Accueil ne reçoit pas de rang');
    pass('création Serveur / Accueil, rang réservé au Serveur, rôle inconnu refusé');

    const enrolled = await manage('enroll',{name:'Poste accueil'});
    const paired = await d.pair(hash(enrolled.pairCode));
    const post = hash(paired.credential);
    const profiles = await d.profiles(post);
    assert.deepEqual(profiles.map(p=>[p.displayName,p.role,p.rankName ?? null,p.locked]),
      [['Accueil Delta','host',null,false],['Serveur Alpha','server','A',false]]);
    pass('le poste associé présente le rôle, le rang du service et l’état du PIN');

    const open = async (id,pin)=>{
      const result = await d.open(post,id,pin);
      return result.ok ? hash(result.session.token) : null;
    };
    const alphaToken = await open(alpha.id,alphaPin);
    const serverView = await d.snapshot(post,alphaToken);
    assert.deepEqual(serverView.rights.scopes,['mine']);
    assert.equal(serverView.rights.roleLabel,'Serveur');
    assert.deepEqual(serverView.tables.map(t=>t.label),['Table 21']);
    assert.deepEqual(serverView.reservations.map(r=>r.guest_name),['Réservation synthétique A']);

    const hostToken = await open(host.id,hostPin);
    assert.equal((await d.snapshot(post,alphaToken)).ok,false,'un seul profil actif par poste');
    const hostView = await d.snapshot(post,hostToken);
    assert.deepEqual(hostView.rights.scopes,['all']);
    assert.equal(hostView.rights.defaultScope,'all');
    assert.equal(hostView.rights.roleLabel,'Accueil Restaurant');
    assert.equal(hostView.rights.rank.id,'etablissement');
    assert.deepEqual(hostView.tables.map(t=>t.label).sort(),['Table 21','Table 22','Table 23']);
    assert.deepEqual(hostView.reservations.map(r=>r.guest_name).sort(),
      ['Dossier mixte','Passage synthétique B','Réservation synthétique A','Réservation synthétique B']);
    assert.ok(!hostView.reservations.some(r=>r.guest_name==='Dossier sans table'),'sans table : reste au Responsable');
    assert.equal(hostView.counts.waiting,3);
    const b = hostView.reservations.find(r=>r.id===guest(2));
    assert.deepEqual(await d.action(post,hostToken,'accompany',b.id,b.version),{ok:true});
    const after = await d.snapshot(post,hostToken);
    assert.equal(after.reservations.find(r=>r.id===guest(2)).own_claim,true);
    pass('Accueil Restaurant : tout l’établissement, dossiers mixtes inclus, accompagnement accordé');

    for (let i=0;i<5;i++) assert.equal(await open(alpha.id,wrongPin),null);
    assert.equal(await open(alpha.id,alphaPin),null,'profil verrouillé après cinq échecs');
    assert.equal((await d.profiles(post)).find(p=>p.id===alpha.id).locked,true);
    assert.equal((await manage('list')).profiles.find(p=>p.id===alpha.id).locked,true);
    assert.deepEqual(await manage('unlock-profile',{id:alpha.id}),{ok:true});
    assert.equal((await d.profiles(post)).find(p=>p.id===alpha.id).locked,false);
    const reopened = await open(alpha.id,alphaPin);
    assert.ok(reopened,'déblocage Responsable puis PIN correct accepté');
    pass('verrouillage du PIN visible sur le poste et dans Gestion, déblocage par le Responsable');

    list = await manage('list');
    assert.equal(list.posts[0].session,'Serveur Alpha','Gestion voit quel profil occupe le poste');
    assert.equal(list.profiles.find(p=>p.id===alpha.id).active,true);
    assert.deepEqual(await manage('set-role',{id:alpha.id,role:'host'}),{ok:true});
    assert.equal((await d.snapshot(post,reopened)).ok,false,'changement de rôle : session fermée');
    const promoted = await open(alpha.id,alphaPin);
    assert.deepEqual((await d.snapshot(post,promoted)).rights.scopes,['all']);
    assert.deepEqual(await manage('set-role',{id:alpha.id,role:'server'}),{ok:true});
    assert.deepEqual(await manage('rename-profile',{id:host.id,name:'Accueil Echo'}),{ok:true});
    assert.deepEqual(await manage('set-role',{id:token().slice(0,8)+'-0000-4000-8000-000000000000',role:'host'}),{ok:false,code:'denied'});
    pass('changement de rôle ferme la session, renommage d’un Accueil, profil inconnu refusé');

    const v1 = await d.manage(manager,'list',null,null,null,null,null,undefined);
    assert.equal(v1.ok,true);
    const legacy = await db.json(`begin;set local role rm_employee_isolation_service;
      select employee_isolation_private.manage(${lit(manager)},'list',null,null,null,null,null);commit;`);
    assert.equal(legacy.ok,true,'la signature v1 reste disponible pour un gateway plus ancien');
    assert.equal(await db.ok(`select has_function_privilege('anon','employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea,text)','EXECUTE')`),'f');
    assert.equal(await db.ok(`select has_function_privilege('authenticated','employee_isolation_private.venue_section(uuid)','EXECUTE')`),'f');

    const hostAgain = await open(host.id,hostPin);
    await db.rollbackSessions();
    assert.equal((await d.snapshot(post,hostAgain)).ok,false,'retour arrière : l’Accueil perd tout périmètre');
    const serverAgain = await open(alpha.id,alphaPin);
    assert.deepEqual((await d.snapshot(post,serverAgain)).tables.map(t=>t.label),['Table 21']);
    assert.equal(await db.ok(`select to_regprocedure('employee_isolation_private.manage(uuid,text,uuid,text,text,text,bytea,text)') is null`),'t');
    assert.equal(await db.ok(`select count(*) from public.reservations where restaurant_id=${lit(venue)}`),'5');
    pass('droits fermés à anon/authenticated, signature v1 conservée, retour arrière v1 sans perte');
  } finally {
    await db.stop();
  }
})().catch(error=>{console.error(error.stack || error.message);process.exitCode=1;});

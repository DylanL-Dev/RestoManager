'use strict';
const assert = require('node:assert/strict');
const {hotelPostFixture,identity,post,edgeUrl,managerOrigin,stationOrigin,gateway,manager,otherManager,receiver,venue,otherVenue,token,lit} = require('./lf366-hotel-post-support.cjs');
const pass = label => console.log('PASS '+label);
const {subtle} = globalThis.crypto, hex = b => Buffer.from(b).toString('hex');

(async () => {
  const f = await hotelPostFixture(), {ok,sql,read,state} = f;
  try {
    const submit = async (origin,input,user,fn = f.handler,extra = {}) => {
      state.error = null;
      const response = await fn(new Request(edgeUrl,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',
        ...(user?{Authorization:'Bearer '+token(user)}:{}),...extra},body:JSON.stringify(input)}));
      assert.equal(response.headers.get('cache-control'),'no-store');
      return {status:response.status,...await response.json()};
    };
    const manage = (operation,data = {},user = manager) => submit(managerOrigin,{operation,...data},user);
    const station = (operation,data = {},fn) => submit(stationOrigin,{operation,...data},null,fn);
    const good = async promise => { const r = await promise; assert.equal(r.status,200,JSON.stringify(r)+' '+state.error); assert.equal(r.ok,true); return r; };
    const refused = async (promise,status = 403) => { const r = await promise; assert.equal(r.status,status,JSON.stringify(r)+' '+state.error); assert.equal(r.ok,false); return r; };
    const fingerprint = () => ok(`select md5(string_agg(x,'|' order by x)) from (
      select pg_get_functiondef(p.oid)||p.proowner||coalesce((select string_agg(a.grantee||a.privilege_type,',' order by a.grantee) from aclexplode(p.proacl) a),'') x from pg_proc p
        where p.pronamespace in ('public'::regnamespace,'private'::regnamespace,'hotel_reception_private'::regnamespace) and p.prokind='f'
      union all select c.relname||coalesce(c.relacl::text,'')||c.relrowsecurity from pg_class c where c.relnamespace='hotel_reception_private'::regnamespace
      union all select nspname from pg_namespace where nspname like 'hotel_reception%') s`);
    const person = async (label,pin,user = manager) => (await good(manage('create-profile',{label,pin},user))).id;
    const makeKey = async () => { const k = await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']); return {...k,point:hex(await subtle.exportKey('raw',k.publicKey))}; };
    const {resumeMessage} = f.wrapped;
    const sign = async (key,id,challenge,origin = stationOrigin) => hex(await subtle.sign({name:'ECDSA',hash:'SHA-256'},key.privateKey,new TextEncoder().encode(resumeMessage(origin,id,challenge))));

    const before = await fingerprint();
    const alice = await person('Alice fictive','1357'), carole = await person('Carole fictive','2468'), bob = await person('Bob voisin','9753',otherManager);
    await f.install();
    assert.equal(await ok('select cardinality(hotel_reception_private.booking_contract_v1())'),'0');
    for (const schema of ['roster','device'].map(n=>`hotel_reception_${n}_private`)) for (const role of ['anon','authenticated','service_role'])
      assert.equal(await ok(`select has_schema_privilege('${role}','${schema}','USAGE')`),'f');
    for (const t of ['hotel_reception_roster_private.post_profiles','hotel_reception_device_private.keys','hotel_reception_device_private.used_challenges'])
      for (const role of [gateway,'anon','authenticated','service_role']) assert.equal(await ok(`select has_table_privilege('${role}','${t}','SELECT,INSERT,UPDATE,DELETE')`),'f');
    assert.equal(await ok(`select has_function_privilege('${gateway}','hotel_reception_private.open_session(bytea,uuid,bytea)','EXECUTE')`),'f');
    pass('installation : contrat des réservations toujours conforme, tables fermées, ouverture directe retirée');

    /* ---------- Noms autorisés ---------- */
    const issue = async (label,user = manager) => { const r = await good(manage('issue-post',{label},user)); assert.equal(r.station,stationOrigin+'/reception-hotel-dev.html'); return r.pairCode; };
    const postId = async (label,user = manager) => (await good(manage('list',{},user))).posts.find(p=>p.label===label).id;
    const codeA = await issue('Comptoir'), idA = await postId('Comptoir');
    assert.deepEqual((await good(manage('post-profiles',{id:idA,profiles:'read'}))).profiles,[]);
    await good(manage('post-profiles',{id:idA,profiles:alice})); // possible avant l'association
    // Clé d'appareil active : l'ancienne association est refusée sans consommer le code. Elle ne vaut que drapeau éteint.
    const plain = f.wrapped.hotelReceptionPostHandler({...f.config,deviceEnabled:false});
    await refused(station('pair',{code:codeA}));
    const {credential:postA} = await good(station('pair',{code:codeA},plain));
    const names = async p => (await good(station('roster',{post:p}))).profiles;
    assert.deepEqual(await names(postA),[{id:alice,label:'Alice fictive'}]);
    assert.deepEqual(Object.keys(await good(station('roster',{post:postA}))).sort(),['ok','post','profiles','status']);
    const open = (p,employee,pin) => station('open',{post:p,employee,pin});
    await refused(open(postA,carole,'2468'));
    assert.equal(await ok(`select failures from hotel_reception_private.profiles where id=${lit(carole)}`),'0');
    assert.equal(await ok(`select failures from hotel_reception_private.posts where id=${lit(idA)}`),'1');
    let {token:live} = await good(open(postA,alice,'1357'));
    await refused(station('open',{post:postA,employee:alice,pin:'1357'},f.base.hotelReceptionHandler(f.config)),503); // ancienne Edge : fermée, jamais permissive
    pass('le poste ne montre et n’ouvre que les profils autorisés, même avec la référence et le bon PIN d’un autre');
    for (const [data,user] of [[{id:idA,profiles:bob},manager],[{id:idA,profiles:'read'},otherManager],[{id:idA,profiles:'read'},receiver],[{id:idA,profiles:bob},otherManager]])
      await refused(manage('post-profiles',data,user));
    await refused(manage('post-profiles',{id:idA,profiles:'read'},null));
    await refused(manage('post-profiles',{id:idA,profiles:'tous'}),400);
    await refused(manage('post-profiles',{id:idA,profiles:'read',restaurant:otherVenue}),400);
    await refused(station('post-profiles',{id:idA,profiles:'read'}),400);
    await refused(submit(stationOrigin,{operation:'roster',post:postA},manager));
    await refused(submit('https://ailleurs.example.invalid',{operation:'roster',post:postA}),404);
    const {credential:postB} = await good(station('pair',{code:await issue('Voisin',otherManager)},plain));
    assert.deepEqual(await names(postB),[]); await refused(open(postB,alice,'1357'));
    pass('autre établissement, Réceptionniste, bearer sur le poste et origine inconnue refusés');
    await good(manage('post-profiles',{id:idA,profiles:[alice,carole].join(',')}));
    assert.equal((await names(postA)).length,2); await good(station('session',{post:postA,token:live}));
    await good(manage('post-profiles',{id:idA,profiles:carole}));
    await refused(station('session',{post:postA,token:live})); await refused(open(postA,alice,'1357'));
    ({token:live} = await good(open(postA,carole,'2468')));
    await good(manage('revoke-profile',{id:carole}));
    assert.deepEqual(await names(postA),[]); await refused(station('session',{post:postA,token:live}));
    await refused(manage('post-profiles',{id:idA,profiles:carole}));
    await good(manage('revoke-post',{id:idA}));
    await refused(station('roster',{post:postA})); await refused(manage('post-profiles',{id:idA,profiles:'read'}));
    pass('retrait d’un nom, d’un profil ou d’un poste : effet immédiat, session fermée');

    /* ---------- Association durable ---------- */
    const key = await makeKey(), other = await makeKey(), code = await issue('Tablette');
    await refused(station('pair-device',{code,key:'04'+'1'.repeat(128)}),400); // hors courbe : code non consommé
    const paired = await good(station('pair-device',{code,key:key.point})), id = paired.id;
    await refused(station('pair-device',{code,key:other.point}));
    await good(manage('post-profiles',{id,profiles:alice}));
    const challenge = async () => (await good(station('challenge'))).challenge;
    const resume = async (k,c,extra = {}) => station('resume',{id,challenge:c,signature:await sign(k,id,c),...extra});
    ({token:live} = await good(open(paired.credential,alice,'1357')));
    const first = await challenge(), again = await good(resume(key,first));
    assert.notEqual(again.credential,paired.credential);
    await refused(station('roster',{post:paired.credential})); await refused(station('session',{post:paired.credential,token:live}));
    await refused(station('session',{post:again.credential,token:live}));
    assert.deepEqual(await names(again.credential),[{id:alice,label:'Alice fictive'}]);
    pass('reprise signée : preuve neuve, ancienne preuve et session mortes, PIN de nouveau exigé');
    await refused(resume(key,first)); // rejeu
    const fresh = await challenge();
    await refused(resume(other,fresh));
    await refused(station('resume',{id,challenge:fresh,signature:await sign(key,id,fresh,'https://autre.example.invalid')}));
    await refused(station('resume',{id:idA,challenge:fresh,signature:await sign(key,idA,fresh)}));
    await refused(resume(key,fresh.slice(0,-1)+(fresh.endsWith('0')?'1':'0')));
    const late = f.wrapped.hotelReceptionPostHandler({...f.config,now:()=>Date.now()+61000});
    await refused(station('resume',{id,challenge:fresh,signature:await sign(key,id,fresh)},late));
    const race = await challenge(), proof = await sign(key,id,race);
    const both = await Promise.all([1,2].map(()=>station('resume',{id,challenge:race,signature:proof})));
    assert.deepEqual(both.map(r=>r.status).sort(),[200,403]);
    const current = both.find(r=>r.ok).credential; await names(current);
    pass('rejeu, course, autre clé, autre origine, épreuve modifiée ou expirée refusés sans perdre l’association');
    const off = f.wrapped.hotelReceptionPostHandler({...f.config,rosterEnabled:false,deviceEnabled:false});
    for (const [op,data] of [['challenge',{}],['roster',{post:current}],['pair-device',{code,key:key.point}]]) await refused(station(op,data,off),404);
    const legacy = f.base.hotelReceptionHandler(f.config);
    for (const [op,data] of [['challenge',{}],['roster',{post:current}],['pair-device',{code,key:key.point}]]) await refused(station(op,data,legacy),400);
    pass('drapeaux éteints 404, Edge de #455 400 : l’interface ferme le poste et le dit');

    /* ---------- Ancienne association fermée à la frontière SQL, quelle que soit la taille du corps ---------- */
    const entry = f.serve(), oldEntry = f.serve({RM_HOTEL_RECEPTION_POST:'off',RM_HOTEL_RECEPTION_STATION_PAGE:''}); // entrée complète, BOOKING=on
    const early = await issue('Ancien poste'), {credential:veteran} = await good(station('pair',{code:early},oldEntry)), veteranId = await postId('Ancien poste');
    await good(manage('post-profiles',{id:veteranId,profiles:alice}));
    const sealed = await issue('Corps long'), sealedId = await postId('Corps long');
    const trace = () => ok(`select md5(row_to_json(p)::text)||'|'||(select count(*) from hotel_reception_device_private.keys) from hotel_reception_private.posts p where p.id=${lit(sealedId)}`);
    const raw = async (size,fn = entry) => { // JSON valide, complété par des espaces : même opération, autre taille
      const text = JSON.stringify({operation:'pair',code:sealed}), body = text.slice(0,-1)+' '.repeat(Math.max(0,size-text.length))+'}';
      const r = await fn(new Request(edgeUrl,{method:'POST',headers:{Origin:stationOrigin,'Content-Type':'application/json'},body}));
      return {bytes:Buffer.byteLength(body),status:r.status,origin:r.headers.get('access-control-allow-origin'),body:await r.json()};
    };
    const untouched = await trace();
    for (const size of [0,4096,4097,8192,16384]) {
      const r = await raw(size);
      assert.deepEqual([r.status,r.body,r.origin],[403,{ok:false,code:'denied'},stationOrigin],`pair ${r.bytes} octets`);
      assert.equal(await trace(),untouched,`${r.bytes} octets : ni code consommé, ni preuve, ni clé`);
    }
    assert.equal((await raw(16385)).status,400); assert.equal(await trace(),untouched);
    // Même frontière sans lecture préalable du corps : db.pair n'est jamais appelé, pairDevice l'est toujours.
    let reached = 0; const spy = f.wrapped.hotelReceptionPostHandler({...f.config,db:{...f.config.db,pair:async()=>{ reached++; return {ok:true,credential:'a'.repeat(64)}; }}});
    for (const size of [0,8192]) assert.equal((await raw(size,spy)).status,403); assert.equal(reached,0);
    const late2 = await makeKey(), kept = await good(station('pair-device',{code:sealed,key:late2.point},entry));
    assert.equal(kept.id,sealedId); await good(station('roster',{post:kept.credential},entry)); await refused(station('pair-device',{code:sealed,key:late2.point},entry));
    const c2 = (await good(station('challenge',{},entry))).challenge; await good(station('resume',{id:sealedId,challenge:c2,signature:await sign(late2,sealedId,c2)},entry));
    pass('ancienne association refusée avant le SQL, de 94 octets à 16 Kio ; le même code sert ensuite à pair-device, puis à la reprise');
    // Transition : un poste associé avant l'activation n'est pas révoqué ; il est repérable et se retire un par un.
    const keyless = () => ok(`select coalesce(string_agg(p.label,',' order by p.label),'') from hotel_reception_private.posts p
      where p.revoked_at is null and p.credential_hash is not null and p.restaurant_id=${lit(venue)} and not exists (select 1 from hotel_reception_device_private.keys k where k.post_id=p.id)`);
    assert.equal(await keyless(),'Ancien poste'); assert.deepEqual((await good(station('roster',{post:veteran},entry))).profiles.map(p=>p.id),[alice]);
    await good(manage('revoke-post',{id:veteranId})); assert.equal(await keyless(),''); await refused(station('roster',{post:veteran},entry));
    pass('poste associé avant l’activation : toujours ouvert, repérable, fermé seulement par son retrait');

    /* ---------- Replis ---------- */
    const rollback = name => sql(read(`${post}${name}-v1.ROLLBACK.sql`));
    for (const name of ['roster','device']) { const r = await rollback(name); assert.ok(r.code!==0 && /encore activé/.test(r.stderr),r.stderr); }
    const disarm = v => sql(`set lf366.rollback_venue=${lit(v)};\n`+read(identity+'hotel-reception-pin-v1.ROLLBACK.sql'));
    assert.equal((await disarm(venue)).code,0,'repli de #455 pour un établissement, contrats du poste installés');
    await refused(station('roster',{post:current})); await refused(resume(key,await challenge()));
    assert.deepEqual(await names(postB),[]);
    await good(manage('revoke-post',{id:await postId('Voisin',otherManager)},otherManager));
    assert.equal((await disarm(otherVenue)).code,0);
    for (const name of ['roster','device']) { const r = await rollback(name); assert.equal(r.code,0,r.stderr); }
    assert.equal(await fingerprint(),before,'catalogue de #455 rendu à l’identique');
    assert.equal(await ok('select cardinality(hotel_reception_private.booking_contract_v1())'),'0');
    await ok("update hotel_reception_private.venues set enabled=true"); // réinstallation après repli
    await f.install();
    pass('replis : refusés si activé, un seul établissement désarmé, catalogue rendu exact, réinstallation possible');
  } finally { await f.db.stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

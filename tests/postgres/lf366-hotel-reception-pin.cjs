'use strict';

// Reuse the closeout fixture on disposable PostgreSQL (--network none).
// GoTrue responses below are simulated; manager session rebinding is tested in SQL.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {start,uid,rid,lit}=require('./rm012-support.cjs');
const root=resolve(__dirname,'../..');
const prefix='supabase/proposals/lf366-hotel-reception-pin/';
const managerOrigin='https://dev.livefloor.fr';
const stationOrigin='https://hotel-pin.example.invalid';
const restaurantOrigin='https://livefloor-employee-dev.onrender.com';
const project='https://lykoybacslvmhtzftqsf.supabase.co';
const role='rm_hotel_reception_gateway';
const session=n=>'36600000-0000-4000-8000-'+String(n).padStart(12,'0');
const pack=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const bearer=(n,s=n)=>'Bearer '+pack({alg:'fixture'})+'.'+pack({sub:uid(n),session_id:session(s)})+'.fixture';
const unhex=value=>"decode("+lit(value)+",'hex')";
const identifier='99500000-0000-4000-8000-000000000088';
const oldPin='3468',newPin='8726';

async function main(){
  const db=await start({applyMigration:false});
  const {ok,sql}=db;
  const apply=file=>ok(readFileSync(resolve(root,prefix+file),'utf8'));
  const dbErrors=[];
  const call=async(name,args)=>{
    const result=await sql('begin;set local role '+role+';select hotel_reception_private.'+name+'('+args.join(',')+');commit;');
    if(result.code!==0){
      const state=result.stderr.match(/^ERROR:\s+([0-9A-Z]{5}):/m)?.[1]??'unknown SQLSTATE';
      dbErrors.push(name+' '+state);
      throw Error('Hôtel SQL fixture: '+name+' '+state);
    }
    return JSON.parse(result.stdout.trim().split('\n').at(-1));
  };
  const connector={
    manage:(actor,auth,op,id,label,proof)=>call('manage',[actor,auth,op,id,label].map(lit).concat(unhex(proof))),
    pair:h=>call('pair',[unhex(h)]),
    open:(post,id,proof)=>call('open_session',[unhex(post),lit(id),unhex(proof)]),
    session:(post,token)=>call('session_state',[unhex(post),unhex(token)]),
    close:(post,token)=>call('close_session',[unhex(post),unhex(token)])
  };
  try{
    await ok("create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions;");
    assert.equal(await ok("select to_regprocedure('extensions.crypt(text,text)') is not null and to_regprocedure('extensions.gen_salt(text,integer)') is not null"),'t');
    await ok('create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id),not_after timestamptz);');
    for(const n of [1,3,4])await ok('insert into auth.sessions(id,user_id) values('+lit(session(n))+','+lit(uid(n))+');');
    await apply('hotel-reception-pin-v1.PROPOSAL.sql');
    const {hotelReceptionVerifyManager,hotelReceptionHandler}=await import('../../'+prefix+'edge.mjs');
    const users=new Map([1,3,4].map(n=>[bearer(n),uid(n)]));
    const verifyManager=hotelReceptionVerifyManager({project,publishableKey:'fixture-only',fetcher:async(url,opts)=>{
      assert.equal(url,project+'/auth/v1/user');
      const id=users.get(opts.headers.Authorization);
      return id?Response.json({id,is_anonymous:false}):Response.json({}, {status:403});
    }});
    const config={enabled:true,managerOrigin,stationOrigin,pepper:'2'.repeat(64),verifyManager,db:connector};
    const handler=hotelReceptionHandler(config);
    const request=(origin,input,authorization)=>new Request(project+'/functions/v1/rm-hotel-reception',{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(authorization?{Authorization:authorization}:{})},
      body:JSON.stringify(input)
    });
    const submit=async(origin,input,authorization,fn=handler)=>{
      const response=await fn(request(origin,input,authorization));
      assert.equal(response.headers.get('cache-control'),'no-store');
      return {status:response.status,...await response.json()};
    };
    const manage=(op,data={},actor=1)=>submit(managerOrigin,{operation:op,...data},bearer(actor));
    const station=(op,data={})=>submit(stationOrigin,{operation:op,...data});
    const valid=async promise=>{const r=await promise;assert.equal(r.status,200,dbErrors.join(', '));assert.equal(r.ok,true);return r;};
    const refused=async(promise,status=403)=>{const r=await promise;assert.equal(r.status,status);assert.equal(r.ok,false);};
    const snapshot=(post,token)=>station('session',{post,token});
    const open=(post,employee,pin=oldPin)=>station('open',{post,employee,pin});
    const newPost=async(label,manager=1)=>{
      const {pairCode}=await valid(manage('issue-post',{label},manager));
      return (await valid(station('pair',{code:pairCode}))).credential;
    };

    await refused(manage('list'));
    await refused(submit(managerOrigin,{operation:'list'},bearer(1),hotelReceptionHandler({...config,enabled:false})),404);
    await ok('insert into hotel_reception_private.venues values('+lit(rid(1))+',true),('+lit(rid(2))+',true);');
    assert.equal(await ok("select has_schema_privilege('authenticated','hotel_reception_private','USAGE')"),'f');
    assert.equal(await ok("select has_table_privilege('rm_hotel_reception_gateway','hotel_reception_private.profiles','SELECT')"),'f');
    assert.equal(await ok("select has_function_privilege('anon','hotel_reception_private.session_state(bytea,bytea)','EXECUTE')"),'f');
    await refused(manage('create-profile',{label:'Réception refusée',pin:oldPin},3));
    await refused(manage('create-profile',{label:'Usurpation',pin:oldPin,restaurant:rid(2)}),400);
    await refused(submit(stationOrigin,{operation:'list'},bearer(1)));
    const skew=bearer(1,4);
    users.set(skew,uid(1)); // verified user, but the session UUID belongs to a different user.
    await refused(submit(managerOrigin,{operation:'list'},skew));
    await ok('update auth.sessions set not_after=clock_timestamp()-interval \'1 second\' where id='+lit(session(1))+';');
    await refused(manage('list'));
    await ok('update auth.sessions set not_after=null where id='+lit(session(1))+';');

    const alice=(await valid(manage('create-profile',{label:'Réception Alpha',pin:oldPin}))).id;
    const bob=(await valid(manage('create-profile',{label:'Réception Beta',pin:newPin},4))).id;
    assert.deepEqual((await valid(manage('list'))).profiles.map(row=>row.id),[alice]);
    assert.deepEqual((await valid(manage('list',{},4))).profiles.map(row=>row.id),[bob]);
    await refused(manage('rotate-pin',{id:bob,pin:oldPin}));
    await refused(manage('revoke-profile',{id:alice},4));

    const {pairCode}=await valid(manage('issue-post',{label:'Poste fictif A'}));
    await refused(submit(restaurantOrigin,{operation:'pair',code:pairCode}),404);
    const pairing=await Promise.all([station('pair',{code:pairCode}),station('pair',{code:pairCode})]);
    assert.deepEqual(pairing.map(r=>r.status).sort(),[200,403]);
    const post=pairing.find(r=>r.ok).credential;
    const postB=await newPost('Poste fictif B',4);
    const expiredCode=(await valid(manage('issue-post',{label:'Association expirée'}))).pairCode;
    await ok("update hotel_reception_private.posts set pair_expires_at=clock_timestamp()-interval '1 second' where label='Association expirée';");
    await refused(station('pair',{code:expiredCode}));
    await refused(open(post,bob,newPin));
    await refused(open(postB,alice));
    const first=(await valid(open(post,alice))).token;
    const view=await valid(snapshot(post,first));
    assert.equal(view.scope,'hotel_reception');
    assert.equal(view.employee.id,alice);
    assert.ok(Date.parse(view.expiresAt)-Date.now()<=8*60*60*1000+1000);
    assert.deepEqual(view.rights,{session:true,booking:false,placement:false,tables:false,install:false,
      release:false,admin:false,rank:false,notifications:false});
    assert.equal(view.restaurant_id,undefined);
    await refused(snapshot(postB,first));
    for(const operation of ['book','place','tables','install','release','admin','rank','notifications','host']){
      await refused(station(operation,{post,token:first}),400);
    }
    const next=(await valid(open(post,alice))).token;
    await refused(snapshot(post,first));
    await valid(station('close',{post,token:first}));
    await valid(snapshot(post,next));
    await valid(station('close',{post,token:next}));
    await refused(snapshot(post,next));
    const expiring=(await valid(open(post,alice))).token;
    await ok('update hotel_reception_private.sessions set expires_at=clock_timestamp()-interval \'1 second\' where employee_id='+lit(alice)+';');
    await refused(snapshot(post,expiring));
    console.log('PASS identity, manager session, single-use pair, venue isolation and no business operation');

    const willRotate=(await valid(open(post,alice))).token;
    for(let n=0;n<5;n++)await refused(open(post,alice,'0000'));
    await refused(open(post,alice));
    await valid(manage('rotate-pin',{id:alice,pin:newPin}));
    await refused(snapshot(post,willRotate));
    await refused(open(post,alice));
    const fresh=(await valid(open(post,alice,newPin))).token;
    for(let n=0;n<10;n++)await refused(open(post,identifier,'5555'));
    await refused(open(post,alice,newPin));
    await valid(manage('revoke-profile',{id:alice}));
    await refused(snapshot(post,fresh));
    await valid(manage('revoke-post',{id:(await valid(manage('list'))).posts.find(p=>p.label==='Poste fictif A').id}));
    await refused(open(post,alice,newPin));
    console.log('PASS PIN lockout, post lockout, rotation, profile and post revocation');

    const btoken=(await valid(open(postB,bob,newPin))).token;
    await valid(snapshot(postB,btoken));
    const journal=readFileSync(resolve(root,'supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql'),'utf8')
      .match(/create table private\.rm_reception_events_v1\([\s\S]+?revoke all on table private\.rm_reception_events_v1 from public,anon,authenticated;/)?.[0];
    assert.ok(journal);
    await ok(journal);
    await apply('hotel-reception-desk-v1.PROPOSAL.sql');
    await apply('hotel-reception-desk-v1.ARM.PROPOSAL.sql');
    await ok('insert into hotel_reception_private.desk_venues values('+lit(rid(2))+',true);');
    const hash=(kind,proof)=>"sha256(convert_to("+lit('lf366-hotel-'+kind+'-v1:'+proof)+",'UTF8'))";
    const paired=hash('post',postB), proof=hash('session',btoken);
    let locked;
    const lockObserved=new Promise(resolve=>{ locked=resolve; });
    const reading=sql('begin;set local role '+role+";select hotel_reception_private.desk_read_v1("+
      paired+','+proof+",'context');select 'HOTEL_DESK_LOCKED';select pg_sleep(5);commit;", output=>{
      if(output.includes('HOTEL_DESK_LOCKED'))locked();
    });
    const early=await Promise.race([lockObserved.then(()=>null),reading]);
    assert.equal(early,null,'desk query obtained its row lock before close began');
    const closing=sql("set application_name='lf366_desk_close_fixture';begin;set local role "+role+
      ';select hotel_reception_private.close_session('+paired+','+proof+');commit;');
    let waited=false;
    for(let n=0;n<18&&!waited;n++){
      waited=await ok("select exists(select from pg_stat_activity where application_name='lf366_desk_close_fixture' and wait_event_type='Lock')")==='t';
      if(!waited)await new Promise(resolve=>setTimeout(resolve,60));
    }
    const [readResult,closeResult]=await Promise.all([reading,closing]);
    assert.equal(readResult.code,0);
    assert.equal(closeResult.code,0);
    assert.equal(waited,true,'close waits for the scoped desk read to complete');
    assert.equal(JSON.parse(readResult.stdout.split('\n')[0]).data.booking,false);
    assert.equal((await call('desk_read_v1',[paired,proof,lit('context')])).ok,false);
    // Deux établissements armés, sans module de réservation : chaque repli n'en touche qu'un.
    const flags=table=>ok(`select string_agg(enabled::text,',' order by restaurant_id=${lit(rid(1))} desc) from hotel_reception_private.${table}`);
    const acl=()=>ok("select md5(string_agg(oid::regprocedure||coalesce(proacl::text,''),',' order by oid::regprocedure::text)) from pg_proc where pronamespace='hotel_reception_private'::regnamespace"), acls=await acl();
    const rollback=(kind,target)=>ok('set lf366.rollback_venue='+lit(target)+';'+readFileSync(resolve(root,prefix+`hotel-reception-${kind}-v1.ROLLBACK.sql`),'utf8'));
    await ok('insert into hotel_reception_private.desk_venues values('+lit(rid(1))+',true);');
    const carol=(await valid(manage('create-profile',{label:'Réception Gamma',pin:oldPin}))).id, postA=await newPost('Poste fictif C');
    const tokenA=(await valid(open(postA,carol))).token, tokenB=(await valid(open(postB,bob,newPin))).token;
    const reading2=(post,token)=>call('desk_read_v1',[hash('post',post),hash('session',token),lit('context')]);
    assert.equal(await ok("select to_regclass('hotel_reception_private.booking_venues') is null"),'t','sans module de réservation');
    await rollback('desk',rid(1));
    assert.deepEqual([await flags('venues'),await flags('desk_venues'),await acl()],['true,true','false,true',acls]);
    assert.equal((await reading2(postA,tokenA)).ok,false); assert.equal((await reading2(postB,tokenB)).ok,true);
    await valid(snapshot(postA,tokenA));
    const profiles=await ok('select count(*) from hotel_reception_private.profiles');
    console.log('PASS concurrent desk read and close preserve session order');
    await rollback('pin',rid(1));
    assert.equal(await ok("select has_function_privilege('rm_hotel_reception_gateway','hotel_reception_private.session_state(bytea,bytea)','EXECUTE')"),'t');
    assert.equal(await ok('select count(*) from hotel_reception_private.profiles'),profiles);
    assert.deepEqual([await flags('venues'),await flags('desk_venues'),await acl()],['false,true','false,true',acls]);
    assert.equal(await ok('select count(*) from hotel_reception_private.sessions where expires_at>clock_timestamp() and restaurant_id='+lit(rid(1))),'0');
    await refused(snapshot(postA,tokenA)); await refused(open(postA,carol)); await refused(manage('list'));
    await valid(snapshot(postB,tokenB)); assert.equal((await reading2(postB,tokenB)).ok,true); await valid(manage('list',{},4));
    console.log('PASS scoped desk and PIN rollbacks keep identities, shared rights and the other venue');
  }finally{await db.stop();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

'use strict';
// Additive fixture-only regression of the three read-only QA wrappers (#445).
// No hosted dataset, DSN, credential, service token, or real network accepted.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { uid, rid, lit } = require('./rm012-support.cjs');
const names = "'reception_reservations_v2','reception_reservations_v3','reception_availability_v2','reception_confirm_booking_v2','reception_exterior_command_v1'";
const six = ["private.reception_availability_v2(text,integer,text,timestamptz[],integer)","private.reception_confirm_booking_v2(uuid,text,text,text,integer,timestamptz,integer,text)","private.reception_reservations_v3(date,integer)","private.reception_exterior_command_v1(text,uuid)","private.lf391_reception_room_v2(text,text)","private.lf391_reception_notes_v2(text,text)"];
const three = ["public.reception_availability_v2(text,integer,text,timestamptz[],integer)","public.reception_reservations_v3(date,integer)","public.reception_exterior_command_v1(text,uuid)"];
const localArm = readFileSync(join(__dirname, 'lf445-readonly-arm.test.sql'), 'utf8')+'\n';
const roll = readFileSync(join(__dirname, 'lf445-readonly-rollback.test.sql'), 'utf8')+'\n';
assert.equal(createHash('sha256').update(localArm).digest('hex'),'f44d3f230f386789727c1276a28f222ebba0205612182a383ebe343e9b31d2fb');
assert.equal(createHash('sha256').update(roll).digest('hex'),'7c6049fdcce3fb793b8e16f3f985afa80756a3c1886befd090182241baaa53d5');
const sourceHash = '971617cc6d8bdc7add2f9adcf49e2760f4c8ab4f6eb2bf7fea6769d63a30f953';
assert.equal(createHash('sha256').update(readFileSync(join(__dirname,'../../supabase/proposals/rm-reception-391/reception-booking-v2.PROPOSAL.sql'))).digest('hex'),sourceHash,'candidate SQL drift');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const signature = p => 'to_regprocedure('+lit(p)+')';
async function runCore(db, fixtureIds) {
  const { ok, sql, ctx, json } = db;
  assert.ok(Array.isArray(fixtureIds) && fixtureIds.length >= 2 && fixtureIds.every(id=>uuid.test(id)) && new Set(fixtureIds).size===fixtureIds.length);
  const target=rid(1), allowed=uid(3);
  assert.equal(await ok("select (current_user='postgres' and exists(select from public.restaurants where id="+lit(target)+" and name='Restaurant fictif A') and exists(select from public.staff_profiles where user_id="+lit(allowed)+" and display_name='Réception fictive A' and role='reception' and active))::text"),'true','synthetic fixture required');

  assert.match(target,/^10000000-0000-4000-8000-/); assert.match(allowed,/^20000000-0000-4000-8000-/);
  const scalar = q => ok(q);
  const run = (who,q,role='authenticated') => json(ctx(who,q,role));
  const fail = async (q,code) => {
    const r=await sql(q);
    assert.notEqual(r.code,0,'expected denial '+code);
    assert.match(r.stderr,new RegExp('ERROR:\\s+'+code+':'));
  };
  const refuse=(who,q,code,role='authenticated')=>fail(ctx(who,q,role),code);
  const meta=await json("select jsonb_build_object('day',(clock_timestamp() at time zone 'Europe/Paris')::date,'slot',(((clock_timestamp() at time zone 'Europe/Paris')::date+1)+time '20:00') at time zone 'Europe/Paris','duration',(select duration from public.restaurant_hours where restaurant_id="+lit(target)+"))");
  assert.equal(meta.duration,90,'fixture duration must match actual settings');
  const list="select coalesce(jsonb_agg(x),'[]'::jsonb) from public.reception_reservations_v3(null,62) x;";
  const listWrong="select coalesce(jsonb_agg(x),'[]'::jsonb) from public.reception_reservations_v3("+lit(meta.day)+"::date,62) x;";
  const status=(a='status',k=null)=>"select public.reception_exterior_command_v1("+lit(a)+","+lit(k)+");";
  const probe=(guest=2,room=null,slot=meta.slot,duration=meta.duration,type='exterieur')=>"select public.reception_availability_v2("+[lit(type),guest,lit(room),'array['+lit(slot)+'::timestamptz]',duration].join(',')+");";
  const confirm="select public.reception_confirm_booking_v2("+[lit(randomUUID()),lit('exterieur'),lit('Fictif'),"null",2,lit(meta.slot),90,"null"].join(',')+");";
  const historic="select coalesce(jsonb_agg(x),'[]'::jsonb) from public.reception_reservations_v1(null,62) x;";
  const publicFns=()=>json("select coalesce(jsonb_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text),'[]'::jsonb) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ("+names+")");
  const catalogue=()=>json("select coalesce(jsonb_agg(jsonb_build_object('oid',p.oid,'name',p.oid::regprocedure::text,'owner',p.proowner,'acl',p.proacl,'definer',p.prosecdef,'config',p.proconfig,'body',md5(pg_get_functiondef(p.oid)),'comment',obj_description(p.oid,'pg_proc')) order by p.oid),'[]'::jsonb) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and (p.proname in ("+names+") or p.proname in ('lf391_reception_room_v2','lf391_reception_notes_v2'))");
  const triggerCatalogue=()=>json("select coalesce(jsonb_agg(jsonb_build_object('relation',t.tgrelid::regclass::text,'trigger',t.tgname,'enabled',t.tgenabled,'definition',pg_get_triggerdef(t.oid),'function',md5(pg_get_functiondef(t.tgfoid))) order by t.tgrelid,t.tgname),'[]'::jsonb) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private') and not t.tgisinternal;");
  const broadData=async()=>{
    // Only hashes/cardinality returned; every row in the fixture schemas is compared, not just reservations.
    const relations=await json("select jsonb_agg(format('%I.%I',n.nspname,c.relname) order by n.nspname,c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private','auth') and c.relkind='r'");
    assert.ok(relations.length>10);
    const out={};
    for(const relation of relations){
      assert.match(relation,/^[a-z_]+\.[a-z_0-9]+$/);
      out[relation]=await json("select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\\n' order by to_jsonb(x)::text),''))) from "+relation+" x;");
    }
    out.sequences=await json("select coalesce(jsonb_agg(to_jsonb(s) order by schemaname,sequencename),'[]'::jsonb) from pg_sequences s where schemaname in ('public','private','auth')");
    return out;
  };
  // Actual fixture functions and trigger bodies are scanned before the probe; network isolation is independently asserted.
  const suspicious=await json("select coalesce(jsonb_agg(p.oid::regprocedure::text),'[]'::jsonb) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private','auth') and p.prosrc ~* '(net\\.http|http_post\\s*\\(|http_get\\s*\\(|dblink\\s*\\(|cron\\.schedule|smtp\\.|lo_export\\s*\\(|copy[^;]*program)'");
  assert.deepEqual(suspicious,[],'external callable path requires manual review');
  const originalTriggers=await triggerCatalogue();
  assert.ok(originalTriggers.some(t=>t.relation==='reservations' || t.relation==='public.reservations'));
  console.log('PASS actual fixture trigger catalogue '+originalTriggers.length+' user triggers; network/HTTP patterns absent (static check)');
  console.log('TRIGGER INVENTORY '+originalTriggers.map(t=>t.relation+':'+t.trigger).join(', '));
  assert.deepEqual(await publicFns(),[]);
  const hist=await run(3,historic), histOther=await run(6,historic);
  const initialData=await broadData();
  console.log('SNAPSHOT RELATIONS '+(Object.keys(initialData).length-1)+' tables + all user schema sequences');
  const baseCatalogue=await catalogue();assert.equal(baseCatalogue.length,6);
  assert.equal(await scalar("select has_function_privilege('authenticated','public.reception_manage_exterior_v1(uuid,uuid,text,text,integer,timestamptz,text)'::regprocedure,'EXECUTE')::text"),'false');

  const originalCheck=async()=>{assert.deepEqual(await broadData(),initialData);assert.deepEqual(await triggerCatalogue(),originalTriggers);assert.deepEqual(await run(3,historic),hist);assert.deepEqual(await run(6,historic),histOther)};
  const render=async token=>{
    const expiry=await scalar("select (clock_timestamp()+interval '10 minutes')::text");
    return localArm.replaceAll('__LOCAL_FIXTURE_TENANT__',target)
      .replace('__LOCAL_FIXTURE_IDS__',fixtureIds.map(lit).join(','))
      .replaceAll('__QA_UID__',allowed).replaceAll('__QA_DAY__',meta.day)
      .replaceAll('__QA_EXPIRY__',expiry).replaceAll('__QA_RUN_TOKEN__',token)
      .replaceAll('__QA_DURATION__',String(meta.duration)).replaceAll('__QA_SLOTS__',JSON.stringify([meta.slot]));
  };
  const rollback=t=>roll.replaceAll('__QA_RUN_TOKEN__',t);
  const arm=async(token,expirySeconds=null)=>{
    let rendered=await render(token);
    if(expirySeconds!==null){
      const late=await scalar("select (clock_timestamp()+interval '"+expirySeconds+" seconds')::text");
      rendered=rendered.replace(/deadline constant timestamptz := '[^']+'::timestamptz;/g,"deadline constant timestamptz := "+lit(late)+"::timestamptz;");
    }
    assert.ok(!/__QA_|__LOCAL_/.test(rendered));
    return rendered;
  };
  // Existing public RPC must not be overwritten or dropped.
  await ok("create function public.reception_reservations_v2(date,integer) returns integer language sql as $$select 42$$;");
  const existing=await scalar("select pg_get_functiondef('public.reception_reservations_v2(date,integer)'::regprocedure);");
  const rejected=await sql(await arm(randomUUID()));assert.notEqual(rejected.code,0);
  assert.match(rejected.stderr,/private exact disarmed state required/);
  assert.equal(await scalar("select pg_get_functiondef('public.reception_reservations_v2(date,integer)'::regprocedure);"),existing);
  await ok("drop function public.reception_reservations_v2(date,integer);");
  await originalCheck();
  for(const startFromV2 of [true,false]){
    if(startFromV2) await ok('alter function private.reception_reservations_v3(date,integer) rename to reception_reservations_v2;');
    const before=await catalogue();
    const token=randomUUID();
    await ok(await arm(token));
    assert.equal((await publicFns()).length,3);
    for(const fn of three){
      assert.equal(await scalar("select (has_function_privilege('authenticated',"+signature(fn)+",'EXECUTE') and not has_function_privilege('anon',"+signature(fn)+",'EXECUTE') and not has_function_privilege('service_role',"+signature(fn)+",'EXECUTE'))::text"),'true');
    }
    for(const fn of six) for(const role of ['authenticated','anon','service_role']){
      assert.equal(await scalar("select has_function_privilege("+lit(role)+","+signature(fn)+",'EXECUTE')::text"),'false');
    }
    const rows=await run(3,list);assert.deepEqual(rows.map(x=>x.id).sort(),[...fixtureIds].sort());
    assert.ok(rows.every(x=>!('tables' in x)&&!('tableIds' in x)&&!('restaurant_id' in x)));
    assert.deepEqual(await run(3,status()),{phase:'idle'});
    const available=await run(3,probe());assert.equal(available.length,1);assert.equal(available[0].state,'available','real booking probe must report success, not error');
    for(const who of [1,5,6,7]) for(const q of [list,status(),probe()]) await refuse(who,q,'42883');
    for(const role of ['anon','service_role']) for(const q of [list,status(),probe()]) await refuse(3,q,'42501',role);
    for(const q of [status('begin'),status('ack',randomUUID()),status('abandon',randomUUID()),status('status',randomUUID())]) await refuse(3,q,'42501');
    for(const q of [confirm,'select public.reception_reservations_v2(null,62);']) await refuse(3,q,'42883');
    for(const q of [probe(3),probe(2,'201'),probe(2,null,meta.slot,91),probe(2,null,meta.slot,90,'hotel'),probe(2,null,'2039-01-01T10:00:00Z')]) await refuse(3,q,'22023');
    await refuse(3,listWrong,'42883');
    const abortFixture = (change,q)=>"begin;"+change+";set local role authenticated;select set_config('request.jwt.claim.sub',"+lit(allowed)+",true);"+q+"commit;";
    const drift=abortFixture("update public.staff_profiles set active=false where user_id="+lit(allowed),list);
    await fail(drift,'42883'); // aborted session transaction restores synthetic fixture role
    await fail(abortFixture("update public.staff_profiles set role='fb_admin' where user_id="+lit(allowed),list),'42883');
    await fail(abortFixture("update public.staff_profiles set restaurant_id="+lit(rid(2))+" where user_id="+lit(allowed),list),'42883');
    await fail(abortFixture("insert into private.lf391_reception_exterior_slot_v1 values("+[lit(target),lit(allowed),lit(randomUUID())].join(',')+")",status()),'42883');
    await fail(abortFixture("delete from private.lf391_reception_receipts_v2 where reservation_id="+lit(fixtureIds[1]),list),'42883');
    const manage="select public.reception_manage_exterior_v1("+lit(fixtureIds[1])+","+lit(randomUUID())+",'cancel');";
    await refuse(3,manage,'42501'); // separately proposed public management is explicitly disarmed

    await originalCheck();
    const bad=await sql(rollback(randomUUID()));assert.notEqual(bad.code,0);assert.match(bad.stderr,/ownership marker mismatch/);
    assert.equal((await publicFns()).length,3);await originalCheck();
    await ok(rollback(token));assert.deepEqual(await publicFns(),[]);assert.deepEqual(await catalogue(),before);
    await ok(rollback(token));assert.deepEqual(await catalogue(),before);
    if(startFromV2) await ok('alter function private.reception_reservations_v2(date,integer) rename to reception_reservations_v3;');
    assert.deepEqual(await catalogue(),baseCatalogue);await originalCheck();
    console.log('PASS real #445 engine read-only wrappers: '+(startFromV2?'v2 restored':'v3 preserved')+', RC/ACL/marker/fixture/auxiliary-table and V1 Hôtel equality');
  }
  const shortToken=randomUUID();
  await ok(await arm(shortToken,4));
  await ok('select pg_sleep(5);');
  for(const q of [list,status(),probe()]) await refuse(3,q,'42883');
  await ok(rollback(shortToken));assert.deepEqual(await catalogue(),baseCatalogue);await originalCheck();
  console.log('PASS TTL fail closed and exact rollback; no persistent fixture changes');
}
async function runReadonlyQa(db,ids){
  assert.match(db.container,/^rm012-tests-[0-9]+-[0-9a-f]+$/);
  const inspect=await db.docker(['inspect','--format','{{.HostConfig.NetworkMode}}|{{json .HostConfig.PortBindings}}',db.container]);
  assert.equal(inspect.code,0);assert.match(inspect.stdout.trim(),/^none\|(null|\{\})$/);
  assert.equal(await db.ok('select current_database()'),'rm012');
  return runCore(db,ids);
}
// PGlite loader is a separate, local in-memory fixture proof; not used by CI or hosted tools.
module.exports={runReadonlyQa,runCore};

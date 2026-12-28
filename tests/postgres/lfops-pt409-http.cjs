'use strict';

const assert = require('node:assert/strict');
const {createHmac, randomBytes} = require('node:crypto');
const {setTimeout: wait} = require('node:timers/promises');

// Optional compatibility smoke. All containers share the disposable database's
// network-none namespace. No ports are published. Only the corrected RPCs are sent.
module.exports = async function verifyPostgrest(db,{manager,sessionA,receiver,sessionReception,seat,stale,revision}) {
  const pgImage='postgrest/postgrest:v14.8';
  const curlImage='curlimages/curl:8.12.1';
  const name=db.container+'-pt409';
  const secret=randomBytes(32).toString('hex');
  const originalUid=await db.ok("select pg_get_functiondef('auth.uid()'::regprocedure)");
  const jwt=(sub,session_id)=>{
    const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
    const data=encode({alg:'HS256',typ:'JWT'})+'.'+encode({role:'authenticated',sub,session_id,exp:Math.floor(Date.now()/1000)+180});
    return data+'.'+createHmac('sha256',secret).update(data).digest('base64url');
  };
  const request=async(route,body,token)=>{
    const result=await db.docker(['run','--pull=never','--rm','--network','container:'+db.container,curlImage,
      '--silent','--show-error','--max-time','4','--write-out','\n%{http_code}',
      '-H','Authorization: Bearer '+token,'-H','Content-Type: application/json','--data',JSON.stringify(body),
      'http://127.0.0.1:38909/rpc/'+route]);
    if(result.code!==0)return {status:0};
    const [payload,status]=result.stdout.trim().split('\n');
    return {status:Number(status),body:JSON.parse(payload)};
  };
  await db.ok(`create role pt409_authenticator login noinherit;
    grant authenticated,anon to pt409_authenticator;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),
        nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;`);
  try {
    const started=await db.docker(['run','--pull=never','-d','--name',name,'--network','container:'+db.container,
      '-e','PGRST_DB_URI=postgresql://pt409_authenticator@127.0.0.1/rm012','-e','PGRST_DB_SCHEMAS=public',
      '-e','PGRST_DB_ANON_ROLE=anon','-e','PGRST_SERVER_HOST=127.0.0.1','-e','PGRST_SERVER_PORT=38909',
      '-e','PGRST_JWT_SECRET='+secret,pgImage]);
    assert.equal(started.code,0,'PostgREST 14 process failed to start');
    const auth=jwt(manager,sessionA);
    let fresh;
    for(let retry=0;retry<5;retry++) {
      fresh=await request('express_claims_v2',{p_revision:revision},auth);
      if(fresh.status===200)break;
      await wait(300);
    }
    assert.equal(fresh.status,200);
    assert.deepEqual(fresh.body.claims,[]);
    const read=await request('express_claims_v2',{p_revision:stale},auth);
    assert.equal(read.status,409);
    assert.deepEqual(read.body,{code:'PT409',details:'NOT_SYNCED',hint:null,message:'Révision des accompagnements inconnue.'});
    const write=await request('express_seat_v2',{...seat,p_revision:stale},auth);
    assert.equal(write.status,409);
    assert.equal(write.body.code,'PT409');
    assert.equal(write.body.details,'STALE_VERSION');
    assert.match(write.body.message,/Le service a changé/);
    const denied=await request('express_claims_v2',{p_revision:revision},jwt(receiver,sessionReception));
    assert.equal(denied.status,403);
    assert.equal(denied.body.code,'42501');
    assert.ok(!Object.hasOwn(denied.body,'claims'));
    console.log('PASS PostgREST v14.8 isolé : HTTP 409 borné lecture/écriture, payload stable et Réception 403');
  } finally {
    await db.docker(['rm','-f',name]);
    await db.ok(originalUid);
  }
};

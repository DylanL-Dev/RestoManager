'use strict';
// Infra-only. Never invoke against a deployed database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const tls = require('node:tls');
for (const k of Object.keys(process.env)) if (/^(PG|DATABASE_URL$|NODE_TLS_REJECT_UNAUTHORIZED$)/i.test(k)) delete process.env[k];
const {Client} = require('pg');
const dir = process.argv[2], port = Number(process.argv[3]);
assert(dir && Number.isInteger(port) && port > 1024 && port <= 65535);
const password=fs.readFileSync(path.join(dir,'fixture-password'),'utf8').trim();
assert.match(password,/^[a-f0-9]{64}$/);
const config = {host:'127.0.0.1', port, database:'postgres', user:'lf452_lab', password, connectionTimeoutMillis:5000, query_timeout:5000, application_name:'lf452-infra-only'};
const ca = fs.readFileSync(path.join(dir,'ca.crt'));
function ssl(cert=ca, expected='127.0.0.1') { return {ca:cert,rejectUnauthorized:true,checkServerIdentity:(_host,cert)=>tls.checkServerIdentity(expected,cert)}; }
async function use(extra, fn) { const client=new Client({...config,ssl:ssl(),...extra}); try { await client.connect(); return await fn(client); } finally { await client.end(); } }
async function rejected(label, extra, codes) {
  await assert.rejects(use(extra,async()=>assert.fail('unexpected connection')), e=>codes.includes(e.code),label);
  console.log('PASS',label);
}
(async()=>{
  await use({}, async client=>{
    let {rows:[r]}=await client.query("SELECT pg_backend_pid() AS pid, current_user, session_user, current_setting('role') AS role, current_setting('server_version_num') AS version, ssl, s.version AS protocol FROM pg_stat_ssl s WHERE pid=pg_backend_pid()");
    assert.equal(r.ssl,true); assert.equal(r.current_user,'lf452_lab'); assert.equal(r.session_user,'lf452_lab'); assert.equal(r.role,'none'); assert.match(r.version,/^17[0-9]{4}$/);
    await client.query('BEGIN'); assert.equal((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,r.pid); assert.equal((await client.query('COMMIT')).command,'COMMIT');
    await client.query('BEGIN'); await assert.rejects(client.query('SELECT 1/0'),{code:'22012'}); assert.equal((await client.query('COMMIT')).command,'ROLLBACK');
    await use({}, async observer=>{let q=await observer.query('SELECT pg_backend_pid() AS pid'); assert.notEqual(q.rows[0].pid,r.pid);});
    console.log('PASS TLS, identity, PG17, distinct backend, real COMMIT/ROLLBACK tags',r.protocol);
  });
  await rejected('wrong CA',{ssl:ssl(fs.readFileSync(path.join(dir,'wrong.crt'))) },['UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','DEPTH_ZERO_SELF_SIGNED_CERT']);
  await rejected('wrong certificate identity',{ssl:ssl(ca,'invalid-fixture.test')},['ERR_TLS_CERT_ALTNAME_INVALID']);
  await rejected('plaintext rejected',{ssl:false},['28000']);
  await rejected('wrong synthetic password',{password:'deliberately-invalid-fixture'},['28P01']);
})().catch(e=>{ console.error('FAIL',e.code||e.name); process.exitCode=1; });

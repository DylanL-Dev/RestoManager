#!/usr/bin/env node
'use strict';

const {readFileSync}=require('node:fs');
const {TENANT,BACKEND,CANDIDATE}=require('./guard.cjs');
const {check}=require('./pilot-contract.cjs');
const phases=new Set(['inactive','arm','disarm','clean','postflight','archive-for-physical-rollback']);

function render(phase,input) {
  check(phases.has(phase)&&input.tenant===TENANT&&input.backend===BACKEND&&
    typeof input.run==='string'&&/^[1-9]\d{0,19}$/.test(input.run)&&
    typeof input.attempt==='string'&&/^[1-9]\d{0,7}$/.test(input.attempt)&&
    input.confirm===`QA366/${input.run}/${input.attempt}/${phase}`,'confirmation SQL exacte requise');
  const allowed=['tenant','backend','run','attempt','address','start','end','ranks','tables','reservations','productSha','confirm',
    'armedAt','stoppedAt','profiles','posts','managerIds','workAuditIds','archiveSha256'];
  const selected=Object.fromEntries(allowed.filter(key=>Object.hasOwn(input,key)).map(key=>[key,input[key]]));
  const payload=JSON.stringify({...selected,phase,candidate:CANDIDATE,integration:'99a195273938c55ad8d7f51d6fc76768577cea05'});
  check(!/\$QA366_INPUT\$|\$qa366\$/i.test(payload),'littéral SQL non admissible');
  return readFileSync(`${__dirname}/connector.sql`,'utf8').replaceAll('$QA366_INPUT${}$QA366_INPUT$',()=>`$QA366_INPUT$${payload}$QA366_INPUT$`);
}

if(require.main===module) {
  try {
    check(process.argv.length===4,'phase et manifeste JSON requis');
    process.stdout.write(render(process.argv[2],JSON.parse(readFileSync(process.argv[3],'utf8'))));
  } catch {
    console.error('STOP QA366 rendu SQL hors ligne : phase ou manifeste invalide');
    process.exitCode=1;
  }
}
module.exports={render};

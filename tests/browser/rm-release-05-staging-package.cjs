'use strict';
const {createHash}=require('node:crypto');

const sources=Object.freeze({
 'capacity-v1.PROPOSAL.sql':'473c1618ebb699d0e63d37d5c8e7b93816a0019804a87db61f4d61f7a5973b2c',
 'channels-v1.PROPOSAL.sql':'b2452672a460beb44dab4a1a50b4c76040a93753b8e222f949472448e6505c14',
 'first-installation-v1.PROPOSAL.sql':'1505429fd66dc6012252bcc29438cc6e49c92850723b186ab7082567effc69f4'
});

// Deliberately offline. This assembles the reviewed SQL; it never sends SQL
// to a database. Activation and protected recipe are separate operations.
function assemble(read){
 const parts=Object.entries(sources).map(([name,sha])=>{
  const raw=read(name);
  if(typeof raw!=='string'||createHash('sha256').update(raw).digest('hex')!==sha)
   throw Error('Divergence avec la proposition épinglée : '+name);
  return raw.replace(/^begin;\r?\n/m,'').replace(/^commit;\r?\n/m,'')
    .replace(/^set local lock_timeout = '3s';\r?\n/m,'');
 });
 return [
  'begin;',
  "set local lock_timeout = '2s';",
  "set local statement_timeout = '30s';",
  ...parts,
  'do $rm05_stage_off$',
  'begin',
  '  if exists (select 1 from private.rm_release05_qa_control)',
  '     or exists (select 1 from private.rm_release05_capacity_commitments) then',
  "    raise exception 'RM05: staging non vide, annulation du paquet';",
  '  end if;',
  'end',
  '$rm05_stage_off$;',
  'commit;',
  ''
 ].join('\n');
}
module.exports={assemble};

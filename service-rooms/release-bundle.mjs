// Build the complete #384 bundle as text only. Never executes SQL or connects.
import {readFileSync} from 'node:fs';
const base=new URL('../supabase/proposals/rm-service-rooms/',import.meta.url);
const order=['room-state-contract','room-state-access','room-state-routing','reception-slot-capacity','room-state-employee-projection'];
export function transactionBody(sql){
 if(typeof sql!=='string')throw Error('RM384 invalid tranche');
 const begins=[...sql.matchAll(/^begin;[ \t]*$/gim)],ends=[...sql.matchAll(/^commit;[ \t]*$/gim)];
 if(begins.length!==1||ends.length!==1||ends[0].index<=begins[0].index||sql.slice(ends[0].index+ends[0][0].length).trim()!==''||/^rollback;[ \t]*$/im.test(sql))throw Error('RM384 invalid transaction boundary');
 const intro=sql.slice(0,begins[0].index).trim();
 if(intro.split('\n').filter(Boolean).some(line=>!line.trim().startsWith('--')))throw Error('RM384 unexpected statement before transaction');
 return `${intro}\n${sql.slice(begins[0].index+begins[0][0].length,ends[0].index).trim()}\n`;
}
export function assembleRoomRelease({rollback=false,read=name=>readFileSync(new URL(name,base),'utf8')}={}){
 const files=(rollback?[...order].reverse():order).map(name=>`${name}.${rollback?'ROLLBACK':'PROPOSAL'}.sql`);
 const sql=files.map(name=>`-- Tranche ${name}\n${transactionBody(read(name))}`).join('\n');
 return `-- RM384 COMPLETE ${rollback?'ROLLBACK':'CANDIDATE'} — DEV only, authorized after recipe, DO NOT apply partial tranches.\n-- One atomic transaction: any metadata drift, privilege error or restrictive/nonempty state aborts all changes.\nbegin;\nset local lock_timeout='3s';\n${sql}\ncommit;\n`;
}

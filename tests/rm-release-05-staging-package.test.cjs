'use strict';
const fs=require('node:fs');
const t=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
t('packs only the three pinned proposals in one bounded transaction with activation off',()=>{
 const {assemble}=require('./browser/rm-release-05-staging-package.cjs');
 const root=process.env.RM05_SQL_FIXTURES;
 const read=name=>fs.readFileSync(path.join(root,name),'utf8');
 const sql=assemble(read);
 assert.deepEqual(sql.match(/^(begin|commit|rollback);$/gmi),['begin;','commit;']);
 assert.match(sql,/set local lock_timeout = '2s'/);
 assert.match(sql,/set local statement_timeout = '30s'/);
 assert.ok(sql.indexOf('create table private.rm_release05_capacity_commitments')<sql.indexOf('create table private.rm_release05_qa_control'));
 assert.match(sql,/if exists \(select 1 from private\.rm_release05_qa_control\)/);
 assert.throws(()=>assemble(name=>read(name).replace('lock_timeout','different_name')),/Divergence/);
});

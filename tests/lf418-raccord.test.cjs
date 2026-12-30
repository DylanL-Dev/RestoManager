'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');
test('LF418 new help is versioned across real manager/reception entry and offline cache; standalone remains',()=>{
 const html=read('v3-connected.html'),auth=read('v3-connected-auth.js'),sw=read('sw.js');
 assert.match(html,/service-v3-tutorial-model\.js\?v=20261228-lf411/);
 assert.match(auth,/service-v3-tutorial\.js\?v=20261228-lf411/);
 for(const a of ['learning-content.mjs','learning-hub.mjs','practice-engine.mjs','tips.mjs','milestones.mjs','learning.css']) assert.ok(sw.includes('ui/learning/'+a+'?v=20261228-lf411'),a);
 assert.match(sw,/-lf411/);assert.match(html,/name="restomanager-tables-v2" content="desk"/);assert.match(html,/name="restomanager-add-client" content="on"/);assert.ok(fs.existsSync('ui/learning/index.html'));
});
test('LF418 proven released station features are not falsely future; Reception remains distinct',async()=>{
 const c=await import('../ui/learning/learning-content.mjs');
 for(const id of ['stationPassage','stationRooms','newScreens'])assert.equal(c.lessonStatus(id,{}),'activation',id);
 assert.equal(c.lessonStatus('newScreens',{newScreens:true}),'ready');assert.deepEqual(c.jobsFor('reception'),['reception']);assert.equal(c.canPresentDemo('reception'),false);
});

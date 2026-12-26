'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),test=require('node:test');
const read=f=>fs.readFileSync(path.resolve(__dirname,'..',f),'utf8');
test('DEV express loader includes only explicit HTTPS alias and preserves existing hosts',()=>{
 const script=read('service-v3-screens.js');
 const match=script.match(/function mayMountRestaurantExpress\(location,channel\)\{[\s\S]*?\n\}/);
 assert.ok(match,'host predicate must be testable (custom DEV domain was omitted)');
 const allowed=vm.runInNewContext('('+match[0]+')');
 assert.equal(allowed({hostname:'dev.livefloor.fr',origin:'https://dev.livefloor.fr'},'dev'),true);
 assert.equal(allowed({hostname:'dev.livefloor.fr',origin:'http://dev.livefloor.fr'},'dev'),false);
 assert.equal(allowed({hostname:'dev.livefloor.fr',origin:'https://dev.livefloor.fr'},'main'),false);
 assert.equal(allowed({hostname:'evil.livefloor.fr',origin:'https://evil.livefloor.fr'},'dev'),false);
 assert.equal(allowed({hostname:'localhost',origin:'http://localhost:3000'},'dev'),true);
 assert.equal(allowed({hostname:'restomanager-v3-supabase-integration.onrender.com',origin:'https://restomanager-v3-supabase-integration.onrender.com'},'dev'),true);
 assert.match(script,/document\.currentScript\?\.src&&mayMountRestaurantExpress\(location,/);
});

'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const root=path.resolve(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
for(const name of ['index.html','service-v3.html'])test(`${name}: first paint and fallback identify LiveFloor before JavaScript`,()=>{
 const html=read(name);const visible=html.replace(/<!--[\s\S]*?-->/g,'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'');
 assert.match(html,/<title>LiveFloor · Accueil<\/title>/);assert.doesNotMatch(visible,/>[^<]*RestoManager[^<]*</i);
 assert.match(html,/<a\b[^>]*href="\.\/v3-connected\.html"[^>]*>Ouvrir LiveFloor<\/a>/);
 assert.match(html,/src="redirect-v3-connected\.js\?v=20261125-rmsec04"/);
 assert.match(html,/http-equiv="refresh" content="0;url=\.\/v3-connected\.html"/);
 assert.match(html,/Chargement de LiveFloor/);
});
test('legacy redirect preserves search and fragment without external destinations',()=>{
 const calls=[];vm.runInNewContext(read('redirect-v3-connected.js'),{location:{search:'?from=historic',hash:'#reservations',replace:x=>calls.push(x)}});assert.deepEqual(calls,['./v3-connected.html?from=historic#reservations']);
});

test('new DEV shell generation contains both branded legacy destinations',()=>{
 const sw=read('sw.js');assert.match(sw,/const CACHE='[^']*-lfredirect1-[^']*'/);
 for(const page of ['index.html','service-v3.html'])assert.ok(sw.includes('"'+page+'"'));
});

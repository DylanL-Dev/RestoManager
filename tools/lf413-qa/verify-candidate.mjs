import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
import assert from 'node:assert/strict';
import {createQaServer,prepareAssets} from './qa-server.mjs';
const m=JSON.parse(await readFile(new URL('./allowlist.json',import.meta.url),'utf8'));
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const assets=await prepareAssets(root,m);
const fixture='qa-413:local-fictitious',auth={Authorization:'Basic '+Buffer.from(fixture).toString('base64')};
const app=createQaServer(assets,createHash('sha256').update(fixture).digest('hex'),m.candidate);
await new Promise(r=>app.listen(0,'127.0.0.1',r));
try{
 const origin='http://127.0.0.1:'+app.address().port;
 const sha=data=>createHash('sha256').update(data).digest('hex');
 for(const [path,data] of assets){
  const res=await fetch(origin+'/'+path,{headers:auth});
  assert.equal(res.status,200,path);
  assert.equal(res.headers.get('cache-control'),'no-store',path);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()),data,path);
 }
 const on=Buffer.from(await (await fetch(origin+'/v3-connected.html?qa-add-client=on&ajout=historique',{headers:auth})).arrayBuffer());
 const off=assets.get('v3-connected.html');
 assert.deepEqual(on,Buffer.from(off.toString('utf8').replace('<meta name="restomanager-add-client" content="off">','<meta name="restomanager-add-client" content="on">')));
 console.log(JSON.stringify({candidate:m.candidate,assets:assets.size,off:sha(off),on:sha(on),onlyMetaChanged:true,localHttpOnly:true}));
}finally{await new Promise(r=>app.close(r))}

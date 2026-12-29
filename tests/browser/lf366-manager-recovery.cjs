'use strict';
// Real manager module and layout, a fictional local response fixture only.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const localAssets=new Set(['/ui/tokens.css','/ui/employee/rm-employee-ui.css','/ui/employee/rm-employee-manager.css',
 '/ui/employee/rm-employee-manager.mjs','/ui/employee/rm-employee-api.mjs','/ui/employee/rm-employee-work-policy.mjs',
 '/ui/employee/rm-employee-ui.mjs','/ui/employee/rm-employee-session.mjs']);
const shell=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
 <main id="mount"></main><script type="module">
 import {mountEmployeeManagement} from '/ui/employee/rm-employee-manager.mjs';
 await mountEmployeeManagement(document.querySelector('#mount'), {auth:{getSession:async()=>({data:{session:{user:{id:'fixture'},access_token:'fixture'}}})}}, 'fixture');
 </script>`;
const post='10000000-0000-4000-8000-000000000001',command='10000000-0000-4000-8000-000000000002';
let scenario='unavailable',observedPhase='prepared',resolves=[],reads=0,error;
const server=http.createServer(async(req,res)=>{
 try {
  const {pathname}=new URL(req.url,'http://127.0.0.1');
  if(pathname==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end(shell);
  if(pathname==='/functions/v1/rm-employee'){
   assert.equal(req.headers.authorization,'Bearer fixture');
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const body=JSON.parse(Buffer.concat(chunks).toString());
   const reply=(status,value)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(value));
   if(body.operation==='list')return reply(200,{ok:true,available:0,
    profiles:[{id:'profile',name:'Serveur fictif',role:'server',rank:'a'}],
    ranks:[{id:'a',name:'Test',color:'#e9b872'}],service:{day:'2026-12-29',key:'lunch'},posts:[]});
   if(body.operation==='work-policy-read')return reply(403,{ok:false,code:'denied'});
   if(body.operation==='manager-walkin-read'){
    assert.deepEqual(Object.keys(body),['operation']);
    reads++;
    if(scenario==='unavailable')return reply(503,{ok:false,code:'unavailable'});
    if(scenario==='empty')return reply(200,{ok:true,hasMore:false,attempts:[]});
    return reply(200,{ok:true,hasMore:false,attempts:[{post,postLabel:'Poste côté terrasse',command,phase:observedPhase,
     receipt:scenario==='inconsistent'?'inconsistent':observedPhase==='installed'?'confirmed':'absent'}]});
   }
   if(body.operation==='manager-walkin-resolve'){
    resolves.push(body);
    assert.deepEqual(body,{operation:'manager-walkin-resolve',post,command,phase:'installed'});
    scenario='empty';
    return res.writeHead(200,{'Content-Type':'application/json'}).end('{');
   }
   assert.fail('Unexpected fixture operation');
  }
  if(!localAssets.has(pathname))return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':pathname.endsWith('.css')?'text/css':'text/javascript'})
   .end(fs.readFileSync(path.join(root,pathname.slice(1))));
 }catch(err){error=err;res.writeHead(500).end();}
});

(async()=>{
 let browser;
 try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  await page.getByText('Équipe et accès',{exact:true}).click();
  await page.getByRole('heading',{name:'Appareils de service'}).waitFor();
  assert.equal(reads,0,'legacy management has no new mandatory request');
  await page.getByText('Passages à vérifier',{exact:true}).click();
  await page.getByText('Vérification des passages indisponible.',{exact:true}).waitFor();
  assert.equal(await page.getByText('Aucun passage à vérifier.').count(),0);
  scenario='pending';
  await page.getByRole('button',{name:'Actualiser les passages'}).click();
  await page.getByRole('button',{name:'Annuler avant installation'}).waitFor();
  assert.equal(await page.getByText('Poste côté terrasse',{exact:true}).count(),1);
  assert.equal(await page.getByText(post,{exact:false}).count(),0);
  assert.ok(await page.getByText('Passages à vérifier',{exact:true}).locator('..')
    .evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  observedPhase='installed';
  await page.getByRole('button',{name:'Annuler avant installation'}).click();
  await page.getByText('La demande a changé. Vérifiez la liste actualisée.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Confirmer',exact:true}).count(),0);
  assert.equal(resolves.length,0);

  scenario='inconsistent';
  await page.getByRole('button',{name:'Actualiser les passages'}).click();
  await page.getByText(/Reçu incohérent/).waitFor();
  assert.equal(await page.getByRole('button',{name:'Acquitter l’installation'}).count(),0);
  scenario='pending';
  await page.getByRole('button',{name:'Actualiser les passages'}).click();
  await page.getByRole('button',{name:'Acquitter l’installation'}).click();
  await page.getByText('L’installation sera acquittée. Le dossier et sa table resteront en l’état.',{exact:true}).waitFor();
  assert.equal(resolves.length,0);
  await page.getByRole('button',{name:'Confirmer',exact:true}).click();
  await page.getByText('Résultat non confirmé. Vérifiez la liste avant de réessayer.',{exact:true}).waitFor();
  await page.getByText('Aucun passage à vérifier.',{exact:true}).waitFor();
  assert.equal(resolves.length,1,'no automatic resolve retry');
  assert.equal(error,undefined);
  console.log('PASS Responsable Chromium: legacy UI, unavailable list, fresh review, receipt guard, explicit acknowledge and lost response reread');
 }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(err=>{console.error(err.message);process.exitCode=1;});

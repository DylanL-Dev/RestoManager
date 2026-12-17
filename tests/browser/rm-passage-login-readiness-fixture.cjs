'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const source=require('fs').readFileSync(__dirname+'/rm-passage-hosted-dev.cjs','utf8');
const helpers=source.slice(source.indexOf('function probeLoginBinding'),source.indexOf('async function open(browser'));
const {probeLoginBinding,waitLoginBinding}=new Function(helpers+';return {probeLoginBinding,waitLoginBinding}')();
(async()=>{
 const browser=await chromium.launch();
 let hits=0;
 try{
  for(const [role,wait] of [['Restaurant',false],['Restaurant',true],['Réception',true]]){
   const context=await browser.newContext({serviceWorkers:'block'});
   await context.addInitScript(probeLoginBinding);
   await context.route('http://127.0.0.1:19077/**',route=>{
     if(route.request().url().endsWith('/auth-fixture')){hits++;return route.fulfill({body:'ok'});}
     return route.fulfill({contentType:'text/html',body:`<form id="login"><button type="submit" id="submit">Se connecter</button></form>
      <script>window.bindFixture=()=>document.querySelector('#login').addEventListener('submit',e=>{e.preventDefault();fetch('/auth-fixture',{method:'POST'});});</script>`});
   });
   const page=await context.newPage();
   await page.goto('http://127.0.0.1:19077/login');
   if(wait){
    const waiting=waitLoginBinding(page,4000);
    await page.evaluate(()=>window.bindFixture());
    await waiting;
    const ready=page.waitForResponse(r=>r.url().endsWith('/auth-fixture'));
    await page.locator('#submit').click();
    assert.equal((await ready).status(),200);
   }else{
    try{await Promise.all([page.waitForResponse(r=>r.url().endsWith('/auth-fixture'),{timeout:1000}),page.locator('#submit').click()]);assert.fail('expected no managed auth request');}
    catch(e){assert.equal(e.name,'TimeoutError');assert.equal(hits,0);}
   }
   await context.close();
   console.log(role+': '+(wait?'requête fictive après initialisation':'pas de requête sans attente'));
  }
  assert.equal(hits,2);
 }finally{await browser.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});


'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=path.resolve('test-results/rm0171-signup/login');
const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost'),file=url.pathname==='/__axe.js'?path.join(root,'node_modules/axe-core/axe.min.js'):path.resolve(root,'.'+url.pathname);if(!file.startsWith(root+path.sep)){res.writeHead(403);return res.end()}fs.readFile(file,(err,data)=>{if(err){res.writeHead(404);return res.end()}res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml','.css':'text/css'})[path.extname(file)]||'application/octet-stream');res.end(data)})});
const sdk=`export function createClient(){return {auth:{getSession:async()=>({data:{session:null}}),signInWithPassword:async({email,password})=>{window.__attempts.push({email,password});await new Promise(r=>setTimeout(r,250));return {error:Error('Invalid fixture credentials')}}}}}`;
(async()=>{let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({args:['--no-sandbox']});fs.mkdirSync(out,{recursive:true});
 for(const width of [360,390,768,1024,1440,1920]){
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});await context.addInitScript(()=>window.__attempts=[]);
  await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===origin&&u.pathname==='/vendor/supabase-js.mjs')return route.fulfill({contentType:'text/javascript',body:sdk});if(u.origin===origin)return route.continue();return route.abort()});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/login.html');
  await page.locator('#environmentLabel').waitFor({state:'visible'});assert.match(await page.locator('#environmentLabel').innerText(),/DEV/);
  await page.locator('#username').fill('admin-fb');await page.locator('#password').fill('fictitious-only');
  await page.locator('#togglePassword').click();assert.equal(await page.locator('#password').getAttribute('type'),'text');await page.locator('#togglePassword').click();assert.equal(await page.locator('#password').getAttribute('type'),'password');
  await page.locator('#forgot').click();assert.equal(await page.locator('#recovery').isVisible(),true);await page.locator('#forgot').click();assert.equal(await page.locator('#recovery').isVisible(),false);
  await page.locator('#submit').click();
  // Attente réelle : bouton bloqué, étape annoncée, puis erreur lisible.
  assert.equal(await page.locator('#submit').isDisabled(),true);assert.match(await page.locator('#message').innerText(),/Étape 1\/2/);
  assert.notEqual(await page.locator('#submit').evaluate(e=>getComputedStyle(e,'::after').content),'none');
  await page.waitForFunction(()=>document.getElementById('message').dataset.kind==='error');
  const targets=await page.locator('#submit,#forgot,#togglePassword,.platformAccess a,.legal-links a').evaluateAll(l=>l.filter(e=>e.getBoundingClientRect().height<43.5).map(e=>e.textContent));assert.deepEqual(targets,[]);
  for(const href of ['legal.html','mentions-legales.html','cgu.html','cgv.html','confidentialite.html','cookies.html','inscription.html','creator.html'])assert.equal(await page.locator('main a[href="'+href+'"]').isVisible(),true,href);
  assert.equal(await page.locator('#submit').isEnabled(),true);
  assert.equal(await page.evaluate(()=>window.__attempts.length),1);assert.equal(await page.evaluate(()=>window.__attempts[0].email),'admin-fb@accounts.restomanager.example.com');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await page.locator('main').evaluate(e=>getComputedStyle(e).animationName),'none');
  await page.addScriptTag({url:origin+'/__axe.js'});const issues=await page.evaluate(async()=>{const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return r.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)}))});
  assert.deepEqual(issues,[]);
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});const dark=await page.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));assert.deepEqual(dark,[]);await page.screenshot({path:path.join(out,'login-'+width+'-dark.png'),fullPage:true,animations:'disabled'});await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});
  assert.deepEqual(errors,[]);await page.screenshot({path:path.join(out,'login-'+width+'.png'),fullPage:true,animations:'disabled'});await context.close();console.log('PASS premium login '+width);
 }
 // LF366: load the exact candidate on the two allowed HTTPS origins, serve all local
 // resources from disk, block all other connections, and intercept the station destination.
 for(const [managerOrigin,width,scheme,allowed] of [
  ['https://dev.livefloor.fr',390,'dark',true],
  ['https://dev.livefloor.fr',768,'light',true],
  ['https://restomanager-v3-supabase-integration.onrender.com',1280,'dark',true],
  ['https://unrelated.onrender.com',390,'light',false],
  ['https://example.github.io',390,'dark',false]
 ]){
  const context=await browser.newContext({viewport:{width,height:900},colorScheme:scheme,serviceWorkers:'block'});
  let destination=null,referer=null;await context.addInitScript(()=>window.__attempts=[]);
  await context.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin==='https://livefloor-employee-dev.onrender.com'){
    destination=u.href;referer=route.request().headers().referer||null;
    return route.fulfill({contentType:'text/html',body:'<p>Fictitious station destination only</p>'});
   }
   if(u.origin!==managerOrigin)return route.abort();
   if(u.pathname==='/vendor/supabase-js.mjs')return route.fulfill({contentType:'text/javascript',body:sdk});
   const file=path.resolve(root,'.'+u.pathname);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.abort();
   return route.fulfill({path:file,contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml','.css':'text/css','.png':'image/png','.json':'application/json'})[path.extname(file)]||'application/octet-stream'});
  });
  const page=await context.newPage();await page.goto(managerOrigin+'/login.html');await page.locator('#environmentLabel').waitFor({state:'visible'});
  const access=page.locator('#employeeAccess');assert.equal(await access.isVisible(),allowed,managerOrigin);
  assert.equal(await page.locator('#submit').isVisible(),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(allowed){
   const box=await access.boundingBox();assert.ok(box.height>=44&&box.y<900);
   await page.locator('#username').fill('qa-fictif');await page.locator('#password').fill('fictitious-only');
   await access.click();await page.waitForURL('https://livefloor-employee-dev.onrender.com/employee-station.html');
   assert.equal(destination,'https://livefloor-employee-dev.onrender.com/employee-station.html');assert.equal(referer,null);
  }else assert.equal(await access.getAttribute('href'),null);
  await context.close();console.log('PASS employee access origin/viewport '+managerOrigin+' '+width);
 }
 }finally{await browser?.close();server.close()}})().catch(err=>{console.error(err);process.exitCode=1});
// LF-BRAND-01 : logo de la connexion et de l'en-tête, dans la même étape de CI (workflows et package.json réservés).
process.on('exit',code=>{if(!code)process.exitCode=require('node:child_process').spawnSync(process.execPath,[...process.execArgv,require('node:path').join(__dirname,'lf-brand-01.cjs')],{stdio:'inherit'}).status??1;});

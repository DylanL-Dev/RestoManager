'use strict';
// Offline browser proof: real login + local Supabase SDK; every network request
// is intercepted. No authenticated request is sent to a hosted database.
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');const alias='https://dev.livefloor.fr',old='https://restomanager-v3-supabase-integration.onrender.com',foreign='https://dev.livefloor.fr.evil.test';const dev='https://lykoybacslvmhtzftqsf.supabase.co';
const uid='38900000-0000-4000-8000-000000000001';const user={id:uid,aud:'authenticated',role:'authenticated',email:'fake@example.test',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
const jwt=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({sub:uid,aud:'authenticated',role:'authenticated',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.fake';
const fixtureShell=`<!doctype html><html><body><p id="session-check">waiting</p><script type="module" src="/__domain-probe.mjs"></script></body></html>`;
const probe=`import {supabase,requireStaff} from '/supabase-service-bridge.js'; const e=document.getElementById('session-check');try{const {data}=await supabase.auth.getSession();if(!data.session){e.textContent='anonymous';}else{const {profile}=await requireStaff();e.textContent=profile.role;}}catch{e.textContent='denied';}`;
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
(async()=>{let browser;try{
 browser=await chromium.launch({headless:true,args:['--no-sandbox']});const context=await browser.newContext({serviceWorkers:'block'});let signIns=0;let unexpected=[];
 await context.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());
  if([alias,old,foreign].includes(u.origin)){
   if(u.pathname==='/v3-connected.html')return route.fulfill({contentType:'text/html',body:fixtureShell});
   if(u.pathname==='/__domain-probe.mjs')return route.fulfill({contentType:'text/javascript',body:probe});
   const file=path.resolve(root,'.'+decodeURIComponent(u.pathname));if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404,body:''});
   return route.fulfill({contentType:mime[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)});
  }
  if(u.origin===dev){const cors={'access-control-allow-origin':req.headers().origin||'*','access-control-allow-headers':'authorization,apikey,content-type,x-client-info','access-control-allow-methods':'GET,POST,OPTIONS'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   let data;
   if(u.pathname==='/auth/v1/token'&&u.searchParams.get('grant_type')==='password'){signIns++;data={access_token:jwt,refresh_token:'fake-refresh',token_type:'bearer',expires_in:3600,user};}
   else if(u.pathname==='/auth/v1/user')data=user;
   else if(u.pathname==='/rest/v1/staff_profiles')data={role:'fb_admin',active:true,display_name:'Responsable fictif',restaurant_id:'38900000-0000-4000-8000-000000000002'};
   else{unexpected.push(u.pathname);return route.abort();}
   return route.fulfill({contentType:'application/json',headers:cors,body:JSON.stringify(data)});
  }
  unexpected.push(u.origin);return route.abort();
 });
 await context.routeWebSocket('**/*',ws=>ws.close());
 const page=await context.newPage();
 async function login(origin){await page.goto(origin+'/login.html');await page.locator('#username').fill('admin-fb');await page.locator('#password').fill('fixture-only-password');await page.locator('#submit').click();await page.waitForURL(origin+'/v3-connected.html');await page.waitForFunction(()=>document.querySelector('#session-check').textContent!=='waiting');assert.equal(await page.locator('#session-check').innerText(),'fb_admin');}
 await login(alias);console.log('PASS new DEV HTTPS alias login and role check');
 await page.reload();await page.waitForFunction(()=>document.querySelector('#session-check').textContent!=='waiting');assert.equal(await page.locator('#session-check').innerText(),'fb_admin');console.log('PASS same-origin session persists after reload');
 await page.goto(old+'/v3-connected.html');await page.waitForFunction(()=>document.querySelector('#session-check').textContent!=='waiting');assert.equal(await page.locator('#session-check').innerText(),'anonymous');console.log('PASS separate origin does not inherit session');
 await login(old);console.log('PASS historical Render login unchanged');
 assert.equal(signIns,2);await page.goto(foreign+'/login.html');await page.waitForTimeout(500);assert.equal(signIns,2);console.log('PASS foreign domain cannot trigger auth');
 // The fixture only stubs approved auth/profile responses; unexpected calls are blocked.
 assert.deepEqual(unexpected,[]);await context.close();
 }finally{await browser?.close()}})().catch(e=>{console.error(e.message);process.exitCode=1;});

'use strict';
const assert=require('node:assert/strict');
const {start}=require('./rm-release-05-candidate.cjs');
const BACKEND='https://lykoybacslvmhtzftqsf.supabase.co';
const LAB='6a750000-0000-4000-8000-000000000001';
const ROLES=[
 ['fb_admin','qa.restaurant.a@example.com','RM_QA_RESTAURANT_PASSWORD'],
 ['reception','qa.reception@example.com','RM_QA_RECEPTION_PASSWORD'],
];

function permitted(origin,input,method){
 let u;
 try{u=new URL(input);}catch{return false;}
 if(u.username||u.password)return false;
 if(u.origin===origin)return method==='GET'||method==='HEAD';
 if(u.origin!==BACKEND)return false;
 if(u.pathname==='/auth/v1/token'){
  return method==='OPTIONS'||(method==='POST'&&u.searchParams.get('grant_type')==='password');
 }
 return u.pathname==='/rest/v1/staff_profiles'&&(method==='GET'||method==='OPTIONS');
}
function selfTest(){
 const origin='http://127.0.0.1:48580';
 for(const [suffix,method,ok] of [
  ['/auth/v1/token?grant_type=password','POST',true],['/auth/v1/token?grant_type=refresh_token','POST',false],
  ['/auth/v1/logout','POST',false],['/rest/v1/staff_profiles','GET',true],['/rest/v1/staff_profiles','PATCH',false],
  ['/rest/v1/reservations','GET',false],['/rest/v1/rpc/rm015_staff_v1','POST',false],
  ['/rest/v1/rpc/rm_release05_install_v1','POST',false],['/rest/v1/rpc/service_sync_state_v1','POST',false]
 ])assert.equal(permitted(origin,BACKEND+suffix,method),ok);
 assert.equal(permitted(origin,origin+'/login.html','GET'),true);
 assert.equal(permitted(origin,origin+'/login.html','POST'),false);
 assert.equal(permitted(origin,'https://different.invalid/auth/v1/token?grant_type=password','POST'),false);
 console.log('PASS : Auth QA et lecture du profil uniquement ; aucun RPC ni accès réservation.');
}
async function run(){
 if(process.argv[2]==='--self-test')return selfTest();
 if(process.env.RM05_APPROVED_AUTH_ONLY!=='1'||!process.argv[2]||!ROLES.every(a=>process.env[a[2]]))throw Error('not admitted');
 const server=await start(process.argv[2]);
 let browser;
 try {
  browser=await require('playwright').chromium.launch();
  const results=[];
  for(const [role,email,secret] of ROLES){
   const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
   let blocked=false;
   await context.route('**/*',route=>{
    const req=route.request();
    if(permitted(server.origin,req.url(),req.method()))return route.continue();
    blocked=true;
    return route.abort();
   });
   await context.routeWebSocket('**/*',socket=>{blocked=true;return socket.close();});
   try{
    const page=await context.newPage();
    await page.goto(server.origin+'/login.html',{waitUntil:'domcontentloaded',timeout:20000});
    const result=await page.evaluate(async ({backend,origin,lab,role,email,password})=>{
     if(location.origin!==origin)return {ok:false,stage:'origine'};
     const {supabaseEnvironment}=await import('/restomanager-env.js?v=20261109-twins1');
     if(supabaseEnvironment.name!=='DEV'||supabaseEnvironment.url!==backend)return {ok:false,stage:'cible'};
     const {createClient}=await import('/vendor/supabase-js.mjs?v=20261125-rmsec03');
     const client=createClient(backend,supabaseEnvironment.publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
     const {data:auth,error}=await client.auth.signInWithPassword({email,password});
     if(error||auth.user?.email!==email)return {ok:false,stage:'auth'};
     const {data:profile,error:readError}=await client.from('staff_profiles').select('role,active,restaurant_id').eq('user_id',auth.user.id).single();
     if(readError||profile?.role!==role||profile.active!==true||profile.restaurant_id!==lab)return {ok:false,stage:'profil'};
     return {ok:true,id:auth.user.id};
    },{backend:BACKEND,origin:server.origin,lab:LAB,role,email,password:process.env[secret]});
    results.push({role,ok:!blocked&&result.ok,id:result.ok?result.id:null,stage:blocked?'filtrage réseau':result.stage});
   }catch{results.push({role,ok:false,stage:'navigateur'});}
   finally{await context.close();}
  }
  for(const result of results)console.log(result.role==='fb_admin'?'Restaurant':'Réception',result.ok?'profil et laboratoire confirmés':'non validé : '+(result.stage??'inconnu'));
  assert.ok(results.length===2&&results.every(r=>r.ok)&&results[0].id!==results[1].id);
 } finally {
  try{if(browser)await browser.close();}finally{await server.close();}
 }
}
run().catch(()=>{console.error('Préflight authentifié non validé, détails privés masqués.');process.exitCode=1;});

'use strict';
// #173 lot 2 — banc isolé : navigateur → SDK Supabase du dépôt → GoTrue + PostgREST réels → PostgreSQL 17.
// Aucun service n'est simulé. Les conteneurs n'ont pas de réseau : chaque connexion passe par « docker exec ».
// Établissements, comptes et secret fictifs, tirés au hasard. Page d'hôte synthétique (tests/browser/fixtures).
// Essai à la main : node tests/browser/rm-daily-menu-bench.cjs → adresse, comptes et mot de passe affichés.
const {start:startDatabase,proposal,rid,lit,root}=require('../postgres/rm-daily-menu-support.cjs');
const {randomBytes,createHmac,randomUUID}=require('node:crypto'),{spawn}=require('node:child_process'),{Duplex}=require('node:stream');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const AUTH='supabase/gotrue:v2.197.0@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b';
const REST='postgrest/postgrest:v14.8@sha256:4173b72e0be29cf15349dc827798c3e464c5f2cc7f9c1697022f9cd1874b4c36';
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
const NOON='2027-01-14T11:10:00Z';                 // jeudi, 12:10 à Paris
const dish=(name,o={})=>({id:null,kind:'main',name,desc:'',priceCents:null,allergens:null,...o});

async function start(){
 const db=await startDatabase(),names=[];let server;
 const stop=async()=>{server?.closeAllConnections?.();server?.close();for(const n of names)await db.docker(['rm','-f','-v',n]);await db.stop()};
 try{
  const secret=randomBytes(32).toString('hex'),password=randomBytes(18).toString('base64url');
  const b64=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const sign=claims=>{const t=b64({alg:'HS256',typ:'JWT'})+'.'+b64({iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+7200,...claims});return t+'.'+createHmac('sha256',secret).update(t).digest('base64url')};
  const launch=async(suffix,image,env)=>{const name=db.container+suffix;names.push(name);const r=await db.docker(['run','--pull=never','-d','--name',name,'--network','container:'+db.container,...Object.entries(env).flatMap(([k,v])=>['-e',k+'='+v]),image]);assert.equal(r.code,0,r.stderr)};
  await db.ok(proposal('PROPOSAL'));
  await db.admin('alter role supabase_auth_admin login createrole;alter role supabase_auth_admin set search_path=auth,public,extensions;');
  await db.admin('create database menu_auth owner supabase_auth_admin;');
  const s=await db.docker(['exec','-i',db.container,'psql','-X','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','menu_auth'],'create schema auth authorization supabase_auth_admin;create schema extensions authorization supabase_auth_admin;create extension pgcrypto with schema extensions;');assert.equal(s.code,0,s.stderr);
  await launch('-auth',AUTH,{GOTRUE_API_HOST:'127.0.0.1',GOTRUE_API_PORT:38871,API_EXTERNAL_URL:'http://127.0.0.1:38871',GOTRUE_SITE_URL:'http://127.0.0.1:38871',GOTRUE_DB_DRIVER:'postgres',GOTRUE_DB_NAMESPACE:'auth',
   GOTRUE_DB_DATABASE_URL:'postgres://supabase_auth_admin@127.0.0.1:5432/menu_auth?sslmode=disable',GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_EXP:7200,GOTRUE_JWT_ADMIN_ROLES:'service_role',GOTRUE_JWT_AUD:'authenticated',
   GOTRUE_JWT_DEFAULT_GROUP_NAME:'authenticated',GOTRUE_EXTERNAL_EMAIL_ENABLED:'true',GOTRUE_MAILER_AUTOCONFIRM:'true',GOTRUE_DISABLE_SIGNUP:'true',GOTRUE_SMTP_HOST:'127.0.0.1',GOTRUE_SMTP_PORT:'1025'});
  await launch('-rest',REST,{PGRST_DB_URI:'postgresql://authenticator@127.0.0.1/rm_menu',PGRST_DB_SCHEMAS:'public',PGRST_DB_ANON_ROLE:'anon',PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:38872,PGRST_JWT_SECRET:secret});

  // Tunnel TCP dans l'espace réseau coupé du conteneur.
  const env={...process.env};for(const k of ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])delete env[k];
  const tunnel=port=>{const p=spawn('docker',['--host=unix:///var/run/docker.sock','exec','-i',db.container,'bash','-c',`exec 3<>/dev/tcp/127.0.0.1/${port}; cat <&3 & cat >&3; wait`],{env,stdio:['pipe','pipe','ignore']});
   const d=Duplex.from({writable:p.stdin,readable:p.stdout});d.setTimeout=()=>d;d.setNoDelay=()=>d;d.setKeepAlive=()=>d;d.ref=()=>d;d.unref=()=>d;d.on('close',()=>p.kill());d.on('error',()=>{});return d};
  const relay=(port,method,url,headers,body)=>new Promise((resolve,reject)=>{
   const r=http.request({method,path:url,headers:{...headers,host:'127.0.0.1:'+port,connection:'close','content-length':body.length},createConnection:()=>tunnel(port)},res=>{const parts=[];res.on('data',b=>parts.push(b));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));res.on('error',reject)});
   r.on('error',reject);r.end(body)});
  const api=async(port,url,{token,body,method='POST'}={})=>{const r=await relay(port,method,url,{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},Buffer.from(body===undefined?'':JSON.stringify(body)));return {status:r.status,body:JSON.parse(r.body.toString()||'null')}};
  for(const [port,url] of [[38871,'/health'],[38872,'/']])for(let i=0;;i++){try{if((await api(port,url,{method:'GET'})).status===200)break}catch{/* pas encore prêt */}if(i>60)throw Error('Service non prêt : '+port);await new Promise(r=>setTimeout(r,250))}

  const people={},admin=sign({role:'service_role',iss:'supabase-demo'});
  for(const [name,tenant,role] of [['a',1,'fb_admin'],['a2',1,'fb_admin'],['reception',1,'reception'],['b',2,'fb_admin']]){
   const email=name+'@synthetic.example.org',made=await api(38871,'/admin/users',{token:admin,body:{email,password,email_confirm:true}});assert.ok([200,201].includes(made.status),name+' '+made.status);
   const login=await api(38871,'/token?grant_type=password',{body:{email,password}});assert.equal(login.status,200);
   people[name]={id:made.body.id,email,tenant,role,restaurant:rid(tenant),token:login.body.access_token};
   await db.ok(`insert into auth.users(id) values(${lit(made.body.id)});insert into public.staff_profiles(user_id,restaurant_id,display_name,role,active) values(${lit(made.body.id)},${lit(rid(tenant))},'Compte fictif','${role}',true);`);
  }
  await db.clock(NOON);

  // Page : mêmes feuilles de style et même politique de sécurité que v3-connected.html, sauf l'adresse de l'API.
  const real=fs.readFileSync(path.join(root,'v3-connected.html'),'utf8');
  const csp=/http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(real)[1].replace(/connect-src[^;]*/,"connect-src 'self'").replace(/ 'sha256-[^']+'/,'');
  const sheets=[...real.matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)].map(m=>m[0]).join('\n');
  const page=fs.readFileSync(path.join(__dirname,'fixtures/rm-daily-menu.html'),'utf8').replace('<!--STYLES-->',()=>sheets);
  const anon=sign({role:'anon',iss:'supabase-demo'}),calls=[];
  let gate=null;                                   // coupe ou retient une réponse réelle, jamais inventée
  server=http.createServer((req,res)=>{const parts=[];req.on('data',b=>parts.push(b));req.on('end',async()=>{
   const body=Buffer.concat(parts),url=new URL(req.url,'http://x');
   try{
    const api_=/^\/(auth|rest)\/v1(\/.*)$/.exec(url.pathname);
    if(api_){
     const headers={};for(const k of ['authorization','content-type','accept','prefer','content-profile','accept-profile'])if(req.headers[k])headers[k]=req.headers[k];
     const call=api_[2]==='/rpc/rm_menu_staff_v1'?JSON.parse(body):null;if(call)calls.push(call);
     const rule=call&&gate?.(call);if(rule?.hold)await rule.hold;   // requête retenue avant le serveur
     if(rule==='before'){req.socket.destroy();return}
     // Réponse réelle d'un autre compte rendue à cette page : l'enveloppe est vraie, mais elle n'est pas pour elle.
     const as=rule?.as&&people[rule.as];if(as)headers.authorization='Bearer '+as.token;
     const r=await relay(api_[1]==='auth'?38871:38872,req.method,api_[2]+url.search,headers,as?Buffer.from(JSON.stringify({...call,p_expected_actor:as.id,p_expected_restaurant:as.restaurant})):body);
     if(call)Object.assign(call,{status:r.status,reply:r.body.toString()});
     if(rule==='after'){req.socket.destroy();return}
     if(rule?.then)await rule;
     res.writeHead(r.status,{'content-type':r.headers['content-type']??'application/json'});return res.end(r.body);
    }
    if(url.pathname==='/config.json'){res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({key:anon,people:Object.fromEntries(Object.entries(people).map(([k,p])=>[k,{email:p.email,role:p.role,restaurant:p.restaurant}]))}))}
    if(url.pathname==='/'){res.writeHead(200,{'content-type':TYPES['.html'],'content-security-policy':csp});return res.end(page)}
    let file=path.join(root,path.normalize(decodeURIComponent(url.pathname)));
    // Essais de sabotage : une copie modifiée du module, jamais les fichiers du dépôt.
    if(process.env.RM_MENU_UI_DIR&&url.pathname.startsWith('/ui/daily-menu/'))file=path.join(process.env.RM_MENU_UI_DIR,path.basename(file));
    else if(!file.startsWith(root+path.sep)){res.writeHead(404);return res.end()}
    if(!TYPES[path.extname(file)]||!fs.existsSync(file)){res.writeHead(404);return res.end()}
    res.writeHead(200,{'content-type':TYPES[path.extname(file)],'cache-control':'no-store'});res.end(fs.readFileSync(file));
   }catch(error){if(!res.headersSent)res.writeHead(502);res.end(String(error.message))}
  })});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const staff=async(who,action,payload)=>{const r=await api(38872,'/rpc/rm_menu_staff_v1',{token:people[who].token,body:{p_action:action,p_payload:payload,p_expected_actor:people[who].id,p_expected_restaurant:people[who].restaurant}});return r.status===200?r.body.data:{error:r.body.message,status:r.status}};
  const good=async(...a)=>{const r=await staff(...a);assert.ok(!r.error,a[1]+' '+JSON.stringify(r));return r};
  // Amorces par la vraie fonction Gestion.
  const plan=async(who,startsOn,endsOn,items,publish=true,conflicts='keep')=>{
   const d=await good(who,'save_draft',{operation:randomUUID(),id:null,expectedDraftRev:0,startsOn,endsOn,items});
   if(publish){const p=await good(who,'preview',{action:'publish',id:d.id,draftRev:1,conflicts});await good(who,'publish',{operation:randomUUID(),token:p.token})}
   return d;
  };
  const wipe=async()=>{
   // Les gardes du lot 1 interdisent d'effacer, même au propriétaire : seul ce banc jetable les suspend.
   await db.admin('set session_replication_role=replica;truncate private.rm_menu_plans,private.rm_menu_slots,private.rm_menu_overrides,private.rm_menu_generations,private.rm_menu_dish_states,private.rm_menu_previews,private.rm_menu_operations,private.rm_menu_audit,private.rm_menu_dishes cascade;');await db.clock(NOON);calls.length=0;gate=null};
  // Réaffectation réelle du même compte : ni jeton ni session ne changent.
  const reassign=(who,tenant)=>db.ok(`update public.staff_profiles set restaurant_id=${lit(rid(tenant))} where user_id=${lit(people[who].id)}`);
  return {db,people,password,staff,good,plan,wipe,reassign,calls,sign,api,url:'http://127.0.0.1:'+server.address().port+'/',gate:f=>{gate=f},stop};
 }catch(error){await stop();throw error}
}
module.exports={start,dish,NOON,randomUUID,lit,rid,root};

if(require.main===module)(async()=>{
 const bench=await start();await bench.plan('a','2027-01-11','2027-01-17',[dish('Velouté de potimarron',{kind:'starter',priceCents:850,allergens:['milk','nuts']}),dish('Lieu noir au beurre blanc',{priceCents:1850,allergens:['fish','milk'],desc:'Fenouil confit et pommes vapeur'}),dish('Oranges à la cannelle',{kind:'dessert',priceCents:700,allergens:[]})]);
 console.log(`Banc prêt, données fictives : ${bench.url}?compte=a (a, a2, reception, b)\nMot de passe : ${bench.password}\nCtrl+C pour tout effacer.`);
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await bench.stop();process.exit()});
})().catch(e=>{console.error(e);process.exitCode=1});

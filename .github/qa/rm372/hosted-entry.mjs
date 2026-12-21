// RM372 protected recipe entry point. Local invocation is refused.
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { randomInt, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { rehearse, LAB, SHA } from './hosted-contract.mjs';

const BACKEND='https://lykoybacslvmhtzftqsf.supabase.co';
const QA='https://restomanager-employee-qa-dev.onrender.com';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
let phase='Origine de la recette';
function need(ok){if(!ok) throw new Error(phase);}
const request=(origin,path,opts={},ms=12000)=>fetch(origin+path,{...opts,redirect:'error',signal:AbortSignal.timeout(ms)});
const sessions=[];
try {
  need(process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_REPOSITORY==='DylanL-Dev/RestoManager' &&
    process.env.GITHUB_REF==='refs/heads/alfred/rm-release-04-hosted-dev'&&process.env.GITHUB_EVENT_NAME==='push');
  const mode=process.env.RM372_QA_MODE;
  need(mode==='preflight'||mode==='recipe');
  const root=resolve('candidate');
  phase='Candidat et routage exacts';
  const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  need(git('rev-parse','HEAD')===SHA && git('status','--porcelain','--untracked-files=all')==='');
  const shell=await readFile(resolve(root,'v3-connected.html'),'utf8');
  need(shell.includes('-rec1'));
  const routing=await readFile(resolve(root,'restomanager-env.js'),'utf8');
  const apikey=routing.match(/name:'DEV',url:'https:\/\/lykoybacslvmhtzftqsf\.supabase\.co',publishableKey:'(sb_publishable_[a-zA-Z0-9_-]+)'/)?.[1];
  need(apikey);
  const {createReceptionServerGateway}=await import(pathToFileURL(resolve(root,'ui/reception/server-gateway.mjs')).href);
  phase='Configuration de l’identifiant QA';
  const basic=process.env.RM355_QA_STATION_BASIC??'';
  need(/^qa:[a-f0-9]{64}$/.test(basic));
  phase='Démarrage du poste Render QA';
  let health;
  try { health=await request(QA,'/healthz',{},60000); }
  catch (error) { if(error?.name!=='TimeoutError') throw error; }
  if(!health || [502,503,504].includes(health.status)) health=await request(QA,'/healthz',{},40000);
  need(health.status===200);
  const path='/employee-station.html';
  phase='Refus des accès anonymes au poste QA';
  const deny=await request(QA,path);
  need(deny.status===401 && /^Basic /i.test(deny.headers.get('www-authenticate')??''));
  phase='Accès HTTP Basic au poste QA';
  const allow=await request(QA,path,{headers:{Authorization:'Basic '+Buffer.from(basic).toString('base64')}});
  need(allow.status===200 && allow.headers.get('cache-control')==='no-store');
  // The protected employee station is a guard only, not the source of the Reception shell.
  // The app module used by the recipe is imported only from the exact clean checked-out SHA.
  console.log('Poste protégé vérifié, candidat Réception exact vérifié.');
  async function connect(role,email,password){
    phase='Authentification fictive '+role;
    need(password);
    const login=await request(BACKEND,'/auth/v1/token?grant_type=password',{method:'POST',
      headers:{apikey,'content-type':'application/json'},body:JSON.stringify({email,password})});
    need(login.ok);
    const s=await login.json();
    need(typeof s.access_token==='string');
    const headers={apikey,Authorization:'Bearer '+s.access_token};
    sessions.push(headers);
    need(s.user?.email===email && UUID.test(s.user?.id??''));
    const res=await request(BACKEND,'/rest/v1/staff_profiles?select=role,active,restaurant_id&limit=2&user_id=eq.'+s.user.id,{headers});
    need(res.ok);
    const p=await res.json();
    need(p.length===1 && p[0].role===role && p[0].active===true && p[0].restaurant_id===LAB);
    const rpc=async (name,args={})=>{
      const r=await request(BACKEND,'/rest/v1/rpc/'+name,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(args)});
      const j=await r.json();
      return r.ok?{data:j}:{error:{code:j?.code}};
    };
    const exact=async(table,fields,{name,room,id})=>{
      need(/^RM372QA-[A-Za-z0-9-]{8,64}$/.test(name) && /^98\d{4}$/.test(room));
      const q=new URLSearchParams({select:fields,restaurant_id:'eq.'+LAB,guest_name:'eq.'+name,hotel_room:'eq.'+room,limit:'2'});
      if(id){need(UUID.test(id));q.set('reservation_id','eq.'+id);q.set('event_type','eq.reception_request');}
      const r=await request(BACKEND,'/rest/v1/'+table+'?'+q,{headers});
      need(r.ok);return r.json();
    };
    const managerRpc=async (name,id)=>{
      need(UUID.test(id));
      const {data,error}=await rpc(name,{p_reservation_id:id}); need(!error && data===true);
    };
    return {role,id:s.user.id,active:true,tenant:LAB,rpc,
      rows:filter=>exact('reservations','id,restaurant_id,guest_name,hotel_room,starts_at,party_size,status',filter),
      alerts:filter=>exact('reservation_change_alerts','reservation_id,restaurant_id,guest_name,hotel_room,event_type',filter),
      cancel:id=>managerRpc('cancel_reservation_v3',id),
      remove:id=>managerRpc('delete_cancelled_reservation_v3',id)};
  }
  const restaurant=await connect('fb_admin','qa.restaurant.a@example.com',process.env.RM_QA_RESTAURANT_PASSWORD);
  const reception=await connect('reception','qa.reception@example.com',process.env.RM_QA_RECEPTION_PASSWORD);
  console.log('Deux profils fictifs vérifiés, aucune écriture.');
  if(mode==='recipe') {
    phase='Synchronisation de la fenêtre QA';
    const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',dateStyle:'short'}).format(Date.now()+2*86400000);
    const time='19:00';
    const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',dateStyle:'short',timeStyle:'short'});
    const starts=[17,18].map(h=>Date.parse(date+'T'+h+':00:00Z')).find(t=>formatter.format(t)===date+' '+time);
    need(Number.isFinite(starts));
    const key=randomUUID();
    const fixture={actor:reception.id,key,name:'RM372QA-'+key.slice(0,8),room:String(randomInt(980000,990000)),
      date,time,starts,expires:Date.now()+17*60000};
    const {actor:omitted,...synthetic}=fixture;
    console.log('FENETRE_SYNTHETIQUE_RM372 '+JSON.stringify(synthetic));
    need(reception.id===fixture.actor && /^\d{4}-\d\d-\d\d$/.test(fixture.date) && fixture.expires-Date.now()<=20*60000);
    // Poll only the read-only, scope-limited endpoint. Never send a reservation if it is unavailable.
    let ready=false;
    const stop=Math.min(Date.now()+8*60000,fixture.expires-4*60000);
    while(Date.now()<stop){
      const {data,error}=await reception.rpc('reception_reservations_v1',{p_from:fixture.date,p_days:1});
      if(!error){need(Array.isArray(data)&&data.length===0);ready=true;break;}
      need(error.code==='42501'||error.code==='PGRST202');
      await new Promise(r=>setTimeout(r,5000));
    }
    need(ready);
    phase='Recette Réception';
    const gateway=()=>createReceptionServerGateway({
      rpc:reception.rpc,key:()=>fixture.key,
      parisInstant:(date,time)=>date===fixture.date&&time===fixture.time?fixture.starts:NaN});
    try{
      await rehearse({candidate:SHA,fixture,restaurant,reception,gateway,onPhase:label=>console.log('PASS : '+label)});
    }catch(error){phase=error.message;throw error;}
  }
}catch{console.error('Échec : '+phase+'. Aucun détail sensible journalisé.');process.exitCode=1;}
finally{
  const logouts=await Promise.allSettled(sessions.map(async headers=>{
    if(!(await request(BACKEND,'/auth/v1/logout?scope=local',{headers,method:'POST'})).ok)throw new Error();
  }));
  if(logouts.some(x=>x.status!=='fulfilled')){console.error('Déconnexion QA non confirmée.');process.exitCode=1;}
}

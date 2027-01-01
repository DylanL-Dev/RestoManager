// Hôte synthétique : ouvre une vraie session GoTrue avec le SDK du dépôt, puis branche le module comme le ferait l'application.
import {createClient} from '/vendor/supabase-js.mjs';
import {connectDailyMenuHost} from '/ui/daily-menu/daily-menu-host.mjs';
const config=await (await fetch('/config.json')).json(),query=new URLSearchParams(location.search);
const client=createClient(location.origin,config.key,{auth:{persistSession:true,storageKey:'banc-session'}});
document.documentElement.dataset.theme=query.get('theme')||'light';
const $=id=>document.getElementById(id);$('benchUser').value=query.get('compte')||'a';
// Même contrat que v3-connected-auth.js (relu, jamais modifié) : profil lu une fois à l'ouverture, contexte figé, gardé tel quel
// au renouvellement du jeton, effacé seulement si la session se ferme ou change de personne. tests/rm-daily-menu-ui.test.cjs surveille l'original.
const setContext=context=>{window.RestoNotificationContext=context;window.dispatchEvent(new Event('restomanager:notification-context'))};
async function enter(user){
 const {data:profile}=await client.from('staff_profiles').select('restaurant_id,role').eq('user_id',user.id).maybeSingle();
 setContext(Object.freeze({userId:user.id,restaurantId:profile?.restaurant_id,role:query.get('role')||profile?.role}));
 client.auth.onAuthStateChange((event,session)=>{
  if(event==='SIGNED_OUT'||session?.user&&session.user.id!==user.id)setContext(null);
  else if(event==='TOKEN_REFRESHED')window.benchHost?.recheck?.();
 });
 window.benchHost=connectDailyMenuHost({source:window,root:$('administrationScreen'),rpc:(name,args)=>client.rpc(name,args),identity:{userId:user.id,restaurantId:profile?.restaurant_id},enabled:query.get('actif')!=='non',publicPage:query.get('public')!=='non'});
 document.body.classList.add('benchIn');const d=$('manageDailyMenu');if(d&&query.get('replie')!=='oui')d.open=true;document.body.dataset.ready='oui';
}
window.benchClient=client;
const {data}=await client.auth.getSession();if(data.session)await enter(data.session.user);
$('benchLogin').addEventListener('submit',async event=>{event.preventDefault();const r=await client.auth.signInWithPassword({email:$('benchUser').value+'@synthetic.example.org',password:$('benchPass').value});if(r.error)$('benchState').textContent='Refusé';else await enter(r.data.user)});
document.body.dataset.loaded='oui';

import {managerAfterLoginPath} from './ui/employee/rm-employee-navigation.mjs?v=rm366-nav1';
import {supabaseEnvironment} from './restomanager-env.js?v=20261109-twins1';
import { createClient } from './vendor/supabase-js.mjs?v=20261125-rmsec03';
// GitHub Pages may retain a stale browser-wide Supabase auth lock from an old PWA.
// Isolate its session from the legacy default key; Render keeps its working key.
const githubPages=location.hostname.endsWith('.github.io');
const authOptions=githubPages?{auth:{storageKey:'restomanager-ghpages-auth-v2',persistSession:true,autoRefreshToken:true}}:undefined;
const client=createClient(supabaseEnvironment.url,supabaseEnvironment.publishableKey,authOptions);
// Public aliases only; staff credentials are validated by Supabase Auth.
const accounts=Object.freeze({
 'reception':{email:'reception@accounts.restomanager.example.com',role:'reception'},
 'admin-fb':{email:'admin-fb@accounts.restomanager.example.com',role:'fb_admin'}
});
const staffRoles=Object.freeze(['reception','fb_admin']);
const form=document.getElementById('login');
const button=document.getElementById('submit');
const message=document.getElementById('message');
const usernameInput=document.getElementById('username');
const passwordInput=document.getElementById('password');
let submitting=false;
let stage='préparation';
const setStage=(name,description)=>{stage=name;message.textContent=description;};
const timeoutError=()=>Object.assign(new Error('Le service de connexion ne répond pas.'),{code:'AUTH_TIMEOUT'});
function withTimeout(promise,ms=15000){
 let timer;
 return Promise.race([
  Promise.resolve(promise),
  new Promise((_,reject)=>{timer=setTimeout(()=>reject(timeoutError()),ms);})
 ]).finally(()=>clearTimeout(timer));
}
function showError(error){
 const detail=' (étape : '+stage+')';
 if(error?.code==='AUTH_TIMEOUT'||error?.name==='AbortError'||error?.message?.includes('fetch')){
  message.textContent='Connexion interrompue'+detail+'. Vous pouvez réessayer. Si le problème revient, indiquez cette étape au support.';
 }else if(error?.message==='Unknown username'){
  message.textContent='Identifiant non reconnu.';
 }else{
  message.textContent='Connexion impossible'+detail+'. Vérifiez vos identifiants ou contactez votre administrateur.';
 }
}
form.addEventListener('submit',async event=>{
 event.preventDefault();
 if(submitting)return;
 submitting=true;
 button.disabled=true;
 setStage('authentification','Étape 1/2 · Vérification des identifiants…');
 const input=usernameInput.value.trim().toLowerCase();
  const registered=Object.hasOwn(accounts,input)?accounts[input]:null;
  // Use the authenticated staff profile's role for DEV email sign-in.
  const isDev=supabaseEnvironment.name==='DEV';
  const staffEmail=isDev && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input);
  const email=registered?.email||(staffEmail?input:null);
 try{
  if(!email)throw new Error('Unknown username');
  // signInWithPassword already returns the authenticated user.
  // Avoid a second /user request that can stall on browser session locks.
  const {data:authData,error}=await withTimeout(client.auth.signInWithPassword({email,password:passwordInput.value}));
  if(error)throw error;
  const user=authData?.user;
  if(!user||!authData?.session)throw new Error('Invalid session');
  setStage('autorisation','Étape 2/2 · Vérification des droits d’accès…');
  const {data,error:profileError}=await withTimeout(client.from('staff_profiles').select('role,display_name,active').eq('user_id',user.id).single());
  if(profileError||!data?.active||!staffRoles.includes(data.role)||(registered&&data.role!==registered.role)){
   message.textContent='Compte non autorisé. Contactez votre administrateur.';
   // Only revoke a validated but unauthorized account, without hanging the UI.
   void withTimeout(client.auth.signOut(),5000).catch(()=>{});
   return;
  }
  window.location.assign(managerAfterLoginPath(window.location,data.role));
 }catch(error){
  showError(error);
 }finally{
  submitting=false;
  button.disabled=false;
 }
});
// Do not race an existing-session redirect against a manual login attempt.
async function resumeExistingSession(){
 try{
  const {data:{session},error:sessionError}=await withTimeout(client.auth.getSession(),7000);
  if(submitting||sessionError||!session?.user)return;
  const {data:profile,error:profileError}=await withTimeout(client.from('staff_profiles').select('role,active').eq('user_id',session.user.id).single(),7000);
  if(submitting)return;
  if(!profileError&&profile?.active&&staffRoles.includes(profile.role)){
   window.location.replace(managerAfterLoginPath(window.location,profile.role));
  }
 }catch{
  // Keep login available when stored session cannot be checked.
 }
}
// Avoid an automatic getSession lock competing with a manual sign-in on GitHub Pages.
if(!githubPages)void resumeExistingSession();

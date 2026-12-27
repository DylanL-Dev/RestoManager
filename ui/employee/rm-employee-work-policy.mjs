// Manager controls for the optional rank policy. Display only verified server values.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const RANK=/^[a-z0-9_-]{1,64}$/i;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function serviceAddress(day,key){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day??'')||!['lunch','dinner'].includes(key))return null;
 const n=Date.parse(day+'T12:00:00Z');
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===day?day+':'+key:null;
}
export function readWorkPolicy(value,sourceProfiles){
 if(value?.ok!==true||![null,1].includes(value.workPolicy)||typeof value.ranksEnabled!=='boolean'||!Array.isArray(value.profiles)||!Array.isArray(sourceProfiles))return null;
 const allowed=new Set(sourceProfiles.map(x=>x.id)),profiles=new Map();
 if(allowed.size!==sourceProfiles.length||value.profiles.length!==allowed.size)return null;
 for(const p of value.profiles){
  if(typeof p?.id!=='string'||!UUID.test(p.id)||!allowed.has(p.id)||profiles.has(p.id)||typeof p.workWithoutRank!=='boolean'||typeof p.allergiesAllowed!=='boolean')return null;
  let reinforcement=null;
  if(p.reinforcement!==null){
   const f=p.reinforcement,address=serviceAddress(f?.day,f?.key);
   if(!address||typeof f?.rankId!=='string'||!RANK.test(f.rankId)||typeof f.until!=='string'||!Number.isFinite(Date.parse(f.until)))return null;
   reinforcement=Object.freeze({...f,address});
  }
  profiles.set(p.id,Object.freeze({workWithoutRank:p.workWithoutRank,allergiesAllowed:p.allergiesAllowed,reinforcement}));
 }
 if(value.workPolicy===null&&(!value.ranksEnabled||[...profiles.values()].some(p=>p.workWithoutRank||p.allergiesAllowed||p.reinforcement)))return null;
 return Object.freeze({version:value.workPolicy,ranksEnabled:value.ranksEnabled,profiles});
}
export function buildWorkPolicyCommand(operation,fields,context){
 const {policy,profiles,assignment,current}=context??{};
 if(!policy)return null;
 if(operation==='work-policy-set-ranks')return ['on','off'].includes(fields.mode)?{settings:{ranksEnabled:fields.mode==='on'}}:null;
 if(policy.version!==1)return null;
 const p=profiles?.find(x=>x.id===fields.id);
 if(!p||!policy.profiles.has(p.id)||!['server','host'].includes(p.role))return null;
 const id=p.id;
 if(operation==='work-policy-set-permissions'){
  if(![undefined,'yes'].includes(fields.work)||![undefined,'yes'].includes(fields.allergies)||(p.role==='host'&&fields.work==='yes'))return null;
  return {id,settings:{workWithoutRank:fields.work==='yes',allergiesAllowed:fields.allergies==='yes'}};
 }
 if(operation==='work-policy-clear-reinforcement')return p.role==='server'?{id,settings:{}}:null;
 if(operation==='work-policy-set-reinforcement'&&p.role==='server'&&policy.ranksEnabled&&current===true&&assignment?.address&&
  assignment.ranks?.some(r=>r.id===fields.rank)&&['15','30','60','120'].includes(fields.minutes)){
  return {id,settings:{rankId:fields.rank,service:assignment.address,minutes:Number(fields.minutes)}};
 }
 return null;
}
export function workPolicyPersisted(operation,command,policy){
 if(policy?.version!==1||!command)return false;
 const s=command.settings;
 if(operation==='work-policy-set-ranks')return policy.ranksEnabled===s.ranksEnabled;
 const p=policy.profiles.get(command.id);
 if(!p)return false;
 if(operation==='work-policy-set-permissions')return p.workWithoutRank===s.workWithoutRank&&p.allergiesAllowed===s.allergiesAllowed;
 if(operation==='work-policy-clear-reinforcement')return p.reinforcement===null;
 if(operation==='work-policy-set-reinforcement')return p.reinforcement?.address===s.service&&p.reinforcement.rankId===s.rankId;
 return false;
}
export function renderWorkPolicyChoice(policy){
 if(!policy)return '';
 return `<form class="rmtm-create" data-employee-operation="work-policy-set-ranks">
  <label>Organisation par rangs <select name="mode"><option value="on" ${policy.ranksEnabled?'selected':''}>Rangs activés</option><option value="off" ${!policy.ranksEnabled?'selected':''}>Rangs désactivés</option></select></label>
  <p class="rmtm-help">Avec les rangs, chaque serveur intervient sur son rang. Sans rangs, seuls les serveurs habilités travaillent sur tout le service. Aucun droit administratif n’est donné.${policy.version===null?' Enregistrez pour configurer les autorisations explicites.':''}</p>
  <button type="submit" class="rmemp-btn">Enregistrer l’organisation</button></form>`;
}
export function renderWorkProfile(policy,profile,assignment,current){
 const p=policy?.version===1&&policy.profiles.get(profile.id);
 if(!p)return '';
 const server=profile.role==='server';
 const rankOptions=assignment?.ranks?.map(r=>`<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')??'';
 const reinforcement=p.reinforcement?`<p class="rmtm-help">Renfort jusqu’à ${esc(new Date(p.reinforcement.until).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))}. <span>Le rang habituel reprend ensuite.</span></p><form class="rmtm-inline" data-id="${esc(profile.id)}" data-employee-operation="work-policy-clear-reinforcement"><button class="rmemp-btn" type="submit">Terminer le renfort</button></form>`:'';
 return `<form class="rmtm-create" data-id="${esc(profile.id)}" data-employee-operation="work-policy-set-permissions">
   ${server?`<label><input type="checkbox" name="work" value="yes" ${p.workWithoutRank?'checked':''}> Autoriser tout le service lorsque les rangs sont désactivés</label>`:''}
   <label><input type="checkbox" name="allergies" value="yes" ${p.allergiesAllowed?'checked':''}> Autoriser l’accès aux allergies dans son périmètre</label>
   <button class="rmemp-btn" type="submit">Enregistrer les autorisations</button></form>
   ${server&&policy.ranksEnabled&&current&&assignment?.address&&rankOptions?`<form class="rmtm-create" data-id="${esc(profile.id)}" data-employee-operation="work-policy-set-reinforcement">
   <label>Rang de renfort <select name="rank">${rankOptions}</select></label>
   <label>Durée maximale <select name="minutes"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">1 heure</option><option value="120">2 heures</option></select></label>
   <p class="rmtm-help">Le renfort prend fin automatiquement à l’échéance ou à la fin du service, selon la première limite atteinte.</p>
   <button class="rmemp-btn" type="submit">Attribuer le renfort temporaire</button></form>`:''}${server?reinforcement:''}`;
}

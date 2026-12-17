'use strict';
/* RM-OPS ENGINE — placement, permutation et états de table.
 * Fonctions pures : aucune écriture, aucun réseau, aucun changement de statut.
 * Le serveur (apply_smart_placement_v3 / change_reservation_status_v3) reste
 * l'autorité finale ; ce moteur ne fait que préparer une proposition sûre et
 * expliquer un refus. Contrat publié dans GitHub #265.
 *
 * Règles alignées sur le serveur DEV :
 *  - un client `seated` bloque sa table quelle que soit la date (aucune libération déduite) ;
 *  - seules les réservations `reserved` / `confirmed` / `late` sur une table unique peuvent être déplacées ;
 *  - `arrived`, fusions et passages ne sont jamais déplacés automatiquement ;
 *  - au plus 8 réservations modifiées, cible comprise (limite de la RPC).
 */
(function(root){
 const reservationsApi=typeof module==='object'&&module.exports?require('./reservation-engine.js'):root.ReservationEngine;
 const BLOCKING=new Set(['reserved','confirmed','late','arrived','seated']);
 const MOVABLE=new Set(['reserved','confirmed','late']);
 const SEATABLE=new Set(['reserved','confirmed','late','arrived']);
 const MAX_CHANGES=8; // cible comprise, comme la RPC
 const SERVICE_WINDOW=360; // minutes : au-delà, la réservation n'appartient pas au service en cours
 const displayName=r=>r.hotelRoom?'Ch. '+r.hotelRoom:String(r.client||'Client');
 const MESSAGES={
  NOT_FOUND:'Réservation introuvable ou déjà terminée.',
  ALREADY_SEATED:'Client déjà installé : déplacement interdit dans ce parcours.',
  INVALID_INPUT:'Table inconnue, inactive ou demande invalide.',
  CAPACITY:'Capacité de la table incompatible avec le nombre de couverts.',
  PROMISED_TABLE:'Cette réservation conserve sa table promise.',
  TARGET_HELD:'Table momentanément gardée par un autre collaborateur.',
  TARGET_OCCUPIED:'Table occupée par un client installé. Confirmez d’abord son départ.',
  FUSION_UNSUPPORTED:'Fusion de tables : réorganisation automatique non disponible, utilisez le mode complet.',
  ROOM_CHANGE_REQUIRED:'La seule solution déplace un client dans une autre salle.',
  NO_SAFE_PLAN:'Aucune réorganisation sûre pour les réservations concernées.',
  PARTY_SIZE_CHANGED:'Le nombre de couverts diffère de la réservation : modifiez-la d’abord.',
  OUT_OF_SERVICE:'Réservation d’un autre service ou d’une autre date : vérifiez le dossier.'
 };
 const fail=(code,detail={})=>({ok:false,code,message:MESSAGES[code]||code,reason:MESSAGES[code]||code,detail,changes:[]});

 // Intervalle absolu en minutes : gère les services qui passent minuit.
 function interval(r){
  const start=reservationsApi.scheduledStart(r)/60000;
  return [start,start+Math.max(1,Number(r.duration)||90)];
 }
 const walkInSpan=(now,duration)=>[now/60000,now/60000+Math.max(1,Number(duration)||90)];
 const overlaps=(a,b)=>Number.isFinite(a[0])&&Number.isFinite(b[0])&&a[0]<b[1]&&b[0]<a[1];

 function normalize(list){
  return (list||[]).filter(r=>r&&BLOCKING.has(r.status)).map(r=>({...r,id:String(r.id),guests:Math.max(1,Number(r.guests)||1),tables:[...new Set((r.tables||[]).map(Number).filter(Number.isInteger))]}));
 }
 // A booking without an assigned table prevents a reliable direct passage decision.
 const unassignedOverlaps=(rows,span)=>rows.some(row=>!row.tables.length&&(row.status==='seated'||overlaps(interval(row),span)));
 function planIndex(tablePlan){
  const plan=(tablePlan||[]).filter(t=>t&&t.active!==false&&Number(t.capacity)>0).map(t=>({...t,number:Number(t.number),capacity:Number(t.capacity),capacityMin:Number(t.capacityMin||1),roomId:t.roomId==null?'main':String(t.roomId)}));
  return {plan,byNum:new Map(plan.map(t=>[t.number,t]))};
 }
 const fits=(t,guests)=>!!t&&t.capacity>=guests&&t.capacityMin<=guests;
 function holdOn(holds,num,span,now){
  return (holds||[]).find(h=>Number(h.number)===num&&Number(h.expiry)>now&&overlaps(span,[h.start/60000,h.end/60000]))||null;
 }
 // Empreinte stable de l'état utilisé par une simulation (détection STALE).
 function fingerprint(parts){
  const text=JSON.stringify(parts);let h=0x811c9dc5;
  for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}
  return h.toString(16).padStart(8,'0');
 }
 const roomOf=(byNum,num)=>byNum.get(Number(num))?.roomId??null;
 const groupCapacity=(numbers,byNum)=>numbers.reduce((sum,n)=>sum+byNum.get(n).capacity,0);

 function validFusion(numbers,byNum,links){
  if(numbers.length<2||numbers.length>4||numbers.some(n=>!byNum.has(n)||roomOf(byNum,n)!==roomOf(byNum,numbers[0])))return false;
  const reached=new Set([numbers[0]]);
  for(let i=1;i<numbers.length;i++)for(const [a,b] of links){
   if(reached.has(a)&&numbers.includes(b))reached.add(b);
   if(reached.has(b)&&numbers.includes(a))reached.add(a);
  }
  return reached.size===numbers.length;
 }

 /* Cœur : calcule la réorganisation nécessaire pour installer `reservationId` sur `targetTables`. */
 function preview(input){
  const {mode='seat',reservationId,targetTables,holds=[],fusionLinks,allowRoomChange=false,guests,duration=90,now=Date.now(),budget=4000,maxDepth=MAX_CHANGES,explainRoomChange=true,enforceService=true,directOnly=false}=input||{};
  const walk=mode==='walk-in',seat=mode==='seat',preparing=mode==='reassign';
  if(!walk&&!seat&&!preparing)return fail('INVALID_INPUT');
  if(walk&&(!Number.isInteger(guests)||guests<1))return fail('INVALID_INPUT');
  const all=normalize(input?.reservations);
  const {plan,byNum}=planIndex(input?.tablePlan);
  const target=walk?{id:null,guests,tables:[]}:all.find(r=>r.id===String(reservationId));
  if(!target){
   const raw=(input?.reservations||[]).find(r=>r&&String(r.id)===String(reservationId));
   return fail(raw&&raw.status==='seated'?'ALREADY_SEATED':'NOT_FOUND');
  }
  if(target.status==='seated')return fail('ALREADY_SEATED');
  if(!walk&&!(preparing?MOVABLE:SEATABLE).has(target.status))return fail('NOT_FOUND');
  if(target.walkIn)return fail('INVALID_INPUT',{reason:'walk-in'});
  if(guests!=null&&Number(guests)!==target.guests)return fail('PARTY_SIZE_CHANGED',{booked:target.guests,requested:Number(guests)});
  const wanted=[...new Set((Array.isArray(targetTables)?targetTables:[targetTables]).map(Number))];
  if(!wanted.length||wanted.some(n=>!Number.isInteger(n)))return fail('INVALID_INPUT');
  const sameSet=wanted.length===target.tables.length&&wanted.every(n=>target.tables.includes(n));
  const capacityRevisable=!walk&&target.capacityRevisable===true;
  const firstAssignment=!walk&&(capacityRevisable||target.tables.length===0);
  if(target.capacityPromised&&!sameSet)return fail('PROMISED_TABLE');
  if(firstAssignment&&!seat)return fail('INVALID_INPUT');
  if(!walk&&wanted.length!==1&&!sameSet&&(!capacityRevisable||!fusionLinks||wanted.length>3))return fail('FUSION_UNSUPPORTED',{reason:'target-tables'});
  if(!walk&&target.tables.length>1&&!sameSet&&!capacityRevisable)return fail('FUSION_UNSUPPORTED',{reason:'target-is-fusion'});
  for(const n of wanted)if(!byNum.has(n))return fail('INVALID_INPUT',{table:n});
  if((walk||fusionLinks)&&wanted.length>1&&!validFusion(wanted,byNum,fusionLinks||[]))return fail('FUSION_UNSUPPORTED');
  const capacity=groupCapacity(wanted,byNum);
  if(capacity<target.guests||(wanted.length===1&&byNum.get(wanted[0]).capacityMin>target.guests))return fail('CAPACITY',{table:wanted[0],capacity});
  // Installer maintenant occupe la table dès maintenant : en cas d'installation anticipée ou
  // tardive, l'intervalle réel part de l'heure actuelle (fenêtre de 12 h autour du créneau).
  const nowMin=now/60000,planned=walk?walkInSpan(now,duration):interval(target);
  if(walk&&!Number.isFinite(nowMin))return fail('INVALID_INPUT');
  // Réservation d'un autre service ou d'une autre date (recherche élargie) : jamais installée par erreur.
  if(enforceService&&Number.isFinite(nowMin)&&Number.isFinite(planned[0])&&Math.abs(nowMin-planned[0])>SERVICE_WINDOW)return fail('OUT_OF_SERVICE',{plannedAt:target.date+' '+target.time});
  const span=seat&&Number.isFinite(nowMin)&&Math.abs(nowMin-planned[0])<=720
   ?[Math.min(planned[0],nowMin),Math.max(planned[0],nowMin)+(planned[1]-planned[0])]:planned;
  for(const n of wanted){
   const h=holdOn(holds,n,span,now);
   if(h&&(!sameSet||fusionLinks))return fail('TARGET_HELD',{table:n,team:h.team||null});
  }
  // Un client installé bloque sa table quelle que soit la date (comme le serveur).
  const seated=all.find(r=>r.id!==target.id&&r.status==='seated'&&r.tables.some(n=>wanted.includes(n)));
  if(seated)return fail('TARGET_OCCUPIED',{table:seated.tables.find(n=>wanted.includes(n)),client:seated.client,seatedAt:seated.seatedAt||null,since:seated.date!==target.date?'previous-date':'same-date'});
  const occupying=(r,num,s)=>r.tables.includes(num)&&(r.status==='seated'||overlaps(interval(r),s));
  // Toute donnée qui peut changer la décision : statut, tables, couverts, horaire, durée, version.
  const sig=r=>[r.id,r.status,r.tables,r.guests,r.date,r.time,r.startsAt||null,Number(r.duration)||90,r.editVersion||null];
  const fp=()=>fingerprint([mode,sig(target),wanted,
   ...all.filter(r=>r.id!==target.id&&r.tables.some(n=>wanted.includes(n)||target.tables.includes(n))).map(sig).sort()]);
  const warnings=[];
  const minutesEarly=Math.ceil(planned[0]-nowMin);
  if(seat&&minutesEarly>30)warnings.push({code:'EARLY_SEATING',minutesEarly,message:'Installation '+minutesEarly+' min avant l’heure prévue.'});
  const targetRoomChange=!capacityRevisable&&target.tables.length===1&&wanted.length===1&&roomOf(byNum,target.tables[0])!==roomOf(byNum,wanted[0]);
  if(targetRoomChange)warnings.push({code:'ROOM_CHANGE',ids:[target.id],message:'Changement de salle pour '+displayName(target)+'.'});
  const base={ok:true,mode,reservationId:target.id,client:target.client,label:displayName(target),guests:target.guests,targetTables:wanted,from:target.tables.slice(),targetRoomChange,requiresConfirmation:true,
   notice:'Simulation uniquement : les tables réelles peuvent avoir changé depuis la synchronisation.'};
  if(sameSet&&!capacityRevisable){
   const blocker=all.find(r=>r.id!==target.id&&wanted.some(n=>occupying(r,n,span)));
   if(blocker)return fail('NO_SAFE_PLAN',{blocking:blocker.id});
   return {...base,kind:'direct',changes:[],warnings,fingerprint:fp()};
  }
  const displaced=all.filter(r=>r.id!==target.id&&wanted.some(n=>occupying(r,n,span)));
  const blockerDetail=row=>({blocking:row.id,plannedAt:row.time,future:interval(row)[0]>nowMin});
  if(firstAssignment){
   if(displaced.length)return fail('NO_SAFE_PLAN',blockerDetail(displaced[0]));
   if(capacityRevisable&&unassignedOverlaps(all.filter(row=>row.id!==target.id),span))return fail('NO_SAFE_PLAN',{reason:'unassigned'});
   return {...base,kind:'direct',firstAssignment:true,changes:[],warnings,fingerprint:fp()};
  }
  if(walk&&directOnly&&unassignedOverlaps(all,span))return fail('NO_SAFE_PLAN',{reason:'unassigned'});
  const fused=displaced.find(r=>r.tables.length!==1||r.walkIn);
  if(fused)return fail('FUSION_UNSUPPORTED',{reason:'displaced-is-fusion',...blockerDetail(fused)});
  if(walk&&directOnly&&displaced.length)return fail('NO_SAFE_PLAN',blockerDetail(displaced[0]));
  const protectedBooking=displaced.find(r=>r.capacityRevisable||r.capacityPromised||!MOVABLE.has(r.status));
  if(protectedBooking)return fail('NO_SAFE_PLAN',{reason:'protected',...blockerDetail(protectedBooking)});
  if(!displaced.length)return {...base,kind:'direct',changes:[],warnings,fingerprint:fp()};

  const byId=new Map(all.map(r=>[r.id,r]));
  byId.set(target.id,target);
  const spans=new Map(all.map(r=>[r.id,r.id===target.id?span:interval(r)]));
  spans.set(target.id,span);
  const solve=roomChangeAllowed=>{
   const assignment=new Map(all.map(r=>[r.id,r.tables.slice()]));
   assignment.set(target.id,wanted);
   // Index table -> réservations affectées (mis à jour pendant la recherche).
   const atTable=new Map();
   for(const [id,tables] of assignment)for(const n of tables){if(!atTable.has(n))atTable.set(n,new Set());atTable.get(n).add(id)}
   const move=(id,from,to)=>{atTable.get(from)?.delete(id);if(!atTable.has(to))atTable.set(to,new Set());atTable.get(to).add(id);assignment.set(id,[to])};
   const changed=new Set([target.id]);
   const work=new Set(displaced.map(r=>r.id));
   const visited=new Set();
   let steps=0; // borne de calcul : une proposition doit rester instantanée au pupitre
   const occupantsAt=(r,num)=>[...(atTable.get(num)||[])].filter(id=>id!==r.id).map(id=>byId.get(id)).filter(o=>o.status==='seated'||overlaps(spans.get(o.id),spans.get(r.id)));
   const orders=new Map();
   const order=r=>{
    if(orders.has(r.id))return orders.get(r.id);
    const home=roomOf(byNum,r.tables[0]);
    const list=plan.filter(t=>fits(t,r.guests)&&t.number!==r.tables[0]&&!wanted.includes(t.number)&&(roomChangeAllowed||t.roomId===home))
     .sort((a,b)=>(b.number===target.tables[0])-(a.number===target.tables[0])||(a.roomId===home?0:1)-(b.roomId===home?0:1)||a.capacity-b.capacity||a.number-b.number);
    orders.set(r.id,list);return list;
   };
   const step=depth=>{
    if(!work.size)return true;
    if(depth>=maxDepth||changed.size>=MAX_CHANGES)return false;
    const id=[...work].sort((a,b)=>byId.get(b).guests-byId.get(a).guests||a.localeCompare(b))[0];
    const r=byId.get(id),home=assignment.get(id)[0];
    work.delete(id);
    // Keep the existing room and capacity order for ties. Try free destinations
    // before growing the chain so a walk-in rarely requires extra moves.
    const destinations=walk?order(r).map(table=>({table,collisions:occupantsAt(r,table.number).length}))
     .sort((a,b)=>a.collisions-b.collisions).map(entry=>entry.table):order(r);
    for(const t of destinations){
     if(++steps>budget)break;
     if(holdOn(holds,t.number,spans.get(id),now))continue;
     const collide=occupantsAt(r,t.number);
     if(collide.some(o=>o.id===target.id||o.status==='seated'||o.walkIn||o.capacityRevisable||o.capacityPromised||!MOVABLE.has(o.status)||(assignment.get(o.id)||[]).length!==1||changed.has(o.id)))continue;
     if(changed.size+1+collide.length>MAX_CHANGES)continue;
     if(depth+1>=maxDepth&&collide.length)continue;
     const key=JSON.stringify([id,t.number,[...work].sort(),[...changed].sort().map(id=>[id,assignment.get(id)])]);
     if(visited.has(key))continue;visited.add(key);
     const prevWork=new Set(work);
     move(id,home,t.number);changed.add(id);
     collide.forEach(o=>work.add(o.id));
     if(step(depth+1))return true;
     move(id,t.number,home);changed.delete(id);
     work.clear();prevWork.forEach(x=>work.add(x));
    }
    work.add(id);
    return false;
   };
   if(!step(0))return null;
   return [...changed].filter(id=>id!==target.id).map(id=>{
    const r=byId.get(id),to=assignment.get(id);
    const fromRoom=roomOf(byNum,r.tables[0]),toRoom=roomOf(byNum,to[0]);
    return {id,client:r.client,label:displayName(r),hotelRoom:r.hotelRoom||'',guests:r.guests,status:r.status,editVersion:r.editVersion||null,from:r.tables.slice(),to:to.slice(),fromRoom,toRoom,roomChange:fromRoom!==toRoom};
   });
  };
  let changes=solve(false);
  if(!changes){
   if(!allowRoomChange&&!explainRoomChange)return fail('NO_SAFE_PLAN');
   const withRoom=solve(true);
   if(!withRoom)return fail('NO_SAFE_PLAN',blockerDetail(displaced[0]));
   if(!allowRoomChange)return fail('ROOM_CHANGE_REQUIRED',{changes:withRoom});
   changes=withRoom;
  }
  if(changes.some(c=>c.roomChange))warnings.push({code:'ROOM_CHANGE',ids:changes.filter(c=>c.roomChange).map(c=>c.id),message:'Changement de salle pour '+changes.filter(c=>c.roomChange).map(c=>c.label).join(', ')+'.'});
  const kind=!walk&&changes.length===1&&changes[0].to[0]===target.tables[0]&&changes[0].from[0]===wanted[0]?'swap':'chain';
  return {...base,kind,changes,warnings,fingerprint:fp()};
 }

 /* Deux (ou `limit`) choix ordonnés pour l'accueil : prévue, directe, échange simple, chaîne. */
 function suggest(input){
  const {reservationId,limit=2,roomId=null}=input||{};
  const all=normalize(input?.reservations);
  const target=all.find(r=>r.id===String(reservationId));
  if(!target)return fail(((input?.reservations||[]).find(r=>r&&String(r.id)===String(reservationId))||{}).status==='seated'?'ALREADY_SEATED':'NOT_FOUND');
  const {plan,byNum}=planIndex(input?.tablePlan);
  const home=target.tables.length===1?roomOf(byNum,target.tables[0]):null;
  const guard=preview({...input,targetTables:target.tables.length?target.tables:[plan[0]?.number]});
  if(!guard.ok&&['OUT_OF_SERVICE','ALREADY_SEATED','NOT_FOUND','PARTY_SIZE_CHANGED'].includes(guard.code))return guard;
  const rank={planned:0,direct:1,swap:2,chain:3};
  const choices=[];
  if(target.tables.length){
   const p=preview({...input,targetTables:target.tables});
   if(p.ok&&(!roomId||roomOf(byNum,target.tables[0])===roomId))choices.push({...p,kind:'planned',label:'Prévue'});
  }
  const want=Math.max(1,Number(limit)||2);
  const candidates=plan.filter(t=>(!roomId||t.roomId===roomId)&&fits(t,target.guests)&&!(target.tables.length===1&&t.number===target.tables[0]));
  const tried=new Set();
  // 1er passage : installations directes et échanges simples (coût faible) ; 2e : chaînes si nécessaire.
  for(const pass of [{maxDepth:1,budget:60},{maxDepth:MAX_CHANGES,budget:300}]){
   if(pass.maxDepth>1&&choices.length>=want+1)break;
   for(const t of candidates){
    if(tried.has(t.number))continue;
    const p=preview({...input,targetTables:[t.number],allowRoomChange:false,explainRoomChange:false,...pass});
    if(!p.ok){if(!['NO_SAFE_PLAN'].includes(p.code))tried.add(t.number);continue}
    tried.add(t.number);
    const swapWith=p.kind==='swap'?p.changes[0]:null;
    choices.push({...p,label:p.kind==='direct'?'Sans réservation sur ce créneau':swapWith?'Échange avec '+swapWith.client:p.changes.length+' déplacements',sameRoom:t.roomId===home,waste:t.capacity-target.guests});
   }
  }
  choices.sort((a,b)=>rank[a.kind]-rank[b.kind]||(b.sameRoom?1:0)-(a.sameRoom?1:0)||(a.waste||0)-(b.waste||0)||a.targetTables[0]-b.targetTables[0]);
  return {ok:true,reservationId:target.id,choices:choices.slice(0,want),total:choices.length};
 }

 /* État honnête de chaque table pour l'affichage (aucune déduction de départ). */
 function tableStates(input){
  const {now=Date.now(),overdueGraceMinutes=15,unknownAfterMinutes=20,date}=input||{};
  const all=normalize(input?.reservations);
  const {plan}=planIndex(input?.tablePlan);
  const nowMin=now/60000;
  return plan.map(t=>{
   const seated=all.filter(r=>r.status==='seated'&&r.tables.includes(t.number));
   if(seated.length){
    const r=seated[0],start=Number.isFinite(Date.parse(r.seatedAt))?Date.parse(r.seatedAt)/60000:interval(r)[0];
    const end=start+Math.max(1,Number(r.duration)||90);
    return {number:t.number,roomId:t.roomId,state:nowMin>end+overdueGraceMinutes?'overdue':'seated',reservationId:r.id,client:r.client,since:r.seatedAt||null,previousDate:!!date&&r.date!==date,overdueMinutes:Math.max(0,nowMin-end)};
   }
   const upcoming=all.filter(r=>r.status!=='seated'&&r.tables.includes(t.number)&&(!date||r.date<=date)&&interval(r)[1]>nowMin).sort((a,b)=>interval(a)[0]-interval(b)[0]);
   const next=upcoming[0];
   if(next&&nowMin>interval(next)[0]+unknownAfterMinutes)return {number:t.number,roomId:t.roomId,state:'unknown',reservationId:next.id,client:next.client,plannedAt:next.time,lateMinutes:nowMin-interval(next)[0]};
   if(next)return {number:t.number,roomId:t.roomId,state:'planned',reservationId:next.id,client:next.client,plannedAt:next.time,startsInMinutes:interval(next)[0]-nowMin};
   return {number:t.number,roomId:t.roomId,state:'none'}; // « Aucun client enregistré », jamais « libre »
  });
 }

 /* Tables proposables pour un passage maintenant : même règle que la RPC install_walkin_group_v3
  * (aucun installé, aucune réservation sur [maintenant, maintenant + durée], aucun maintien actif). */
 function availableWalkInTables(input){
  const {duration=90,holds=[],now=Date.now(),excludeId,window,protectUnassigned=false}=input||{};
  const all=normalize(input?.reservations);
  const {plan}=planIndex(input?.tablePlan);
  const start=now/60000;
  if(!Number.isFinite(start))return [];
  const span=window??walkInSpan(now,duration);
  if(protectUnassigned&&unassignedOverlaps(all,span))return null;
  const unavailable=new Set(all.filter(r=>r.id!==excludeId&&(r.status==='seated'||overlaps(interval(r),span))).flatMap(r=>r.tables));
  for(const h of holds){
   if(Number(h.expiry)>now&&overlaps(span,[h.start/60000,h.end/60000]))unavailable.add(Number(h.number));
  }
  return plan.filter(t=>!unavailable.has(t.number));
 }
 function walkInTables(input){
  const n=Number(input?.guests);
  if(!Number.isInteger(n)||n<1)return [];
  return (availableWalkInTables(input)??[]).filter(t=>fits(t,n)).sort((a,b)=>a.capacity-b.capacity||a.number-b.number)
   .map(t=>({number:t.number,capacity:t.capacity,roomId:t.roomId}));
 }
 function walkInGroups(input){
  const guests=Number(input?.guests);
  if(!Number.isInteger(guests)||guests<1)return [];
  const tables=availableWalkInTables(input);
  return tables===null?null:fusionGroups(tables,input.fusionLinks,guests);
 }
 function fusionGroups(tables,links,guests){
  const available=[...tables].sort((a,b)=>a.number-b.number);
  const byNum=new Map(available.map(t=>[t.number,t]));
  const neighbours=new Map(available.map(t=>[t.number,new Set()]));
  for(const [a,b] of links||[]){
   if(a===b||!byNum.has(a)||!byNum.has(b)||roomOf(byNum,a)!==roomOf(byNum,b))continue;
   neighbours.get(a).add(b);neighbours.get(b).add(a);
  }
  const groups=available.map(t=>[t.number]),seen=new Set(groups.map(g=>g.join(',')));
  for(let i=0;i<groups.length&&groups.length<4096;i++){
   const group=groups[i];
   if(group.length>=4)continue;
   for(const n of new Set(group.flatMap(t=>[...neighbours.get(t)]))){
    if(group.includes(n)||groups.length>=4096)continue;
    const next=[...group,n].sort((a,b)=>a-b),key=next.join(',');
    if(!seen.has(key)){seen.add(key);groups.push(next);}
   }
  }
  return groups.filter(g=>g.length===1?fits(byNum.get(g[0]),guests):groupCapacity(g,byNum)>=guests)
   .map(g=>({numbers:g,capacity:groupCapacity(g,byNum),roomId:roomOf(byNum,g[0])}))
   .sort((a,b)=>a.numbers.length-b.numbers.length||a.capacity-b.capacity||a.numbers[0]-b.numbers[0]);
 }
 function moveInstalledGroups(input,id){
  const row=normalize(input.reservations).find(r=>r.id===String(id)&&r.status==='seated');
  if(!row)return [];
  const start=(input.now??Date.now())/60000;
  const seated=Date.parse(row.seatedAt);
  const end=(Number.isFinite(seated)?seated/60000:interval(row)[0])+Math.max(1,Number(row.duration)||90);
  return walkInGroups({...input,guests:input.guests??row.guests,excludeId:row.id,window:[start,Math.max(start+1,end)]})
   .filter(group=>!group.numbers.some(number=>row.tables.includes(number)));
 }
 function canWalkInGroup(input,numbers){
  const {byNum}=planIndex(availableWalkInTables(input)??[]);
  const guests=Number(input?.guests);
  if(!Number.isInteger(guests)||guests<1||!Array.isArray(numbers)||new Set(numbers).size!==numbers.length)return false;
  return numbers.length===1?fits(byNum.get(numbers[0]),guests):
   validFusion(numbers,byNum,input.fusionLinks||[])&&groupCapacity(numbers,byNum)>=guests;
 }

 /* Ancienne API conservée (même forme de retour), désormais alignée sur preview(). */
 function simulate(input){
  const p=preview({...input,targetTables:[Number(input?.targetTable)],enforceService:false});
  if(!p.ok)return {ok:false,reason:p.reason,code:p.code,detail:p.detail,changes:[]};
  const target=normalize(input.reservations).find(r=>r.id===String(input.reservationId));
  // Historique : la réservation cible figure dans `changes` dès que sa table change.
  const changes=[{id:target.id,client:target.client,from:target.tables.slice(),to:p.targetTables.slice(),status:target.status,guests:target.guests,editVersion:target.editVersion},
   ...p.changes.map(c=>({id:c.id,client:c.client,from:c.from,to:c.to,status:c.status,guests:c.guests,editVersion:c.editVersion}))];
  return {ok:true,changes:changes.filter(x=>x.from.join()!==x.to.join()),kind:p.kind,requiresConfirmation:true,notice:p.notice,fingerprint:p.fingerprint};
 }

 const api={simulate,preview,suggest,tableStates,walkInTables,walkInGroups,canWalkInGroup,moveInstalledGroups,fusionGroups,fingerprint,MAX_CHANGES,MESSAGES};
 root.RestoSmartPlacement=api;
 if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);

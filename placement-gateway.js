'use strict';
/* RM-OPS ENGINE — façade connectée « RestoPlacement » (contrat v1, GitHub #265).
 * Toutes les dépendances sont injectées : testable sans navigateur ni Supabase.
 * Règles :
 *  - aucune écriture sans aperçu préalable recalculé sur un instantané rafraîchi ;
 *  - empreinte différente => STALE, jamais d'écriture ;
 *  - un seul envoi en cours par réservation (double appui => même promesse) ;
 *  - après un échec ou un résultat incertain, on relit l'état : si l'installation
 *    demandée est déjà enregistrée, on le dit (alreadyApplied) sans réécrire ;
 *  - jamais de nouvel essai automatique.
 */
(function(root){
 const MESSAGES={
  OFFLINE:'Connexion interrompue : aucune installation ne peut être enregistrée.',
  NOT_SYNCED:'Service en cours de synchronisation. Réessayez dans un instant.',
  FORBIDDEN:'Action réservée à l’équipe du restaurant.',
  STALE:'Les réservations ont changé depuis l’aperçu. Vérifiez la nouvelle proposition.',
  CONFLICT:'La table vient d’être prise. Vérifiez la nouvelle proposition.',
  RPC_MISSING:'Le service doit être mis à jour par le responsable avant cette action.',
  RESULT_UNKNOWN:'Confirmation non reçue. Vérifiez la fiche avant toute nouvelle action.',
  INVALID_INPUT:'Demande invalide. Actualisez puis réessayez.',
  OUT_OF_SERVICE:'Le service est fermé. Vérifiez les horaires du passage.',
  ROOM_CONFLICT:'Une réservation existe déjà pour cette chambre.',
  ROOM_LIMIT:'Deux occupants sont déjà enregistrés pour cette chambre sur ce créneau.',
  CAPABILITY_REQUIRED:'Le service de réservation doit être mis à jour par le responsable.',
  CLAIMED_ELSEWHERE:'Un autre poste accompagne déjà ce client. Aucune modification enregistrée.',
  SEATED_ELSEWHERE:'Un collègue venait de changer la table de ce client : il est enregistré sur une autre table. Vérifiez en salle et corrigez si besoin.'
 };
 class RestoEngineError extends Error{
  constructor(code,message,extra={}){
   super(message||MESSAGES[code]||code);
   this.name='RestoEngineError';this.code=code;
   this.retryable=['STALE','CONFLICT','NOT_SYNCED','OFFLINE'].includes(code);
   Object.assign(this,extra);
  }
 }
 const sameTables=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every(n=>b.map(Number).includes(Number(n)));

 // Traduction des erreurs serveur (PostgREST / PostgreSQL) en codes du contrat.
 function classify(error){
  if(!error)return 'RESULT_UNKNOWN';
  if(error instanceof RestoEngineError)return error.code;
  const code=String(error.code||''),detail=String(error.details||error.detail||''),msg=String(error.message||'');
  if(detail==='CLAIMED_ELSEWHERE')return 'CLAIMED_ELSEWHERE';
  if(detail==='FORBIDDEN'||code==='42501')return 'FORBIDDEN';
  if(code==='PGRST202'||code==='42883')return 'RPC_MISSING';
  if(code==='40001'||code==='RM001'||detail==='STALE_VERSION')return 'STALE';
  if(detail==='ROOM_CONFLICT')return 'ROOM_CONFLICT';
  if(detail==='ROOM_LIMIT')return 'ROOM_LIMIT';
  if(code==='23P01'||detail==='TABLE_CONFLICT')return /maintenue/i.test(msg)?'TARGET_HELD':'CONFLICT';
  if(detail==='HOLD_CONFLICT')return 'TARGET_HELD';
  if(/encore occupée/i.test(msg))return 'TARGET_OCCUPIED';
  if(code==='22023'||detail==='INVALID_INPUT')return 'INVALID_INPUT';
  if(code==='CAPABILITY_REQUIRED')return 'CAPABILITY_REQUIRED';
  if(error.name==='TypeError'||/fetch|network|Failed to fetch|NetworkError/i.test(msg))return 'RESULT_UNKNOWN';
  return 'RESULT_UNKNOWN';
 }

 function createPlacementGateway(deps){
  const {engine,getState,rpc,refresh,requireWrite=()=>{},getRole=async()=>null,isOnline=()=>true,tableId,now=()=>Date.now(),passageOpen=()=>true,installWalkin,serverFeatures=()=>({}),expressOnly=false}=deps;
  const inflight=new Map();
  const v2=()=>expressOnly&&serverFeatures().expressServiceV2===true;
  const installed=()=>v2()&&serverFeatures().expressInstalled===true;
  const operations=()=>installed()&&serverFeatures().expressOperations===true;
  // LF-OPS-P0 (#404) : prise en charge « Je l’accompagne » partagée. Inactive tant que le
  // serveur n’annonce pas le contrat express_claim_v1 ; aucun verrou local de remplacement.
  const escortHold=()=>v2()&&serverFeatures().escortHold===true;
  const firstSeat=()=>operations()&&serverFeatures().expressFirstSeat===true;
  const capacityInstall=()=>v2()&&serverFeatures().capacityFirstInstall===true;

  function input(extra){
   const state=getState();
   if(!state||!Array.isArray(state.reservations))return null;
   return {reservations:state.reservations,tablePlan:state.tablePlan||[],holds:state.holds||[],now:now(),
    ...(v2()?{fusionLinks:state.fusionLinks||[]}:{}),...extra};
  }
  function findRecord(id){return (getState()?.reservations||[]).find(r=>String(r.id)===String(id))||null}
  function seatedAsRequested(id,tables){const r=findRecord(id);return !!r&&r.status==='seated'&&sameTables(r.tables,tables)}
  function applied(plan){
   if(plan.mode==='reassign')return sameTables(findRecord(plan.reservationId)?.tables,plan.targetTables)
    &&[...plan.changes,{id:plan.reservationId,status:plan.status,to:plan.targetTables}]
     .every(move=>findRecord(move.id)?.status===move.status&&sameTables(findRecord(move.id)?.tables,move.to));
   return seatedAsRequested(plan.reservationId,plan.targetTables)&&
    (!expressOnly||(plan.changes||[]).every(move=>sameTables(findRecord(move.id)?.tables,move.to)));
  }

  function preview(reservationId,targetTables,opts={}){
   const data=input({reservationId,targetTables,mode:opts.mode,allowRoomChange:!!opts.allowRoomChange,guests:opts.guests,directOnly:opts.directOnly,
    duration:getState()?.duration??90,...(opts.budget?{budget:opts.budget}:{})});
   if(!data)return {ok:false,code:'NOT_SYNCED',message:MESSAGES.NOT_SYNCED,changes:[]};
   const result=engine.preview(data);
   if(result.firstAssignment&&!(findRecord(reservationId)?.capacityRevisable?capacityInstall():firstSeat()))return {ok:false,code:'CAPABILITY_REQUIRED',message:MESSAGES.CAPABILITY_REQUIRED,changes:[]};
   return result.ok?{...result,status:findRecord(reservationId)?.status,allowRoomChange:!!opts.allowRoomChange,offline:!isOnline(),
    ...(v2()?{contract:2,scope:getState().scope,revision:getState().revision}:{})}:result;
  }
  function suggest(reservationId,opts={}){
   const data=input({reservationId,limit:opts.limit||2,roomId:opts.roomId??null});
   if(!data)return {ok:false,code:'NOT_SYNCED',message:MESSAGES.NOT_SYNCED,choices:[]};
   return engine.suggest(data);
  }
  function tableStates(opts={}){
   const data=input(opts);
   return data?engine.tableStates(data):[];
  }

  const uuid=n=>{const v=tableId(Number(n));if(!v)throw new RestoEngineError('NOT_SYNCED','Plan de salle non synchronisé.');return v};
  function requireExpressScope(scope){
   const state=getState();
   if(!serverFeatures().expressService)throw new RestoEngineError('CAPABILITY_REQUIRED');
   if(!state?.scope||state.scope!==scope||typeof state.revision!=='string'||!state.revision)
    throw new RestoEngineError('NOT_SYNCED');
   return state;
  }
  const encodeMoves=moves=>moves.map(move=>({id:move.id,from_table:uuid(move.from[0]),to_table:uuid(move.to[0]),
   expected_status:move.status,expected_version:move.editVersion}));
  function writeOperation(plan,state,moves,draft=null){
   return rpc('express_placement_v3',{p_revision:state.revision,p_mode:plan.mode,p_target:plan.reservationId,
    p_tables:plan.targetTables.map(uuid),p_changes:encodeMoves(moves),p_allow_room_change:plan.allowRoomChange,
    p_walkin:draft,p_confirmation:draft?.confirmation??null});
  }
  async function write(fresh,current,state){
   if(expressOnly){
    if((fresh.firstAssignment&&current.capacityRevisable)
      ||(fresh.mode==='seat'&&current.capacityPromised&&capacityInstall())){
     if(!capacityInstall())throw new RestoEngineError('CAPABILITY_REQUIRED');
     return rpc('rm_release05_install_v1',{p_revision:state.revision,p_reservation_id:current.id,
      p_version:current.editVersion,p_tables:fresh.targetTables.map(uuid)});
    }
    if(fresh.firstAssignment){
     if(!firstSeat())throw new RestoEngineError('CAPABILITY_REQUIRED');
     return rpc('express_first_seat_v1',{p_revision:state.revision,p_reservation_id:current.id,
      p_expected_status:current.status,p_version:current.editVersion,p_table:uuid(fresh.targetTables[0])});
    }
    if(fresh.contract===2){
     if(operations()){
      const moves=sameTables(current.tables,fresh.targetTables)?[]:[
       {id:current.id,from:current.tables,to:fresh.targetTables,status:current.status,editVersion:current.editVersion},...fresh.changes];
      return writeOperation(fresh,state,moves);
     }
     const moves=sameTables(current.tables,fresh.targetTables)?[]:[
      {id:current.id,from_table:uuid(current.tables[0]),to_table:uuid(fresh.targetTables[0]),expected_status:current.status,expected_version:current.editVersion},
      ...fresh.changes.map(c=>({id:c.id,from_table:uuid(c.from[0]),to_table:uuid(c.to[0]),expected_status:c.status,expected_version:c.editVersion}))];
     return rpc('express_seat_v2',{p_revision:state.revision,p_reservation_id:current.id,p_expected_status:current.status,
      p_version:current.editVersion,p_tables:fresh.targetTables.map(uuid),p_changes:moves});
    }
    if(current.tables.length!==1||fresh.targetTables.length!==1||fresh.changes.length>1)
     throw new RestoEngineError('INVALID_INPUT','Seuls le placement sur une table et la permutation simple sont disponibles.');
    const moves=sameTables(current.tables,fresh.targetTables)&&!fresh.changes.length?[]:[
     {id:current.id,from_table:uuid(current.tables[0]),to_table:uuid(fresh.targetTables[0]),expected_status:current.status},
     ...fresh.changes.map(c=>({id:c.id,from_table:uuid(c.from[0]),to_table:uuid(c.to[0]),expected_status:c.status}))];
    return rpc('express_seat_v1',{p_revision:state.revision,p_reservation_id:current.id,
     p_expected_status:current.status,p_table:uuid(fresh.targetTables[0]),p_changes:moves});
   }
   if(sameTables(current.tables,fresh.targetTables)&&!fresh.changes.length){
    // Installation sur la table déjà affectée. seat_reservation_v1 (proposé) vérifie la table sous verrou ;
    // à défaut, la RPC de statut v3 installe sur la table courante, sans contrôle : course détectée après coup.
    if(serverFeatures().seatReservationV1&&current.tables.length===1)
     return rpc('seat_reservation_v1',{p_reservation_id:current.id,p_expected_status:current.status,p_table:tableId(Number(current.tables[0]))});
    return rpc('change_reservation_status_v3',{p_reservation_id:current.id,p_expected:current.status,p_status:'seated'});
   }
   if(current.tables.length!==1||fresh.targetTables.length!==1)throw new RestoEngineError('FUSION_UNSUPPORTED','Fusion : réorganisation automatique non disponible.');
   const p_changes=[{id:current.id,from_table:uuid(current.tables[0]),to_table:uuid(fresh.targetTables[0]),expected_status:current.status},
    ...fresh.changes.map(c=>({id:c.id,from_table:uuid(c.from[0]),to_table:uuid(c.to[0]),expected_status:c.status}))];
   return rpc('apply_smart_placement_v3',{p_target_reservation_id:current.id,p_changes});
  }

  async function run(prev){
   if(!prev||prev.ok!==true||!Array.isArray(prev.targetTables))throw new RestoEngineError('INVALID_INPUT','Aperçu requis avant l’installation.');
   if(!isOnline())throw new RestoEngineError('OFFLINE');
   if((prev.mode==='reassign'||prev.allowRoomChange)&&!operations())throw new RestoEngineError('CAPABILITY_REQUIRED');
   const scope=getState()?.scope;
   try{requireWrite()}catch(error){throw new RestoEngineError(classify(error)==='CAPABILITY_REQUIRED'?'CAPABILITY_REQUIRED':'NOT_SYNCED',null,{cause:error})}
   const role=await getRole();
   if(role!=='fb_admin')throw new RestoEngineError('FORBIDDEN');
   if(expressOnly)requireExpressScope(scope);
   await refresh();
   const state=expressOnly?requireExpressScope(scope):null;
   if(expressOnly)requireWrite();
   if(prev.contract===2&&(!v2()||prev.revision!==state.revision||prev.scope!==state.scope))
    throw new RestoEngineError('STALE',null,{refreshed:true});
   if(v2()&&prev.contract!==2)throw new RestoEngineError('STALE',null,{refreshed:true});
   const fresh=preview(prev.reservationId,prev.targetTables,{allowRoomChange:prev.allowRoomChange,mode:prev.mode});
   if(!fresh.ok){
    if(applied(prev))return done(prev,true);
    throw new RestoEngineError(fresh.code,fresh.message,{refreshed:true,preview:fresh});
   }
   if(fresh.fingerprint!==prev.fingerprint||fresh.kind!==prev.kind||JSON.stringify(fresh.changes.map(c=>[c.id,c.to]))!==JSON.stringify((prev.changes||[]).map(c=>[c.id,c.to])))
    throw new RestoEngineError('STALE',null,{refreshed:true,preview:fresh});
   const current=findRecord(prev.reservationId);
   if(fresh.mode==='reassign'&&sameTables(current.tables,fresh.targetTables))throw new RestoEngineError('INVALID_INPUT');
   try{
    const receipt=await write(fresh,current,state);
    if(expressOnly&&(fresh.mode==='reassign'?receipt?.seated!==false:typeof receipt?.seated_at!=='string'))throw new RestoEngineError('RESULT_UNKNOWN');
   }catch(error){
    if(error instanceof RestoEngineError&&error.code!=='RESULT_UNKNOWN')throw error;
    let refreshed=false;
    try{await refresh();refreshed=true}catch(_){}
    if(refreshed&&(!expressOnly||getState()?.scope===scope)&&applied(fresh))return done(fresh,true);
    const code=classify(error);
    throw new RestoEngineError(code,null,{refreshed,cause:error});
   }
   try{await refresh()}catch(_){return {...done(fresh,false),verified:false}}
   if(expressOnly&&getState()?.scope!==scope)throw new RestoEngineError('RESULT_UNKNOWN');
   if(!applied(fresh)){
    const now=findRecord(prev.reservationId);
    if(now?.status==='seated'&&!sameTables(now.tables,prev.targetTables))throw new RestoEngineError('SEATED_ELSEWHERE',null,{refreshed:true,actualTables:now.tables.slice(),requestedTables:prev.targetTables.slice()});
    throw new RestoEngineError('RESULT_UNKNOWN',null,{refreshed:true});
   }
   return done(fresh,false);
  }
  function done(p,alreadyApplied){
   const r=findRecord(p.reservationId);
   return {ok:true,reservationId:p.reservationId,targetTables:p.targetTables.slice(),changes:(p.changes||[]).slice(),seatedAt:r?.seatedAt||null,alreadyApplied,verified:true};
  }
  function seat(prev){
   const key=String(prev?.reservationId);
   if(inflight.has(key))return inflight.get(key);
   const promise=run(prev).finally(()=>inflight.delete(key));
   inflight.set(key,promise);
   return promise;
  }
  function walkInTables(guests,opts={}){
   const data=input({guests,duration:opts.duration??getState()?.duration??90,protectUnassigned:opts.protectUnassigned});
   return data?engine.walkInTables(data):[];
  }
  function walkInGroups(guests){
   const data=input({guests,duration:getState()?.duration??90});
   return v2()&&data?engine.walkInGroups(data):[];
  }
  function passageGroups(guests){
   const data=input({guests,duration:getState()?.duration??90,protectUnassigned:true});
   return now=>data?engine.walkInGroups({...data,now}):undefined;
  }
  function moveInstalledGroups(id,guests){
   const data=input({guests});
   return data?engine.moveInstalledGroups(data,id):[];
  }
  // Passage : même discipline que seat() — vérification sur instantané rafraîchi,
  // une seule écriture en vol par table, relecture après résultat incertain.
  async function runWalkIn(draft){
   const guests=Number(draft?.guests),tables=(draft?.tables||[]).map(Number);
   const versioned=draft?.contract===2;
   if(!Number.isInteger(guests)||guests<1||tables.length<1||tables.length>(versioned?4:1)||
    !tables.every(Number.isInteger)||new Set(tables).size!==tables.length||!['hotel','exterieur'].includes(draft?.type))
    throw new RestoEngineError('INVALID_INPUT');
   if(versioned!==v2()||draft?.confirmation&&!versioned||draft?.guestName&&!installed())throw new RestoEngineError('CAPABILITY_REQUIRED');
   if(!expressOnly&&typeof installWalkin!=='function')throw new RestoEngineError('RPC_MISSING');
   if(!isOnline())throw new RestoEngineError('OFFLINE');
   const scope=getState()?.scope;
   try{requireWrite()}catch(error){throw new RestoEngineError(classify(error)==='CAPABILITY_REQUIRED'?'CAPABILITY_REQUIRED':'NOT_SYNCED',null,{cause:error})}
   if(await getRole()!=='fb_admin')throw new RestoEngineError('FORBIDDEN');
   if(expressOnly)requireExpressScope(scope);
   await refresh();
   const state=expressOnly?requireExpressScope(scope):null;
   if(expressOnly){
    requireWrite();
    if(!passageOpen(now()))throw new RestoEngineError('OUT_OF_SERVICE',null,{refreshed:true});
   }
   if(versioned){
    if(!v2()||draft.revision!==state.revision||draft.scope!==state.scope||!isOnline())
     throw new RestoEngineError('STALE',null,{refreshed:true});
    const data=input({guests,duration:state.duration??90,protectUnassigned:true});
    const planned=draft.plan,operation=Boolean(planned?.changes?.length);
    let fresh;
    if(operation){
     if(!operations())throw new RestoEngineError('CAPABILITY_REQUIRED');
     fresh=preview(null,tables,{guests,mode:'walk-in',allowRoomChange:planned.allowRoomChange});
     if(!fresh.ok||fresh.fingerprint!==planned.fingerprint||JSON.stringify(fresh.changes)!==JSON.stringify(planned.changes))
      throw new RestoEngineError('STALE','La réaffectation a changé. Choisissez de nouveau.');
    }else if(!engine.canWalkInGroup(data,tables))throw new RestoEngineError('STALE','Le groupe de tables a changé. Choisissez de nouveau.');
    let receipt;
    try{
     const named=installed();
     receipt=operation?await writeOperation(fresh,state,fresh.changes,{guests,type:draft.type,room:draft.name,name:draft.guestName,confirmation:draft.confirmation}):
      await rpc(named?'express_named_walkin_v1':'express_walkin_v2',{p_revision:state.revision,p_tables:tables.map(uuid),p_guests:guests,
      p_type:draft.type,p_room:draft.type==='hotel'?String(draft.name||'').trim().toLowerCase()||null:null,
      p_confirmation:draft.confirmation??null,...(named?{p_name:draft.guestName||null}:{})});
    }catch(error){
     try{await refresh()}catch(_){}
     throw new RestoEngineError(classify(error),null,{cause:error});
    }
    if(receipt?.status==='room_conflict'&&typeof receipt.token==='string'&&typeof receipt.reservation_id==='string'&&
     receipt.revision===state.revision&&!draft.confirmation){
     return {roomConflict:true,token:receipt.token,reservationId:receipt.reservation_id,revision:receipt.revision};
    }
    if(receipt?.status!=='seated'||typeof receipt.reservation_id!=='string'){
     try{await refresh()}catch(_){}
     throw new RestoEngineError('RESULT_UNKNOWN');
    }
    let verified=false;
    try{await refresh();verified=getState()?.scope===scope&&seatedAsRequested(receipt.reservation_id,tables);}catch(_){}
    return {ok:true,reservationId:receipt.reservation_id,tables,verified,alreadyApplied:false};
   }
   if(!walkInTables(guests,{protectUnassigned:expressOnly}).some(t=>t.number===tables[0]))throw new RestoEngineError('STALE','Cette table ne peut plus accueillir le passage. Choisissez de nouveau.',{refreshed:true});
   if(expressOnly){
    let reservationId;
    try{
     reservationId=await rpc('express_walkin_v1',{p_revision:state.revision,p_table:uuid(tables[0]),p_guests:guests,
      p_type:draft.type,p_room:draft.type==='hotel'?String(draft.name||'').trim()||null:null});
    }catch(error){
     try{await refresh()}catch(_){}
     const code=/chambre/i.test(String(error?.message||''))&&String(error?.code)==='23P01'?'ROOM_CONFLICT':classify(error);
     throw new RestoEngineError(code,code==='ROOM_CONFLICT'?'Cette chambre possède déjà une réservation. Pour installer un deuxième occupant distinct, ouvrez le mode complet et confirmez ce choix.':null,{cause:error});
    }
    if(typeof reservationId!=='string'||!reservationId)throw new RestoEngineError('RESULT_UNKNOWN');
    let verified=false;
    try{await refresh();verified=getState()?.scope===scope&&seatedAsRequested(reservationId,tables);}catch(_){}
    return {ok:true,reservationId,tables,verified,alreadyApplied:false};
   }
   const before=new Set((getState()?.reservations||[]).filter(r=>r.walkIn&&r.status==='seated'&&r.tables.map(Number).includes(tables[0])).map(r=>String(r.id)));
   const created=()=>(getState()?.reservations||[]).find(r=>r.walkIn&&r.status==='seated'&&r.tables.map(Number).includes(tables[0])&&!before.has(String(r.id))&&Number(r.guests)===guests)||null;
   const name=String(draft.name||'').trim()||'Client de passage';
   try{
    await installWalkin({tables,guests,client:name,type:draft.type},{allowSameRoom:false});
   }catch(error){
    let refreshed=false;try{await refresh();refreshed=true}catch(_){}
    const row=refreshed?created():null;
    if(row)return {ok:true,reservationId:String(row.id),tables,seatedAt:row.seatedAt||null,alreadyApplied:true};
    const code=/chambre/i.test(String(error?.message||''))&&String(error?.code)==='23P01'?'ROOM_CONFLICT':classify(error);
    throw new RestoEngineError(code,code==='ROOM_CONFLICT'?'Une réservation existe déjà pour cette chambre : ouvrez son dossier ou utilisez le mode complet.':null,{refreshed,cause:error});
   }
   let row=null;try{await refresh();row=created()}catch(_){}
   return {ok:true,reservationId:row?String(row.id):null,tables,seatedAt:row?.seatedAt||null,alreadyApplied:false,verified:!!row};
  }
  function walkIn(draft){
   const key=draft?.contract===2?'walkin':'walkin:'+String(draft?.tables?.[0]);
   if(inflight.has(key))return inflight.get(key);
   const promise=runWalkIn(draft).finally(()=>inflight.delete(key));
   inflight.set(key,promise);return promise;
  }
  async function editInstalled(draft){
   if(!installed())throw new RestoEngineError('CAPABILITY_REQUIRED');
   if(!isOnline())throw new RestoEngineError('OFFLINE');
   requireWrite();
   if(await getRole()!=='fb_admin')throw new RestoEngineError('FORBIDDEN');
   const scope=draft.scope;
   requireExpressScope(scope);
   await refresh();
   const state=requireExpressScope(scope);
   requireWrite();
   const row=findRecord(draft.id);
   if(!installed()||!isOnline()||state.revision!==draft.revision||row?.status!=='seated'||
      !draft.version||row.editVersion!==draft.version)
    throw new RestoEngineError('STALE');
   let response;
   try{
    response=await rpc('express_edit_installed_v1',{p_revision:state.revision,p_id:draft.id,p_version:draft.version,
     p_name:draft.name,p_type:draft.type,p_room:draft.type==='hotel'?draft.room:null,p_guests:draft.guests,
     p_destination:draft.destination?.map(uuid)??null,p_confirmation:draft.confirmation??null});
   }catch(error){
    try{await refresh()}catch(_){}
    throw new RestoEngineError(classify(error),error.code==='22023'?error.message:null,{cause:error});
   }
   if(response?.status==='room_conflict'&&response.revision===state.revision&&typeof response.token==='string'&&!draft.confirmation)
    return {roomConflict:true,token:response.token,reservationId:response.reservation_id};
   let verified=false;
   try{
    await refresh();
    const current=findRecord(draft.id);
    const name=String(draft.name??'').trim()||'Client de passage';
    const room=draft.type==='hotel'?String(draft.room??'').trim().toLowerCase():'';
    verified=getState()?.scope===scope&&current?.status==='seated'&&current.editVersion!==draft.version
     &&current.client===name&&current.type===draft.type&&(current.hotelRoom??'')===room&&current.guests===draft.guests
     &&sameTables(current.tables,draft.destination??row.tables);
   }catch(_){}
   if(response?.status!=='updated'||response.reservation_id!==draft.id)throw new RestoEngineError('RESULT_UNKNOWN');
   return {ok:true,verified};
  }

  // Prises en charge du service, lues sur le serveur et attachées à sa révision :
  // une liste d’une autre révision est « inconnue » (null), jamais réutilisée.
  let claimState={scope:null,revision:null,at:0,rows:new Map()},claimLoad=null;
  // Une prise en charge employé expire sans changer la révision : relecture au-delà de 20 s.
  const claimFresh=state=>claimState.scope===state.scope&&claimState.revision===state.revision&&now()-claimState.at<20000;
  function claims(){
   const state=getState();
   if(!escortHold()||!state?.scope||!claimFresh(state))return null;
   return claimState.rows;
  }
  function loadClaims(){
   const state=getState();
   if(!escortHold()||!isOnline()||!state?.scope||typeof state.revision!=='string')return Promise.resolve(null);
   if(claimFresh(state))return Promise.resolve(claimState.rows);
   if(claimLoad?.key===state.scope+'|'+state.revision)return claimLoad.promise;
   const key=state.scope+'|'+state.revision;
   const device=deviceId();
   if(!device)return Promise.resolve(null);
   const promise=rpc('express_claims_v1',{p_revision:state.revision,p_device:device}).then(value=>{
    const latest=getState();
    if(!latest||latest.scope!==state.scope||latest.revision!==state.revision||value?.revision!==state.revision)return null;
    const rows=new Map();
    for(const item of Array.isArray(value.claims)?value.claims:[]){
     if(typeof item?.reservation_id!=='string')continue;
     rows.set(item.reservation_id,Object.freeze({own:item.own===true,holder:item.holder==='post'?'post':'staff'}));
    }
    claimState={scope:state.scope,revision:state.revision,at:now(),rows};
    return rows;
   },()=>null).finally(()=>{if(claimLoad?.key===key)claimLoad=null;});
   claimLoad={key,promise};
   return promise;
  }
  function deviceId(){
   try{
    const store=root.sessionStorage;let value=store.getItem('rm-express-device');
    if(!/^[0-9a-f-]{36}$/.test(value||'')){value=root.crypto.randomUUID();store.setItem('rm-express-device',value);}
    return value;
   }catch(_){return null}
  }
  async function claimRun(draft){
   const action=draft?.action;
   if(!['accompany','cancel-claim'].includes(action)||typeof draft?.version!=='string')throw new RestoEngineError('INVALID_INPUT');
   if(!escortHold())throw new RestoEngineError('CAPABILITY_REQUIRED');
   if(!isOnline())throw new RestoEngineError('OFFLINE');
   const scope=getState()?.scope;
   try{requireWrite()}catch(error){throw new RestoEngineError('NOT_SYNCED',null,{cause:error})}
   if(await getRole()!=='fb_admin')throw new RestoEngineError('FORBIDDEN');
   requireExpressScope(scope);
   await refresh();
   const state=requireExpressScope(scope);
   const current=findRecord(draft.reservationId);
   if(!current||current.editVersion!==draft.version||!['reserved','confirmed','late','arrived'].includes(current.status))
    throw new RestoEngineError('STALE',null,{refreshed:true});
   const device=deviceId();
   if(!device)throw new RestoEngineError('NOT_SYNCED');
   let response;
   try{
    response=await rpc('express_claim_v1',{p_revision:state.revision,p_reservation_id:current.id,p_version:current.editVersion,
     p_action:action,p_device:device});
   }catch(error){
    try{await refresh();await loadClaims()}catch(_){}
    throw new RestoEngineError(classify(error),null,{refreshed:true,cause:error});
   }
   try{await refresh();await loadClaims()}catch(_){}
   if(response?.reservation_id!==current.id||!['claimed','released'].includes(response?.status))throw new RestoEngineError('RESULT_UNKNOWN');
   return {ok:true,reservationId:current.id,own:response.status==='claimed'};
  }
  function claim(draft){
   const key='claim:'+String(draft?.reservationId);
   if(inflight.has(key))return inflight.get(key);
   const promise=claimRun(draft).finally(()=>inflight.delete(key));
   inflight.set(key,promise);
   return promise;
  }

  function capabilities(){
   return {version:v2()?2:1,capacityFirstInstall:capacityInstall(),seat:true,swapAndSeat:true,walkIn:expressOnly||typeof installWalkin==='function',operations:operations(),swapWithoutSeat:operations(),releaseThenSeat:false,moveSeated:installed(),editInstalled:installed(),escortHold:escortHold()};
  }
  return {preview,suggest,seat,tableStates,walkInTables,walkInGroups,passageGroups,walkIn,editInstalled,moveInstalledGroups,claim,claims,loadClaims,capabilities,classify};
 }
 const api={createPlacementGateway,RestoEngineError,classify,MESSAGES};
 root.RestoPlacementGateway=api;
 root.RestoEngineError=RestoEngineError;
 if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);

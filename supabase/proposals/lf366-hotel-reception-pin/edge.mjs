// LF366 — proposition Edge non déployée pour le poste Hôtel.
const managerOrigins=new Set(['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com']);
const restaurantStationOrigins=new Set(['https://livefloor-employee-dev.onrender.com','https://restomanager-employee-qa-dev.onrender.com']);
const developmentProject='https://lykoybacslvmhtzftqsf.supabase.co';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key=/^[a-f0-9]{64}$/;
const pin=/^[0-9]{4}$/;
const bytes=s=>new TextEncoder().encode(s);
const hex=buffer=>Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,'0')).join('');
const denied={ok:false,code:'denied'};
const unavailable={ok:false,code:'unavailable'};
const managerFields=new Map([
  ['list',[]],['create-profile',['label','pin']],['rotate-pin',['id','pin']],
  ['revoke-profile',['id']],['issue-post',['label']],['revoke-post',['id']],
  ['booking-rights',['id','rights']]
]);
// Réservations au PIN : opérations séparées, fermées tant que bookingEnabled n'est pas vrai.
const bookingRights=/^(?:read|none|(?:create|edit|cancel)(?:,(?:create|edit|cancel)){0,2})$/;
const instant=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::00(?:\.000)?)?Z$/;
const text=(value,max)=>typeof value==='string' && [...value].length<=max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
const time=value=>typeof value==='string' && instant.test(value) && Number.isFinite(Date.parse(value));
const covers=value=>Number.isInteger(value) && value>=1 && value<=50;
const bookingValue={
  id:value=>typeof value==='string' && uuid.test(value), version:value=>typeof value==='string' && uuid.test(value),
  guests:covers, start:time, name:value=>text(value,160), room:value=>text(value,40) && value.trim()!=='' && !/[\r\n\t]/.test(value),
  starts:value=>Array.isArray(value) && value.length>=1 && value.length<=8 && value.every(time), notes:value=>text(value,2000)
};
// [champs obligatoires, champs facultatifs]. Aucun établissement, aucune table, aucun auteur accepté.
const bookingActions=new Map([
  ['context',[[],[]]],['reservations',[[],[]]],['availability',[['guests','room','starts'],[]]],
  ['create',[['name','room','guests','start','notes'],[]]],
  ['edit',[['id','version','name','room','guests'],['start','notes']]],['cancel',[['id','version'],[]]],
  ['ticket',[[],[]]], // clé délivrée par le serveur avant chaque écriture
  ['settle',[[],[]]] // issue d'une opération sans réponse, désignée par sa seule clé
]);
function bookingShape(request){
  const fields=['operation','post','token','action','key','input'];
  if(Object.keys(request).length!==fields.length || !fields.every(field=>Object.hasOwn(request,field)))return false;
  const known=typeof request.action==='string' && bookingActions.get(request.action);
  if(!known || typeof request.post!=='string' || !key.test(request.post) || typeof request.token!=='string' || !key.test(request.token))return false;
  const mutation=['create','edit','cancel','settle'].includes(request.action);
  if(mutation ? typeof request.key!=='string' || !uuid.test(request.key) : request.key!==null)return false;
  const input=request.input;
  if(!input || typeof input!=='object' || Array.isArray(input))return false;
  const [required,optional]=known,given=Object.keys(input);
  return required.every(field=>Object.hasOwn(input,field)) &&
    given.every(field=>(required.includes(field)||optional.includes(field)) && bookingValue[field](input[field]));
}
const deskReads=new Set(['context','reservations','notifications']);
const stationFields=new Map([
  ['pair',['code']],['open',['post','employee','pin']],['session',['post','token']],['close',['post','token']],['desk',['post','token','action']]
]);
function exactOrigin(value){
  try{
    const url=new URL(value);
    return url.origin===value && url.protocol==='https:' && !url.hostname.endsWith('.github.io');
  }catch{return false;}
}
function shape(input,operations){
  if (!input || typeof input!=='object' || Array.isArray(input)) return false;
  if (operations===stationFields && input.operation==='booking') return bookingShape(input);
  const fields=operations.get(input.operation);
  if (!fields || Object.keys(input).length!==fields.length+1 || !fields.every(field=>Object.hasOwn(input,field))) return false;
  return fields.every(field=>{
    const value=input[field];
    if(typeof value!=='string')return false;
    if(field==='label')return value.trim().length>=1 && [...value.trim()].length<=40 && !/[\x00-\x1f\x7f]/.test(value);
    if(field==='pin')return pin.test(value);
    if(field==='rights')return bookingRights.test(value);
    if(field==='action')return deskReads.has(value);
    if(field==='id'||field==='employee')return uuid.test(value);
    return key.test(value);
  });
}
async function body(request,limit=2048){
  const reader=request.body?.getReader();
  if(!reader)throw Error('missing body');
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  for(;;){
    const {value,done}=await reader.read();
    if(done)return JSON.parse(text+decoder.decode());
    size+=value.byteLength;
    if(size>limit){void reader.cancel().catch(()=>{});throw Error('request too large');}
    text+=decoder.decode(value,{stream:true});
  }
}

export function hotelReceptionVerifyManager({project,publishableKey,requireAal2=false,fetcher=fetch}){
  return async authorization=>{
    if(project!==developmentProject || !publishableKey || !/^Bearer [A-Za-z0-9_.-]{40,4096}$/.test(authorization??''))return null;
    try{
      const reply=await fetcher(project+'/auth/v1/user',{
        headers:{Authorization:authorization,apikey:publishableKey},cache:'no-store',
        redirect:'error',signal:AbortSignal.timeout(3000)
      });
      if(!reply.ok)return null;
      const user=await reply.json();
      // Decode only the same bearer after GoTrue has authenticated it.
      const segment=authorization.slice(7).split('.')[1];
      const claims=JSON.parse(atob(segment.replace(/-/g,'+').replace(/_/g,'/')));
      if((requireAal2 && claims.aal!=='aal2') || user?.is_anonymous===true || typeof user?.id!=='string' || !uuid.test(user.id)
         || claims.sub!==user.id || typeof claims.session_id!=='string' || !uuid.test(claims.session_id))return null;
      return {actor:user.id,session:claims.session_id};
    }catch{return null;}
  };
}

export function hotelReceptionHandler({enabled,deskEnabled=false,bookingEnabled=false,managerOrigin,stationOrigin,pepper,verifyManager,db}){
  const configured=enabled===true && managerOrigins.has(managerOrigin) && exactOrigin(stationOrigin) &&
    !managerOrigins.has(stationOrigin) && !restaurantStationOrigins.has(stationOrigin) &&
    !stationOrigin.endsWith('.supabase.co') && key.test(pepper??'');
  let pepperKey;
  const digest=async (purpose,value)=>hex(await crypto.subtle.digest('SHA-256',bytes('lf366-hotel-'+purpose+'-v1:'+value)));
  async function pinProof(value){
    pepperKey??=crypto.subtle.importKey('raw',Uint8Array.from(pepper.match(/../g),v=>parseInt(v,16)),
      {name:'HMAC',hash:'SHA-256'},false,['sign']);
    return hex(await crypto.subtle.sign('HMAC',await pepperKey,bytes('lf366-hotel-pin-v1:'+value)));
  }
  return async request=>{
    const origin=request.headers.get('Origin');
    const isManager=configured && origin===managerOrigin;
    const isStation=configured && origin===stationOrigin;
    const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Vary':'Origin'};
    const respond=(status,value)=>Response.json(value,{status,headers});
    if(!isManager&&!isStation)return respond(404,denied);
    Object.assign(headers,{
      'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST',
      'Access-Control-Allow-Headers':isManager?'Content-Type, Authorization':'Content-Type'
    });
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(request.method!=='POST'||request.headers.get('Content-Type')?.split(';')[0]!=='application/json')return respond(405,denied);
    // A station presents the dedicated proofs. A bearer cannot stand in for them.
    if(isStation&&request.headers.has('Authorization'))return respond(403,denied);
    let input;
    try{input=await body(request,isStation&&bookingEnabled===true?16384:2048);}catch{return respond(400,denied);}
    if(!shape(input,isManager?managerFields:stationFields))return respond(400,denied);
    try{
      let result;
      if(isManager){
        const granting=input.operation==='booking-rights';
        if(granting&&(bookingEnabled!==true||typeof db.bookingRights!=='function'))return respond(404,denied);
        const auth=await verifyManager(request.headers.get('Authorization'));
        if(!auth)return respond(403,denied);
        const proof=input.pin ? await pinProof(input.pin) : null;
        delete input.pin;
        if(granting)result=await db.bookingRights(auth.actor,auth.session,input.id,
          input.rights==='read'?null:input.rights==='none'?[]:[...new Set(input.rights.split(','))]);
        else result=await db.manage(auth.actor,auth.session,input.operation,input.id??null,input.label?.trim()??null,proof);
      }else if(input.operation==='pair'){
        result=await db.pair(await digest('pair',input.code));
      }else if(input.operation==='open'){
        const proof=await pinProof(input.pin);
        delete input.pin;
        result=await db.open(await digest('post',input.post),input.employee,proof);
      }else{
        if(input.operation==='desk'&&(deskEnabled!==true||typeof db.desk!=='function'))return respond(404,denied);
        if(input.operation==='booking'&&(bookingEnabled!==true||typeof db.booking!=='function'))return respond(404,denied);
        const post=await digest('post',input.post),token=await digest('session',input.token);
        if(input.operation==='desk')result=await db.desk(post,token,input.action);
        else if(input.operation==='booking')result=await db.booking(post,token,input.action,input.key,input.input);
        else result=await (input.operation==='session'?db.session(post,token):db.close(post,token));
      }
      return result?.ok===true?respond(200,result):respond(403,denied);
    }catch{return respond(503,unavailable);}
  };
}

// The strings are fixed and postgres.js binds all request values separately.
export function hotelReceptionDb(sql){
  async function query(statement,values){
    return sql.begin(async tx=>{
      await tx.unsafe('set local role rm_hotel_reception_gateway');
      await tx.unsafe("set local statement_timeout='4s'");
      const [row]=await tx.unsafe(statement,values);
      return row?.result;
    });
  }
  return {
    manage:(actor,session,operation,id,label,proof)=>query(
      "select hotel_reception_private.manage($1::uuid,$2::uuid,$3,$4::uuid,$5,decode($6,'hex')) as result",
      [actor,session,operation,id,label,proof]),
    pair:hash=>query("select hotel_reception_private.pair(decode($1,'hex')) as result",[hash]),
    open:(post,employee,proof)=>query(
      "select hotel_reception_private.open_session(decode($1,'hex'),$2::uuid,decode($3,'hex')) as result",
      [post,employee,proof]),
    session:(post,token)=>query(
      "select hotel_reception_private.session_state(decode($1,'hex'),decode($2,'hex')) as result",[post,token]),
    desk:(post,token,action)=>query(
      "select hotel_reception_private.desk_read_v1(decode($1,'hex'),decode($2,'hex'),$3::text) as result",[post,token,action]),
    booking:(post,token,action,operationKey,input)=>query(
      "select hotel_reception_private.desk_booking_v1(decode($1,'hex'),decode($2,'hex'),$3::text,$4::uuid,$5::text::jsonb) as result",
      [post,token,action,operationKey,JSON.stringify(input)]),
    bookingRights:(actor,session,employee,rights)=>query(
      "select hotel_reception_private.booking_rights_v1($1::uuid,$2::uuid,$3::uuid,string_to_array($4::text,',')) as result",
      [actor,session,employee,rights&&rights.join(',')]),
    close:(post,token)=>query(
      "select hotel_reception_private.close_session(decode($1,'hex'),decode($2,'hex')) as result",[post,token])
  };
}

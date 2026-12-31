// LF366 — proposition Edge NON DÉPLOYÉE : noms autorisés sur le poste et association durable.
// Enveloppe edge.mjs sans le modifier : toute opération inconnue ici lui est transmise telle quelle.
// rosterEnabled exige roster-v1.PROPOSAL.sql ; deviceEnabled exige device-v1.PROPOSAL.sql.
import { hotelReceptionDb, hotelReceptionHandler } from '../lf366-hotel-reception-pin/edge.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key=/^[a-f0-9]{64}$/, publicKey=/^04[a-f0-9]{128}$/, signature=/^[a-f0-9]{128}$/;
const challengeShape=/^(\d{13})\.([a-f0-9]{64})\.([a-f0-9]{64})$/;
const CHALLENGE_MS=60000;
const bytes=s=>new TextEncoder().encode(s);
const hex=buffer=>Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,'0')).join('');
const unhex=value=>Uint8Array.from(value.match(/../g),v=>parseInt(v,16));
const denied={ok:false,code:'denied'}, unavailable={ok:false,code:'unavailable'};
const grants=value=>value==='read'||value==='none'||(typeof value==='string'&&value.split(',').length<=50&&value.split(',').every(id=>uuid.test(id)));
const shapes={
  'post-profiles':{side:'manager',id:v=>uuid.test(v),profiles:grants},
  roster:{side:'station',post:v=>key.test(v)},
  'pair-device':{side:'station',code:v=>key.test(v),key:v=>publicKey.test(v)},
  challenge:{side:'station'},
  resume:{side:'station',id:v=>uuid.test(v),challenge:v=>challengeShape.test(v),signature:v=>signature.test(v)},
};
/** Message signé par l'appareil. L'origine lie la signature au site du poste. */
export const resumeMessage=(origin,id,challenge)=>`lf366-hotel-resume-v1\n${origin}\n${id.toLowerCase()}\n${challenge}`;

async function peek(request,limit=4096){
  const reader=request.clone().body?.getReader();
  if(!reader)return null;
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,text='';
  for(;;){
    const {value,done}=await reader.read();
    if(done)return JSON.parse(text+decoder.decode());
    size+=value.byteLength;
    if(size>limit){void reader.cancel().catch(()=>{});return null;}
    text+=decoder.decode(value,{stream:true});
  }
}

export function hotelReceptionPostHandler({rosterEnabled=false,deviceEnabled=false,stationPage=null,now=Date.now,...options}){
  const {db,managerOrigin,stationOrigin,pepper,verifyManager}=options;
  // Avec la liste, la seule ouverture possible est celle qui vérifie l'autorisation du profil sur ce poste.
  // Avec la clé d'appareil, l'ancienne association n'atteint jamais le SQL, même si le corps n'a pas été lu ici (au-delà
  // de 4 Kio). `pairDevice` est un appel distinct et reste la seule association.
  const base=hotelReceptionHandler({...options,db:{...db,...(rosterEnabled===true?{open:db.openListed}:{}),
    ...(deviceEnabled===true?{pair:async()=>denied}:{})}});
  const page=(()=>{try{const url=new URL(stationPage);
    return url.origin===stationOrigin&&!url.search&&!url.hash&&!url.username?url.href:null;}catch{return null;}})();
  const digest=async(purpose,value)=>hex(await crypto.subtle.digest('SHA-256',bytes('lf366-hotel-'+purpose+'-v1:'+value)));
  let macKey;
  const mac=async()=>macKey??=await crypto.subtle.importKey('raw',unhex(pepper),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const macInput=(at,random)=>bytes('lf366-hotel-challenge-v1:'+stationOrigin+':'+at+':'+random);

  async function issue(){
    const at=String(now()),random=hex(crypto.getRandomValues(new Uint8Array(32)));
    return {ok:true,challenge:at+'.'+random+'.'+hex(await crypto.subtle.sign('HMAC',await mac(),macInput(at,random)))};
  }
  async function resume({id,challenge,signature:proof}){
    const [,at,random,tag]=challenge.match(challengeShape);
    if(!await crypto.subtle.verify('HMAC',await mac(),unhex(tag),macInput(at,random)))return denied;
    const age=now()-Number(at);
    if(age<0||age>=CHALLENGE_MS)return denied;
    const known=await db.deviceKey(id);
    if(known?.ok!==true||!publicKey.test(known.key))return denied;
    const verifier=await crypto.subtle.importKey('raw',unhex(known.key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},verifier,unhex(proof),bytes(resumeMessage(stationOrigin,id,challenge))))return denied;
    return db.deviceResume(id,known.key,await digest('challenge',challenge),new Date(Number(at)+CHALLENGE_MS).toISOString());
  }
  return async request=>{
    const origin=request.headers.get('Origin');
    if(request.method!=='POST'||![managerOrigin,stationOrigin].includes(origin))return base(request);
    let input=null;
    try{input=await peek(request);}catch{/* corps illisible : refus par la passerelle existante */}
    const operation=input&&typeof input==='object'&&!Array.isArray(input)&&typeof input.operation==='string'?input.operation:null;
    const manager=origin===managerOrigin;
    if(operation==='issue-post'&&manager&&page){
      const reply=await base(request);
      if(reply.status!==200)return reply;
      return Response.json({...await reply.json(),station:page},{status:200,headers:reply.headers});
    }
    // Refus explicite de l'ancienne association, avant tout calcul. La garantie est `db.pair` neutralisé plus haut.
    if(operation==='pair'&&!manager&&deviceEnabled===true){
      const probe=await base(new Request(request.url,{method:'OPTIONS',headers:{Origin:origin}}));
      return probe.status===204?Response.json(denied,{status:403,headers:probe.headers}):base(request);
    }
    if(!operation||!Object.hasOwn(shapes,operation))return base(request);
    // Configuration, origine et en-têtes : la passerelle existante reste seule juge.
    const probe=await base(new Request(request.url,{method:'OPTIONS',headers:{Origin:origin}}));
    if(probe.status!==204)return base(request);
    const headers=new Headers(probe.headers);
    const respond=(status,value)=>Response.json(value,{status,headers});
    if(request.headers.get('Content-Type')?.split(';')[0]!=='application/json')return respond(405,denied);
    if(!manager&&request.headers.has('Authorization'))return respond(403,denied);
    const {side,...fields}=shapes[operation];
    if((side==='manager')!==manager||Object.keys(input).length!==Object.keys(fields).length+1||
      !Object.entries(fields).every(([name,valid])=>typeof input[name]==='string'&&valid(input[name])))return respond(400,denied);
    if(operation==='pair-device'){ // point hors de la courbe : refusé avant de consommer le code
      try{await crypto.subtle.importKey('raw',unhex(input.key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);}catch{return respond(400,denied);}
    }
    if((['post-profiles','roster'].includes(operation)?rosterEnabled:deviceEnabled)!==true)return respond(404,denied);
    try{
      let result;
      if(operation==='post-profiles'){
        const auth=await verifyManager(request.headers.get('Authorization'));
        if(!auth)return respond(403,denied);
        result=await db.postProfiles(auth.actor,auth.session,input.id,
          input.profiles==='read'?null:input.profiles==='none'?[]:[...new Set(input.profiles.toLowerCase().split(','))]);
      }else if(operation==='roster')result=await db.roster(await digest('post',input.post));
      else if(operation==='pair-device')result=await db.pairDevice(await digest('pair',input.code),input.key);
      else if(operation==='challenge')result=await issue();
      else result=await resume(input);
      return result?.ok===true?respond(200,result):respond(403,denied);
    }catch{return respond(503,unavailable);}
  };
}

// Textes SQL fixes ; postgres.js lie chaque valeur séparément.
export function hotelReceptionPostDb(sql){
  const query=(statement,values)=>sql.begin(async tx=>{
    await tx.unsafe('set local role rm_hotel_reception_gateway');
    await tx.unsafe("set local statement_timeout='4s'");
    const [row]=await tx.unsafe(statement,values);
    return row?.result;
  });
  return {...hotelReceptionDb(sql),
    postProfiles:(actor,session,post,profiles)=>query(
      "select hotel_reception_roster_private.post_profiles_v1($1::uuid,$2::uuid,$3::uuid,string_to_array($4::text,',')::uuid[]) as result",
      [actor,session,post,profiles&&profiles.join(',')]),
    roster:post=>query("select hotel_reception_roster_private.roster_v1(decode($1,'hex')) as result",[post]),
    openListed:(post,employee,proof)=>query(
      "select hotel_reception_roster_private.open_v1(decode($1,'hex'),$2::uuid,decode($3,'hex')) as result",[post,employee,proof]),
    pairDevice:(code,publicPoint)=>query(
      "select hotel_reception_device_private.pair_v1(decode($1,'hex'),decode($2,'hex')) as result",[code,publicPoint]),
    deviceKey:id=>query('select hotel_reception_device_private.key_v1($1::uuid) as result',[id]),
    deviceResume:(id,publicPoint,challenge,expires)=>query(
      "select hotel_reception_device_private.resume_v1($1::uuid,decode($2,'hex'),decode($3,'hex'),$4::timestamptz) as result",
      [id,publicPoint,challenge,expires]),
  };
}

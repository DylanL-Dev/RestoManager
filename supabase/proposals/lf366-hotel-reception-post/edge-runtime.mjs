// LF366 — configuration de l'entrée Edge rm-hotel-reception. NON DÉPLOYÉE. Tout est fermé par défaut.
// Une valeur inattendue ou incomplète ferme toute la fonction : jamais de mode réduit silencieux.
import {hotelReceptionVerifyManager} from '../lf366-hotel-reception-pin/edge.mjs';
import {hotelReceptionPostDb,hotelReceptionPostHandler} from './edge-post.mjs';

const ref='lykoybacslvmhtzftqsf', project='https://'+ref+'.supabase.co';
export function hotelReceptionConfig(env){
  const name=key=>'RM_HOTEL_RECEPTION_'+key, value=key=>env(name(key))??'';
  if(value('GATEWAY')!=='protected-dev'||env('SUPABASE_URL')!==project||!env('SUPABASE_ANON_KEY'))return null;
  const flags={};
  for(const key of ['DESK','BOOKING','POST','REQUIRE_AAL2']){
    if(!['','off','on'].includes(value(key)))return null;
    flags[key]=value(key)==='on';
  }
  if(flags.BOOKING&&!flags.DESK)return null;
  const stationOrigin=value('STATION_ORIGIN'), stationPage=value('STATION_PAGE');
  // Noms autorisés et clé d'appareil : un seul interrupteur, et la page du poste est alors obligatoire.
  if(flags.POST)try{
    const page=new URL(stationPage);
    if(page.origin!==stationOrigin||page.href!==stationPage||page.search||page.hash||page.username)return null;
  }catch{return null;}
  let database;
  try{
    const url=new URL(value('DATABASE_URL'));
    if(url.protocol!=='postgresql:'||url.username!=='rm_hotel_reception_login'||url.hostname!=='db.'+ref+'.supabase.co'||
      url.pathname!=='/postgres'||!url.password||url.search||url.hash||(url.port&&url.port!=='5432'))return null;
    database=url.href;
  }catch{return null;}
  return {database,requireAal2:flags.REQUIRE_AAL2,publishableKey:env('SUPABASE_ANON_KEY'),handler:{enabled:true,
    deskEnabled:flags.DESK,bookingEnabled:flags.BOOKING,rosterEnabled:flags.POST,deviceEnabled:flags.POST,
    managerOrigin:value('MANAGER_ORIGIN'),stationOrigin,stationPage:flags.POST?stationPage:null,pepper:value('PIN_PEPPER')}};
}
/** Refus de connexion (53300) avant toute transaction : seul cas rejoué. Une opération commencée ne l'est jamais. */
export function boundedAdmission(sql,pause=ms=>new Promise(done=>setTimeout(done,ms))){
  return {async begin(body){
    for(const wait of [250,650,1100,null]){
      let entered=false;
      try{return await sql.begin(tx=>{entered=true;return body(tx);});}
      catch(error){if(entered||wait===null||error?.code!=='53300')throw error;}
      await pause(wait);
    }
  }};
}
/** `connect(url)` ouvre postgres.js ; il n'est jamais appelé si la configuration est fermée. */
export function hotelReceptionRuntime({env,connect,fetcher=fetch}){
  const config=hotelReceptionConfig(env);
  if(!config)return hotelReceptionPostHandler({enabled:false});
  return hotelReceptionPostHandler({...config.handler,db:hotelReceptionPostDb(boundedAdmission(connect(config.database))),
    verifyManager:hotelReceptionVerifyManager({project,publishableKey:config.publishableKey,requireAal2:config.requireAal2,fetcher})});
}

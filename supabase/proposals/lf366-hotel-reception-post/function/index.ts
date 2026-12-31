// LF366 — entrée Edge rm-hotel-reception. PROPOSITION NON DÉPLOYÉE : hors de supabase/functions à dessein.
import postgres from 'npm:postgres@3.4.7';
import {hotelReceptionRuntime} from '../edge-runtime.mjs';

Deno.serve(hotelReceptionRuntime({
  env:(name:string)=>Deno.env.get(name),
  connect:(url:string)=>postgres(url,{ssl:'verify-full',max:1,prepare:false,connect_timeout:5,idle_timeout:1,debug:false,onnotice:()=>{}})
}));

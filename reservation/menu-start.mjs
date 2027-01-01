// #173 lot 5 — démarreur de l'encart « Au menu aujourd'hui », ÉTEINT. Éteint, il ne lit pas la page, ne charge rien et n'appelle rien.
// L'allumer demande l'accord du propriétaire, une adresse de lecture approuvée et les trois fichiers du menu dans les listes de publication.
export const DAILY_MENU=Object.freeze({enabled:false,endpoint:null,allowedOrigin:null,pages:Object.freeze(['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com'])});
const load=()=>import('./menu.mjs?v=rm173-lot5');
export async function startMenu({enabled,endpoint,allowedOrigin,pages}=DAILY_MENU,win=globalThis,module=load){
 if(enabled!==true||!endpoint||!allowedOrigin||!pages.includes(win.location.origin))return null;
 const doc=win.document,sheet=doc.createElement('link');sheet.rel='stylesheet';sheet.href=new URL('./menu.css?v=rm173-lot5',import.meta.url).href;
 // Jamais d'encart sans sa mise en forme.
 const styled=new Promise((yes,no)=>{sheet.onload=yes;sheet.onerror=no});doc.head.append(sheet);
 const [{startDailyMenu}]=await Promise.all([module(),styled]);return startDailyMenu({enabled,endpoint,allowedOrigin,win});
}
// Une panne du menu ne touche jamais la réservation.
if(globalThis.document)void startMenu().catch(()=>{});

'use strict';
// RM-ADD-CLIENT-UX-LOT0 — browser check of the « Charge des arrivées » line in
// the existing booking form insight (fictitious data, no Supabase).
// Usage: node tests/browser/rm-add-client-ux-lot0.cjs [--before] [--shots <dir>]
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const source=fs.readFileSync(path.join(root,'service-v3.js'),'utf8');
const rushIife=source.slice(0,source.indexOf('})();\n(function(){const k=')+5);
const css=fs.readFileSync(path.join(root,'service-v3.css'),'utf8');
const before=process.argv.includes('--before');
const shotsAt=process.argv.indexOf('--shots'),shots=shotsAt>0?process.argv[shotsAt+1]:null;
const views=[['pc',1440,900],['tablette',820,1180],['mobile',390,844]];
(async()=>{
 const browser=await chromium.launch();
 try{
  for(const [name,width,height] of views)for(const theme of ['light','dark'])for(const motion of ['no-preference','reduce']){
   const page=await browser.newPage({viewport:{width,height},reducedMotion:motion});
   await page.setContent(`<!doctype html><html lang="fr" data-theme="${theme}"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main class="panel"><h2>Ajouter un client</h2><div id="availabilityInsight" class="availabilityInsight" aria-live="polite"></div></main></body></html>`);
   await page.addStyleTag({content:css});
   await page.evaluate(()=>{
    const shifts={dinner:{enabled:true,start:'19:00',end:'21:30'}};
    window.ReservationEngine={getShifts:()=>shifts,getShiftsForDate:()=>shifts,isServiceOpen:(d,t)=>t>='19:00'&&t<='21:30',isBlocking:r=>r.status==='reserved',getDefaultDuration:()=>90,rankedTableChoices:()=>[]};
    window.TableStore={get:()=>({tables:[{number:1,capacity:4},{number:2,capacity:4},{number:3,capacity:2}]})};
    history.replaceState(null,'','/v3-connected.html');
   }).catch(()=>{});
   await page.evaluate(()=>{window.RestoSharedDataLoaded=true});// connected: shared threshold not yet synchronised
   await page.addScriptTag({content:rushIife});
   const text=await page.evaluate(legacy=>{
    const insight=document.getElementById('availabilityInsight'),node=(t,c,x)=>{const e=document.createElement(t);e.className=c;e.textContent=x;return e};
    const rush=window.RestoRush.evaluate({date:'2030-01-15',time:'19:30',guests:1},[]);
    if(legacy){insight.append(node('p','rushAvailabilityHint','Charge des arrivées : '+rush.current+' / '+rush.limit+' déjà attendus entre '+rush.range+'.'));if(rush.blocked)insight.append(node('p','availabilityWarning','Seuil conseillé d’arrivées dépassé : ce n’est pas une fermeture du service. Une explication et des horaires alternatifs seront proposés à la validation.'))}
    else{const load=window.RestoRush.describeLoad(rush);if(load){insight.append(node('p','rushAvailabilityHint',load.hint));if(load.warning)insight.append(node('p','availabilityWarning',load.warning))}}
    return insight.innerText;
   },before);
   const label=`${name} ${width}px ${theme} ${motion}`;
   if(before)assert.match(text,/undefined \/ undefined/,'reproduction '+label);
   else{
    assert.doesNotMatch(text,/undefined|NaN/,label);assert.doesNotMatch(text,/Seuil conseillé d’arrivées dépassé/,label);assert.match(text,/pas encore synchronisé/,label);
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);assert.equal(overflow,false,'no horizontal overflow '+label);
   }
   if(shots&&motion==='no-preference')await page.locator('main').screenshot({path:path.join(shots,`${before?'avant':'apres'}-${name}-${theme}.png`)});
   console.log('ok',before?'avant':'après',label);
   await page.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});

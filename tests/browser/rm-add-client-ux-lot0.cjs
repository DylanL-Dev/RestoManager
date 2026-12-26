'use strict';
// #400: actual current booking form, CSS and engine; isolated browser with synthetic boundary responses.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),read=name=>fs.readFileSync(path.join(root,name),'utf8');
const source=read('service-v3.js'),html=read('v3-connected.html');
function extract(start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a);return source.slice(a,b)}
const refresh=extract('function refreshAvailability(){','function showBookingSuccess(');
const submit=extract("$('bookingForm').addEventListener('submit',async event=>{",'function applyTableSnapshot(');
const views=[['pc',1440,900],['tablette',820,1180],['mobile',390,844]];
const before=process.argv.includes('--before');
(async()=>{
 const browser=await chromium.launch(process.env.QA_CHROMIUM?{executablePath:process.env.QA_CHROMIUM,args:['--no-sandbox']}:{});
 try{
 for(const [name,width,height] of views)for(const theme of ['light','dark'])for(const motion of ['no-preference','reduce']){
  const page=await browser.newPage({viewport:{width,height},reducedMotion:motion,colorScheme:theme});
  let network=0;
  await page.route('**/*',route=>{if(route.request().url()==='http://qa.invalid/lot0')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="fr"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"></head><body><main id="qa-root"></main></body></html>'});network++;return route.abort()});
  await page.goto('http://qa.invalid/lot0');
  await page.evaluate(({html,theme})=>{
   document.documentElement.dataset.theme=theme;
   const parsed=new DOMParser().parseFromString(html,'text/html'),form=parsed.getElementById('reservationForm')||parsed.getElementById('bookingForm');
   if(!form)throw Error('existing form not found');
   document.getElementById('qa-root').append(document.importNode(form,true));
   document.querySelectorAll('#qa-root [hidden]').forEach(x=>{if(x.id==='reservationForm')x.hidden=false});
   const panel=document.getElementById('reservationForm');if(panel){panel.style.display='block';panel.open=true}
  },{html,theme});
  await page.addStyleTag({content:read('service-v3.css')});
  await page.addScriptTag({content:read('reservation-engine.js')});
  await page.addScriptTag({content:read('booking-availability.js')});
  await page.addScriptTag({content:`
    const $=id=>document.getElementById(id);
    const node=(tag,cls,txt)=>{const e=document.createElement(tag);e.className=cls;if(txt!==undefined)e.textContent=txt;return e};
    const plan={tables:[{number:1,capacity:4,capacityMin:1}]};
    window.TableStore={get:()=>plan};window.RestoSharedReservations=[];window.RestoSupabaseReady=true;
    window.RestoSharedHours={duration:90,shifts:{lunch:{enabled:true,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'19:00',end:'21:30'}},weeklySchedule:{
      saturday:{lunch:{enabled:false,start:'12:00',end:'14:30'},dinner:{enabled:true,start:'18:00',end:'21:45'}},
      sunday:{lunch:{enabled:false,start:'12:00',end:'14:30'},dinner:{enabled:false,start:'19:00',end:'21:30'}}
    }};
    window.RestoTableChoices={refresh(){}};window.RestoFusion={pairs:()=>[]};
    let reason='shared_limit_pending';window.__setReason=x=>{reason=x};
    window.RestoRush={evaluate:()=>reason?({invalid:true,blocked:true,reason}):({invalid:false,blocked:false,current:0,limit:10,range:'18:00 – 19:00'}),confirm:async()=>false};
    window.__writes=0;window.RestoCreateSharedBooking=async()=>{window.__writes++;throw Error('write not allowed in isolated recipe')};
    const bookingToday=()=> '2026-12-25',bookingNowTime=()=> '10:00';
    const readReservations=()=>ReservationEngine.normalizeReservations(window.RestoSharedReservations);
    ${refresh}
    ${submit}
    window.__refresh=refreshAvailability;
  `});
  const base=await page.evaluate(()=>{
   $('bookingDate').value='2026-12-26';$('bookingTime').value='12:30';$('bookingGuests').value='1';
   $('bookingType').value='hotel';$('bookingHotelRoom').value='999';$('bookingClient').value='Client fictif';
   window.__refresh();return {text:$('availabilityInsight').textContent,state:$('bookingTable').dataset.availabilityState};
  });
  const label=`${name} ${width}px ${theme} ${motion}`;
  if(before){assert.match(base.text,/19:00–21:30/,label+' old generic hours');await page.close();continue}
  assert.equal(base.state,'out_of_service',label);assert.match(base.text,/18:00–21:45/,label);assert.doesNotMatch(base.text,/12:00–14:30|19:00–21:30|undefined|NaN/,label);
  const closed=await page.evaluate(()=>{$('bookingDate').value='2026-12-27';window.__refresh();return $('availabilityInsight').textContent});
  assert.match(closed,/aucun service configuré/,label);assert.doesNotMatch(closed,/19:00–21:30|12:00–14:30/,label);
  for(const [reason,preview,feedback] of [
   ['shared_limit_pending',/Seuil d’arrivées en attente de synchronisation/,/seuil.*synchronisation.*Réessayez/i],
   ['capacity_pending',/Capacité ouverte en cours de vérification/,/capacité ouverte.*vérification.*Réessayez/i]
  ]){
   const state=await page.evaluate(reason=>{
    window.__setReason(reason);$('bookingDate').value='2026-12-26';$('bookingTime').value='18:30';window.__refresh();
    return {text:$('availabilityInsight').textContent,state:$('bookingTable').dataset.availabilityState};
   },reason);
   assert.equal(state.state,'available',label);assert.match(state.text,preview,label);
   assert.doesNotMatch(state.text,/undefined|NaN|Seuil conseillé d’arrivées dépassé/,label);
   await page.evaluate(()=>$('bookingForm').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
   await page.waitForFunction(()=>document.getElementById('bookingFeedback').textContent.length>0);
   const after=await page.evaluate(()=>({text:$('bookingFeedback').textContent,time:$('bookingTime').value,writes:window.__writes}));
   assert.match(after.text,feedback,label);assert.equal(after.time,'18:30',label);assert.equal(after.writes,0,label);
  }
  const valid=await page.evaluate(()=>{window.__setReason(null);window.__refresh();return $('availabilityInsight').textContent});
  assert.match(valid,/Charge des arrivées : 0 \/ 10 déjà attendus entre 18:00 – 19:00/,label);
  assert.doesNotMatch(valid,/undefined|NaN|Seuil conseillé d’arrivées dépassé/,label);
  assert.equal(await page.locator('#availabilityInsight').isVisible(),true,label+' visible insight');
  assert.equal(await page.locator('#bookingFeedback').isVisible(),true,label+' visible feedback');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,label+' no overflow');
  assert.equal(network,0,label+' zero unexpected network');
  console.log('PASS',label);await page.close();
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});

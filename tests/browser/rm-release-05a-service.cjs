const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {open,server}=require('./rm013a-management.cjs');
(async()=>{let b;try{await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;b=await chromium.launch({headless:true});
for(const width of [390,768,1440]){
const {page,context,errors}=await open(b,origin,width,'fb_admin',{configure:s=>s.capabilities.express_service=1,time:'2032-11-08T19:00:00Z'});
if(width===390){for(const mode of ['light','dark']){
await page.evaluate(mode=>document.documentElement.dataset.theme=mode,mode);
const button=page.locator('#mobileAccountToggle'); const menu=page.locator('.mobileAccountMenu');
await button.click(); await menu.waitFor();
const bounds=await menu.boundingBox(); assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width+1);
assert.ok(await menu.locator('button').evaluateAll(bs=>bs.every(b=>getComputedStyle(b).display==='none'||b.getBoundingClientRect().height>=44)));
await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'}); console.log('PASS menu',mode,width);
}}
if(width===1440){
 await page.locator('#rmExpress').waitFor({state:'attached'});
 await page.evaluate(()=>{
 window.RestoSharedDataLoaded=true;
 window.RestoExpressSnapshotRestaurantId=window.RestoNotificationContext.restaurantId;
 window.RestoSyncState='ok';
 window.RestoSharedReservations=[{id:'sample-arrival',date:'2032-11-08',time:'20:00',client:'Arrivée fictive',status:'arrived',tables:[],guests:2}];
 window.dispatchEvent(new Event('restomanager:supabase-snapshot'));
 });
 const launch=page.locator('.sidebar .rmExpressLaunch');
 await launch.click();
 assert.equal(await page.locator('[data-arrived-record]').count(),1);
 assert.equal(await page.locator('[data-arrival-category="arrived"]').count(),0);
 assert.equal(await page.locator('[data-arrival-category="upcoming"]').count(),0);
 console.log('PASS Coup de feu retains actionable synthetic arrival without empty groups');
}
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);await context.close();console.log('PASS authenticated UI mock layout',width);
}}finally{await b?.close();server.closeAllConnections();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});

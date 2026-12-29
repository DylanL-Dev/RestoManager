'use strict';
// LF-BRAND-01 (#394) : inscription, Créateur et simulation. Pages réelles, connexion Créateur neutralisée, aucune donnée réelle, aucun réseau.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),out=path.resolve(process.env.BROWSER_ARTIFACTS||'test-results/lf-brand-01-surfaces');
const axeSource=fs.readFileSync(path.join(root,'node_modules/axe-core/axe.min.js'),'utf8');
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
const requests=[];
const server=http.createServer((req,res)=>{
 requests.push(req.method);const file=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
 if(!file.startsWith(root+path.sep)){res.writeHead(403);return res.end();}
 fs.readFile(file,(error,body)=>{if(error){res.writeHead(404);return res.end();}res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(body);});
});
const SCREENS=['inscription','creator','console','rm0173-simulation'];
async function check(page,name,dark){
 const m=await page.evaluate(()=>{
  const seen=e=>e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const logos=[...document.querySelectorAll('.lfBrand img')].filter(seen).filter(i=>{const r=i.getBoundingClientRect();return r.right>0;});
  const small=[...document.querySelectorAll('.lfPublic .login-link,.lfPublic .form-footer a,.lfPublic .pilot-footer a,.lfPublic .next-button,.lfCreator .loginCard button,.lfCreator .loginCard input,.lfCreator .loginBack,.lfCreator .ownerIconButton,.lfCreator .ownerQuickAccess')].filter(seen).filter(e=>e.getBoundingClientRect().height<43.5).map(e=>e.id||e.className||e.textContent.trim());
  return {logos:logos.map(i=>({file:i.currentSrc.split('/').pop(),ok:i.naturalWidth>0,width:i.getBoundingClientRect().width,ratio:i.getBoundingClientRect().width/i.getBoundingClientRect().height})),small,over:document.documentElement.scrollWidth-innerWidth,text:document.body.innerText,title:document.title};
 });
 assert.ok(m.over<=1,name+' débordement '+m.over);assert.deepEqual(m.small,[],name+' cibles tactiles');
 assert.doesNotMatch(m.text+m.title,/resto\s?manager/i,name+' ancienne marque');assert.match(m.title,/LiveFloor/);
 for(const logo of m.logos){
  assert.ok(logo.ok,name+' logo chargé');if(logo.file==='favicon.svg')continue;
  assert.equal(logo.file,`livefloor-horizontal-couleur-fond-${dark?'sombre':'clair'}.svg`,name);
  assert.ok(logo.width>=110&&Math.abs(logo.ratio-1141/256)<.06,name+' logo '+JSON.stringify(logo));
 }
 await page.evaluate(axeSource);
 const issues=await page.evaluate(async()=>(await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>v.id+' '+v.nodes.map(n=>n.target+' '+(n.any[0]?.message||'')).join(' | ')));
 assert.deepEqual(issues,[],name+' accessibilité');
 return m.logos.length;
}
(async()=>{let browser;try{
 fs.mkdirSync(out,{recursive:true});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const jobs=[360,390,820,1440].flatMap(width=>['light','dark'].map(theme=>async()=>{
  const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce',locale:'fr-FR',serviceWorkers:'block'}),errors=[],foreign=[];
  await context.route('**/*',route=>{const url=new URL(route.request().url());
   if(url.origin!==origin){foreign.push(url.href);return route.abort();}
   if(url.pathname==='/creator-auth.js')return route.fulfill({contentType:'text/javascript',body:'// Connexion neutralisée : présentation seule.'});
   return route.continue();});
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  for(const screen of SCREENS){
   const name=screen+' '+width+' '+theme;
   if(screen==='console'){
    await page.evaluate(()=>{document.getElementById('loginPanel').hidden=true;document.getElementById('ownerPanel').hidden=false});
    if(theme==='dark')await page.locator('#ownerThemeToggle').click();
    if(width<=760)assert.equal(await page.locator('#ownerNavToggle').isVisible(),true);
    await check(page,name,true);
    if(width===1440){
     assert.deepEqual(await page.locator('.ownerNavigation button>span:not(.ownerNavIcon)').evaluateAll(l=>l.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent)),[],'Libellés du menu entiers');
     assert.equal(await page.locator('.ownerSidebar .lfMark').isVisible(),false);await page.locator('#ownerSidebarCollapse').click();
     assert.deepEqual(await page.locator('.ownerSidebar .lfBrand img').evaluateAll(l=>l.map(i=>i.getClientRects().length>0)),[false,true],'Menu réduit : symbole seul');
     assert.ok((await page.locator('.ownerSidebar .lfMark').boundingBox()).width>=32);await page.locator('#ownerSidebarCollapse').click();
    }
   }else{await page.goto(origin+'/'+screen+'.html');assert.equal(await check(page,name,theme==='dark'),1,name+' un seul logo');}
   if(screen==='inscription'){
    // Parcours fictif jusqu'au récapitulatif : rien n'est envoyé.
    await page.locator('label:has(input[value="independent"])').click();await page.locator('#nextStep').click();
    await page.locator('#businessName').fill('Restaurant fictif');await page.locator('#businessCity').fill('Ville fictive');await page.locator('#businessSiret').fill('13002526500013');await page.locator('#businessEmail').fill('demo@example.test');
    await check(page,name+' étape 2',theme==='dark');await page.locator('#nextStep').click();await page.locator('#stepPreview').waitFor();
    assert.equal(await page.locator('#submitRegistration').isDisabled(),true,'Inscription toujours fermée');await check(page,name+' étape 3',theme==='dark');
   }
   if(screen==='rm0173-simulation'){
    await page.locator('#pilotCreate').click();await page.locator('#pilotConfirmEmail').click();await page.locator('#pilotRootTab').click();
    assert.match(await page.locator('#pilotRestaurantState').innerText(),/Actif/);await check(page,name+' vue Créateur fictive',theme==='dark');
   }
   if([390,820,1440].includes(width))await page.screenshot({path:path.join(out,screen+'-'+width+'-'+theme+'.png'),animations:'disabled'});
  }
  assert.deepEqual(errors,[]);assert.deepEqual(foreign,[],'Aucun appel externe');await context.close();
  console.log('PASS LF-BRAND-01 inscription, Créateur, simulation '+width+' '+theme);
 }));
 await Promise.all(Array.from({length:4},async()=>{while(jobs.length)await jobs.shift()()}));
 assert.ok(requests.every(method=>method==='GET'),'Aucune écriture');
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}})().catch(error=>{console.error(error);process.exitCode=1});

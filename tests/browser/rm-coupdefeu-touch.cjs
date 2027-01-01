'use strict';
// #465 : dans Coup de feu sur téléphone, la fiche ne glisse plus sous le doigt.
// Vraie page, données fictives. rm-ux-pack.js mesure la barre du bas au chargement (72 px), puis une seconde fois 1 s après.
// Le test retient cette seconde mesure, celle du produit, et la laisse partir entre le contact et le lever du doigt.
// Les contrôles « marge forcée » écrivent 72 px à la main : complément, pas preuve de la course réelle.
const assert=require('node:assert/strict'),{chromium}=require('playwright'),fixture=require('./rm013a-management.cjs');
const NAV=72,SHEET=8,FEEDBACK=24;
const hold=()=>{const later=window.setTimeout;window.setTimeout=function(run,delay,...rest){if(run?.name==='bottomOffset'&&delay===1000){window.__measure=run;return 0}return later.call(window,run,delay,...rest)};window.__slides=0;addEventListener('animationstart',e=>{if(e.animationName==='cf-sheet')window.__slides++},true)};
const near=(value,wanted,label)=>assert.ok(Math.abs(value-wanted)<1,`${label} : ${value} px au lieu de ${wanted}`);
const offset=page=>page.evaluate(()=>document.documentElement.style.getPropertyValue('--rm-bottom-offset'));
const force=page=>page.evaluate(nav=>document.documentElement.style.setProperty('--rm-bottom-offset',nav+'px'),NAV);
const still=(page,selector)=>page.evaluate(selector=>Promise.all(document.querySelector(selector).getAnimations({subtree:true}).filter(a=>a.effect.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))),selector);
/** Espace entre le bas de l'élément et le bas de l'écran, une fois ses animations terminées. */
const gap=async(page,selector)=>{await still(page,selector);return page.evaluate(selector=>innerHeight-document.querySelector(selector).getBoundingClientRect().bottom,selector)};
const nav=page=>page.evaluate(()=>{const r=document.querySelector('.mobileBottomNav').getBoundingClientRect();return {height:Math.round(r.height),bottom:Math.round(innerHeight-r.bottom)}});
const choose=async(view,room)=>{await view.getByRole('searchbox').fill(room);await view.locator('[data-arrivals]').getByRole('button',{name:new RegExp('Ch. '+room)}).click();await view.locator('[data-booking] h2').filter({hasText:room}).waitFor();await view.locator('[data-suggestions] button').first().waitFor();
 await view.page().waitForFunction(()=>{const root=document.querySelector('#rmExpress'),card=root.querySelector('[data-reservation]');return root.dataset.rmStep==='table'&&card.getClientRects().length&&getComputedStyle(card).position==='fixed'})};
(async()=>{let browser;const {server}=fixture,failures=[];let count=0;try{
 server.keepAliveTimeout=0;await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
 const jobs=['light','dark'].flatMap(theme=>[false,true].map(reduced=>async()=>{
  const name=`390 px ${theme} ${reduced?'mouvement réduit':'mouvement normal'}`,check=async(label,run)=>{count++;try{await run();console.log('PASS '+name+' : '+label)}catch(error){failures.push(error);console.log('FAIL '+name+' : '+label+' — '+String(error.message).split('\n')[0])}};
  const {page,context,errors}=await fixture.open(browser,origin,390,'fb_admin',{height:844,colorScheme:theme,virtualDevOrigin:true});page.setDefaultTimeout(8000);
  await page.addInitScript(hold);await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference',colorScheme:theme});await page.reload();await page.waitForFunction(()=>window.RestoSupabaseReady===true);
  await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;window.RestoScreens.show('reservations')},theme);
  // Point de départ exigé : barre visible et mesurée, seconde mesure du produit encore à venir.
  assert.equal(await offset(page),NAV+'px',name);assert.deepEqual(await nav(page),{height:NAV,bottom:0},name);assert.equal(await page.evaluate(()=>typeof window.__measure),'function',name);
  const view=page.locator('#rmExpress'),fiche='#rmExpress [data-reservation]',handle=view.locator('.cf-handle'),expanded=()=>handle.getAttribute('aria-expanded');
  const enter=async()=>{await page.evaluate(()=>window.RestoScreens.show('tables'));const account=page.locator('#mobileAccountToggle');if(await account.isVisible())await account.click();await page.locator('.rmdk-modes:visible [data-act="rush"]').or(page.locator('button:visible').filter({hasText:/^\s*Mode Coup de feu/})).first().click();await view.getByRole('button',{name:'Simuler un service'}).click();await view.getByText('Simulation · données fictives').waitFor()};
  await enter();await choose(view,'214');
  await check('ouverture de la fiche : glissement gardé, sauf mouvement réduit',async()=>{if(reduced)assert.equal(await page.evaluate(()=>window.__slides),0);else await page.waitForFunction(()=>window.__slides>0)});
  await check('fiche posée en bas avant la seconde mesure',async()=>{assert.equal(await offset(page),NAV+'px');near(await gap(page,fiche),SHEET,'espace sous la fiche')});
  await check('vrai contact pendant la seconde mesure : la fiche ne bouge pas, la poignée répond',async()=>{
   await still(page,fiche);const cdp=await context.newCDPSession(page),box=await handle.boundingBox(),point={x:box.x+box.width/2,y:box.y+box.height/2};
   await page.evaluate(()=>{window.__touch=[];for(const type of ['touchstart','touchend','click'])addEventListener(type,e=>{const on=e.target instanceof Element?e.target:document.documentElement;window.__touch.push([type,on.closest('.cf-handle')?'poignée':'autre : '+(on.closest('button')?.textContent||on.getAttribute('class')||on.nodeName).trim().replace(/\s+/g,' ').slice(0,40),e.isTrusted])},{capture:true,passive:true})});
   assert.equal(await expanded(),'true');const before=(await page.locator(fiche).boundingBox()).y;
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
   await page.evaluate(()=>{window.__measure()});await page.evaluate(()=>new Promise(done=>{const a=new Animation(new KeyframeEffect(null,null,1));a.play();a.ready.then(()=>{a.cancel();done()})}));
   const after=(await page.locator(fiche).boundingBox()).y;await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await page.waitForFunction(()=>window.__touch.some(([type])=>type==='click'));const touch=await page.evaluate(()=>window.__touch);await cdp.detach();
   assert.equal(await offset(page),'0px','la seconde mesure a bien eu lieu');
   assert.deepEqual([after-before,touch,await expanded()],[0,[['touchstart','poignée',true],['touchend','poignée',true],['click','poignée',true]],'false'],'déplacement, évènements, aria-expanded '+JSON.stringify([after-before,touch,await expanded()]));
  });
  await check('clavier : Entrée puis Espace, focus gardé',async()=>{
   for(const key of ['Enter','Space']){const was=await expanded();await handle.focus();await page.keyboard.press(key);assert.equal(await expanded(),was==='true'?'false':'true',key);assert.equal(await handle.evaluate(e=>document.activeElement===e),true,key)}
  });
  if(await expanded()==='false')await handle.evaluate(e=>e.click());
  await check('rotation aller et retour : fiche en bas, vrai tap',async()=>{
   await page.setViewportSize({width:844,height:390});await page.waitForTimeout(100);await page.setViewportSize({width:390,height:844});await page.waitForTimeout(100);
   near(await gap(page,fiche),SHEET,'espace sous la fiche');const was=await expanded();await handle.tap();assert.equal(await expanded(),was==='true'?'false':'true');await handle.tap();assert.equal(await expanded(),was);
  });
  await check('marge forcée : fiche, encoche du téléphone',async()=>{
   await force(page);near(await gap(page,fiche),SHEET,'espace sous la fiche');
   const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{bottom:34}});
   try{near(await gap(page,fiche),SHEET+34,'espace sous la fiche avec encoche')}finally{await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{}});await cdp.detach()}
  });
  await check('marge forcée : fiche de passage',async()=>{
   const passage='#rmExpress [data-passage]';await view.getByRole('button',{name:'Passage',exact:true}).evaluate(button=>button.click());await page.locator(passage).waitFor();
   try{await force(page);near(await gap(page,passage),SHEET,'espace sous le passage')}finally{await page.locator(passage+' [data-action="dismiss-sheet"]').click();await page.locator(passage).waitFor({state:'hidden'})}
  });
  await check('marge forcée : message de confirmation',async()=>{
   await choose(view,'214');await view.locator('[data-suggestions] button').first().tap();await page.waitForFunction(()=>document.activeElement?.dataset.action==='install');await page.keyboard.press('Enter');
   await page.locator('#rmExpress .rmExpressFeedback.cf-show').waitFor();await force(page);near(await gap(page,'#rmExpress .rmExpressFeedback'),FEEDBACK,'espace sous le message');
  });
  await check('retour aux autres écrans : barre visible, marge de la racine intacte',async()=>{
   await force(page);await view.locator('[data-action="close"]').evaluate(button=>button.click());await page.waitForFunction(()=>!document.documentElement.classList.contains('rmExpressActive'));await page.evaluate(()=>window.RestoScreens.show('reservations'));
   assert.deepEqual(await nav(page),{height:NAV,bottom:0});assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--rm-bottom-offset').trim()),NAV+'px');
   await page.setViewportSize({width:391,height:844});await page.waitForFunction(nav=>document.documentElement.style.getPropertyValue('--rm-bottom-offset')===nav+'px',NAV);
  });
  await check('aucune erreur de page',async()=>assert.deepEqual(errors,[],errors.join(' | ')));
  await context.unrouteAll({behavior:'ignoreErrors'});await context.close();
 }));
 await Promise.all(Array.from({length:2},async()=>{while(jobs.length)await jobs.shift()()}));
 console.log(`${count-failures.length}/${count} contrôles tactiles Coup de feu réussis`);if(failures.length)process.exitCode=1;
}catch(error){console.error(error);process.exitCode=1;
}finally{await Promise.all((browser?.contexts()??[]).map(context=>context.unrouteAll({behavior:'ignoreErrors'}).catch(()=>{})));await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}})().catch(error=>{console.error(error);process.exitCode=1});

'use strict';
// The browser exercises the real adapter with a simulated broker. Every
// request is intercepted and fulfilled in the test process.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {chromium} = require('playwright');

const root = join(__dirname,'../..');
const origin = 'https://dev.livefloor.fr';
const api = 'https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/lf401-staff-recovery';
const callback = '/staff-recovery.html';
const proof = 'p'.repeat(43), grant = 'g'.repeat(43);
const password = 'Fictif-test-401-fort';
const sourceFiles = new Map([
  ['/client.mjs','ui/staff-recovery/client.mjs'],
  ['/contract.mjs','ui/staff-recovery/contract.mjs']
]);
const html = `<!doctype html><html lang="fr"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer">
<main><h1>Récupération du compte</h1><form id="request"><label>Adresse professionnelle
<input name="email" type="email" required></label><button>Demander le lien</button></form>
<button id="verify" type="button" hidden>Vérifier le lien</button>
<form id="reset" hidden><label>Nouveau mot de passe <input name="password" type="password" autocomplete="new-password"></label>
<label>Confirmer <input name="confirmation" type="password" autocomplete="new-password"></label>
<button>Changer le mot de passe</button></form><p role="status"></p></main>
<script type="module">
import {recoveryClient} from '/client.mjs';
const adapter=recoveryClient({location,history});
const verify=document.querySelector('#verify'), request=document.querySelector('#request');
const reset=document.querySelector('#reset'), status=document.querySelector('[role=status]');
request.hidden=location.pathname.endsWith('staff-recovery.html');
verify.hidden=!adapter.hasLink;
if(request.hidden&&!adapter.hasLink)status.textContent='Lien invalide';
verify.onclick=async()=>{const result=await adapter.open();if(result.state==='busy')return;
 verify.hidden=true;reset.hidden=result.state!=='ready';status.textContent=reset.hidden?'Lien invalide':'Lien vérifié';
 if(!reset.hidden)reset.elements.password.focus();};
request.onsubmit=async e=>{e.preventDefault();await adapter.request(request.elements.email.value);
 status.textContent='Si votre adresse permet la récupération, un lien vous sera envoyé.';};
reset.onsubmit=async e=>{e.preventDefault();const result=await adapter.finish(reset.elements.password.value,reset.elements.confirmation.value);
 if(result.state==='busy')return;
 if(result.state==='password'){status.textContent='Vérifiez les deux mots de passe.';return;}
 reset.reset();reset.hidden=true;status.textContent=result.state==='changed'?'Mot de passe modifié':'Lien invalide';};
</script>`;

(async()=>{
  const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{})});
  try {
    for(const width of [1440,820,390]) {
      const context = await browser.newContext({
        viewport:{width,height:900},isMobile:width<500,hasTouch:width<1000,
        colorScheme:width===820?'dark':'light',reducedMotion:'reduce',serviceWorkers:'block'
      });
      const calls = [];
      let opened = false, consumed = false;
      await context.route('**/*',async route=>{
        const url = new URL(route.request().url());
        if (url.href===api) {
          const payload = route.request().postDataJSON();
          assert.equal(await route.request().headerValue('authorization'),null);
          assert.equal(await route.request().headerValue('cookie'),null);
          calls.push(payload.operation);
          let value={state:'invalid'};
          if (payload.operation==='request') value={state:'requested'};
          if (payload.operation==='open' && payload.proof===proof && !opened) {
            opened=true;value={state:'ready',grant};
          }
          if (payload.operation==='finish' && payload.grant===grant && !consumed) {
            consumed=true;value={state:'changed'};
          }
          return route.fulfill({json:value,headers:{'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'}});
        }
        if (url.origin!==origin) return route.abort();
        if (sourceFiles.has(url.pathname)) {
          return route.fulfill({contentType:'text/javascript',body:readFileSync(join(root,sourceFiles.get(url.pathname)))});
        }
        return route.fulfill({contentType:'text/html',body:html});
      });
      await context.addInitScript(()=>{
        localStorage.setItem('root-session-fictitious','existing-root');
        localStorage.setItem('staff-session-fictitious','existing-staff');
      });
      const page = await context.newPage();
      await page.goto(origin+'/login.html');
      await page.getByLabel('Adresse professionnelle').fill('staff@lf401.example.org');
      await page.getByRole('button',{name:'Demander le lien'}).press('Enter');
      await page.getByRole('status').filter({hasText:'Si votre adresse'}).waitFor();
      await page.goto(origin+callback+'?token_hash=fictitious#access_token=fictitious');
      await page.getByText('Lien invalide',{exact:true}).waitFor();
      assert.equal(page.url(),origin+callback);
      assert.equal(await page.getByLabel('Nouveau mot de passe').isVisible(),false);
      assert.deepEqual(calls,['request']);
      await page.goto(origin+'/login.html');
      await page.goto(origin+callback+'#recover='+proof);
      const verify = page.getByRole('button',{name:'Vérifier le lien'});
      await verify.waitFor();
      assert.equal(page.url(),origin+callback);
      assert.equal(await page.getByLabel('Nouveau mot de passe').isVisible(),false);
      await verify.press('Enter');
      await page.getByText('Lien vérifié',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('Nouveau mot de passe').evaluate(input=>document.activeElement===input),true);
      await page.getByLabel('Nouveau mot de passe').fill(password);
      await page.getByLabel('Confirmer').fill('Autre valeur');
      const change=page.getByRole('button',{name:'Changer le mot de passe'});
      await change.press('Enter');
      await page.getByText('Vérifiez les deux mots de passe.',{exact:true}).waitFor();
      assert.deepEqual(calls,['request','open']);
      await page.getByLabel('Confirmer').fill(password);
      await page.locator('#reset').evaluate(form=>{form.requestSubmit();form.requestSubmit();});
      await page.getByText('Mot de passe modifié',{exact:true}).waitFor();
      assert.deepEqual(calls,['request','open','finish']);
      await page.goto(origin+'/login.html');
      await page.goto(origin+callback+'#recover='+proof);
      await verify.press('Enter');
      await page.getByText('Lien invalide',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('Nouveau mot de passe').isVisible(),false);
      assert.deepEqual(await page.evaluate(()=>[localStorage.getItem('root-session-fictitious'),
        localStorage.getItem('staff-session-fictitious'),Object.keys(sessionStorage)]),['existing-root','existing-staff',[]]);
      await context.close();
    }
    console.log('PASS Chromium adapter on desktop, tablet and mobile, keyboard, URL cleanup, stored sessions ignored, double submit and replay');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error.message);process.exitCode=1;});

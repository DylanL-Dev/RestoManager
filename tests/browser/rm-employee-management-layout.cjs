'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');

const root = path.resolve(__dirname,'../..');
const shell = '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><main id="mount" style="max-width:1100px;margin:auto"></main><script type="module">import {mountEmployeeManagement} from "/ui/employee/rm-employee-manager.mjs";await mountEmployeeManagement(document.querySelector("#mount"),{auth:{getSession:async()=>({data:{session:{user:{id:"fixture"},access_token:"fixture"}}})}},"fixture")</script></html>';
const fixture = {ok:true,available:1,profiles:[{id:'p1',name:'Serveur démo',role:'server',rank:'a'}],
  ranks:[{id:'a',name:'Terrasse',color:'#e9b872'}],service:{key:'dinner',day:'2026-12-19'},
  posts:[{id:'e1',name:'iPad accueil',state:'active'}]};
const service = {ok:true,at:'2026-12-19T18:30:00Z',service:{day:'2026-12-19',key:'dinner'},
  rights:{employeeId:'p1',displayName:'Serveur démo',role:'server',roleLabel:'Serveur',
  rank:{id:'a',name:'Terrasse'},scopes:['mine'],defaultScope:'mine',can:{}},reservations:[],notifications:[],tables:[],links:[],counts:{waiting:0,seated:0}};
let allowClose = false;
const assets = new Set(['/lucide-local.js','/employee-station.html','/ui/employee/rm-employee-station.mjs','/ui/employee/rm-employee-station.css',
  '/reservation-details.js','/service-v3-express-data.mjs','/ui/tokens.css','/ui/employee/rm-employee-ui.css','/ui/employee/rm-employee-manager.css',
  '/ui/employee/rm-employee-manager.mjs','/ui/employee/rm-employee-api.mjs','/ui/employee/rm-employee-ui.mjs',
  '/ui/employee/rm-employee-session.mjs']);
const server = http.createServer(async(req,res)=>{
  const pathname = new URL(req.url,'http://127.0.0.1').pathname;
  if (pathname === '/') return res.writeHead(200,{'Content-Type':'text/html'}).end(shell);
  if (pathname === '/functions/v1/rm-employee') {
    let json = ''; for await (const chunk of req) json += chunk;
    const {operation} = JSON.parse(json);
    const result = operation === 'close' ? (allowClose ? {ok:true} : {ok:false,code:'unavailable'})
      : operation === 'snapshot' ? service : operation === 'profiles'
        ? {ok:true,profiles:[{id:'p1',displayName:'Serveur démo',role:'server'}]} : fixture;
    return res.writeHead(result.ok?200:503,{'Content-Type':'application/json'}).end(JSON.stringify(result));
  }
  if (!assets.has(pathname)) return res.writeHead(404).end();
  res.writeHead(200,{'Content-Type':pathname.endsWith('.css')?'text/css':pathname.endsWith('.html')?'text/html':'text/javascript'})
    .end(await fs.readFile(path.join(root,pathname.slice(1))));
});
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
    for (const [width,height] of [[390,844],[834,1112],[1024,768],[1440,960]]) {
      const page = await browser.newPage({viewport:{width,height},hasTouch:width<1100});
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.locator('#manageEmployees > summary').click();
      await page.getByRole('heading',{name:'Appareils de service'}).waitFor();
      await page.getByLabel('Nom de l’appareil').waitFor();
      assert.equal(await page.getByLabel('Nom de l’employé').isVisible(),false);
      assert.equal(await page.getByLabel('Rang du service').isVisible(),false);
      const profile = page.locator('.rmtm-profile-settings > summary');
      await profile.focus(); await profile.press('Enter');
      await page.getByLabel('Rang du service').waitFor();
      await page.getByRole('button',{name:'Révoquer le profil'}).click();
      await page.getByRole('button',{name:'Confirmer la révocation'}).waitFor();
      await page.getByRole('button',{name:'Annuler',exact:true}).click();
      for (const theme of ['light','dark']) {
        await page.evaluate(value=>{document.documentElement.dataset.theme=value;},theme);
        await page.locator('.rmtm-columns').evaluate(node=>document.fonts.ready);
        assert.equal(await page.locator('.rmtm-columns').evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
        assert.ok((await profile.boundingBox()).height>=44);
        const cols = await page.locator('.rmtm-columns').evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length);
        assert.equal(cols,width>=1024?2:1);
        console.log('PASS Gestion '+width+'×'+height+' '+theme);
      }
      await page.close();
    }
    const page = await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(4000); page.on('pageerror',err=>console.error(err.message)); page.on('response',resp=>{if(resp.status()===404) console.error('missing '+new URL(resp.url()).pathname);});
    await page.goto('http://127.0.0.1:'+server.address().port+'/employee-station.html');
    await page.evaluate(()=>{
      localStorage.setItem('restomanager.employee.post','fixture-post');
      sessionStorage.setItem('restomanager.employee.session','fixture-session');
    });
    await page.reload();
    await page.getByRole('button',{name:'Verrouiller',exact:true}).click();
    await page.getByText(/Fermeture non confirmée/).waitFor();
    assert.equal(await page.locator('.rmemp-keys').count(),0);
    await page.reload();
    await page.getByText(/Fermeture non confirmée/).waitFor();
    assert.equal(await page.locator('.rmemp-keys').count(),0);
    allowClose = true;
    await page.getByRole('button',{name:'Réessayer la fermeture'}).click();
    await page.getByRole('button',{name:/Serveur démo/}).waitFor();
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('restomanager.employee.pending-close')),null);
    console.log('PASS Poste : fermeture non confirmée, actualisation, fermeture réconciliée');
    await page.close();
  } finally {await browser?.close();server.closeAllConnections();server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});

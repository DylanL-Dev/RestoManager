'use strict';
// RM-05B-FULLSCREEN-FIX — contrôles statiques et calculs purs (sans navigateur).
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');

test('RM-05B: le plein écran Live Floor masque le bandeau header.top, jamais le plateau SVG .top des tables',()=>{
 for(const file of ['rm-livefloor.js','scripts/live-floor/build.py']){
  const source=read(file);
  assert.ok(source.includes('.lf[data-full] .rail,.lf[data-full] header.top,.lf[data-full] .kpis{display:none}'),file);
  assert.equal(/\.lf\[data-full\] \.top[,{]/.test(source),false,file+' : sélecteur .top trop large');
 }
 // Le plateau reste dessiné une fois par table, au-dessus de son ombre décalée.
 const live=read('rm-livefloor.js');
 assert.match(live,/\$\{halo\}\$\{bench\}\$\{ch\}\$\{shd\}\$\{top\}\$\{ring\}/);
});

test('RM-05B: raccord unique et versionné du module plein écran',()=>{
 const html=read('v3-connected.html'),worker=read('sw.js'),connection=read('rm-livefloor-connection.mjs');
 assert.equal(html.match(/ui\/fullscreen-forms\/rm-fullscreen-forms\.mjs\?v=rm05bff1/g)?.length,1);
 assert.match(connection,/from '\.\/rm-livefloor\.js\?v=2027\.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-roomsraccord2-lf405-claim1-lf366-policy1-lf454ux1-lf440future1-lf454fs1-lffiche1'/);
 const connected=html.match(/rm-livefloor-connection\.mjs\?v=([^"]+)/)[1];
 assert.ok(worker.includes('"rm-livefloor-connection.mjs?v='+connected+'"'));
 assert.ok(worker.includes('"rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1-occ1-focus1-lf382-rm384r2-roomsraccord2-lf405-claim1-lf366-policy1-lf454ux1-lf440future1-lf454fs1-lffiche1"'));
 for(const asset of ['rm-fullscreen-forms.mjs','rm-fullscreen-forms.css'])
  assert.ok(worker.includes('"ui/fullscreen-forms/'+asset+'?v=rm05bff1"'),asset);
 assert.match(read('ui/fullscreen-forms/rm-fullscreen-forms.mjs'),/rm-fullscreen-forms\.css\?v=rm05bff1/);
});

test('RM-05B: les règles ne s’appliquent qu’au passage Live Floor → Coup de feu',()=>{
 const css=read('ui/fullscreen-forms/rm-fullscreen-forms.css').replace(/\/\*[\s\S]*?\*\//g,'');
 const selectors=[...css.matchAll(/([^{}]+)\{/g)].map(m=>m[1].trim()).filter(s=>!s.startsWith('@'));
 assert.ok(selectors.length>0);
 for(const selector of selectors)for(const part of selector.split(/,(?![^(]*\))/))
  assert.match(part.trim(),/^html\.rmFsForms\b/,part);
 assert.match(css,/#rmExpress\[data-cf27\]\[data-live-floor\]/);
 const module=read('ui/fullscreen-forms/rm-fullscreen-forms.mjs');
 assert.equal(/supabase|fetch\(|localStorage|\.rpc\(|RestoPlacement|TableStore/.test(module),false,'présentation seule');
});

test('RM-05B: hauteur de fiche bornée au viewport visible, clavier compris',async()=>{
 const {sheetMaxHeight,visibleViewport}=await import('../ui/fullscreen-forms/rm-fullscreen-forms.mjs');
 const win={innerHeight:768,visualViewport:{height:768,offsetTop:0}};
 assert.deepEqual(visibleViewport(win),{top:0,height:768,bottom:768,keyboard:0});
 const keyboard=visibleViewport({innerHeight:768,visualViewport:{height:468,offsetTop:0}});
 assert.equal(keyboard.keyboard,300);
 assert.equal(sheetMaxHeight({fixed:false,panelTop:104,stickyTop:104,viewport:visibleViewport(win)}),652);
 assert.equal(sheetMaxHeight({fixed:false,panelTop:104,stickyTop:104,viewport:keyboard}),352);
 // Paysage étroit avec clavier : le pied reste prioritaire.
 assert.equal(sheetMaxHeight({fixed:false,panelTop:104,stickyTop:104,viewport:{top:0,height:234,bottom:234,keyboard:156}}),118);
 // Feuille basse téléphone : 72 % du visible, plafonnée.
 assert.equal(sheetMaxHeight({fixed:true,panelTop:0,stickyTop:0,viewport:{top:0,height:844,bottom:844,keyboard:0}}),608);
 assert.equal(sheetMaxHeight({fixed:true,panelTop:0,stickyTop:0,viewport:{top:0,height:400,bottom:400,keyboard:444}}),288);
});

test('Live Floor : table et couverts occupés dès la minute de l’installation confirmée',()=>{
 const source=read('rm-livefloor.js');
 // Execute the generated plan renderer, with the same integer minutes as the live frame.
 const tableState=source.slice(source.indexOf('const active = r => r.status'),source.indexOf('const freeUntil ='));
 const run=new Function('S','T0','NOW','REAL','bridge',tableState+'; return state;');
 const time=1200, table={name:'T9'};
 const row={status:'seated',seatedAt:time+17/60,dur:90,table:['T9']};
 const at=(t,real=true)=>run({res:[row]},t,time,real,{presence:20})(table);
 assert.equal(at(time).k,'seated');
 assert.equal(at(time).p,0);
 assert.equal(at(time-1).k,'free','ne pas avancer l’heure dans le planning');
 assert.equal(at(time,false).k,'free','ne pas modifier la simulation');
 row.seatedAt=time+1+17/60;
 assert.equal(at(time).k,'free','une minute future reste future');
 row.seatedAt=time+17/60;
 row.table=['T10'];
 assert.equal(at(time).k,'free');
 assert.equal(run({res:[row]},time,time,true,{presence:20})({name:'T10'}).k,'seated');
 row.status='released';
 assert.equal(run({res:[row]},time,time,true,{presence:20})({name:'T10'}).k,'free');
});

'use strict';
// RM-DESIGN-02 — lot 1 : boutons, cartes, navigation et fenêtres de Restaurant/Réception sur les jetons --rmds-*.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');
const tokens=read('ui/tokens.css'),pack=read('rm-ux-pack.css');
const vars=body=>Object.fromEntries([...body.matchAll(/(--rmds-[\w-]+):\s*([^;]+);/g)].map(m=>[m[1],m[2].trim()]));
const light=vars(tokens.match(/:root\s*\{([\s\S]*?)\n\}/)[1]);
const dark={...light,...vars(tokens.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)[1])};
const lum=h=>{h=h.replace('#','');const c=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const ratio=(a,b)=>{const[x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return(x+.05)/(y+.05)};
const layer=pack.slice(pack.lastIndexOf('/*',pack.indexOf('RM-DESIGN-02 — Lot 1')));

test('RM-DESIGN-02: liens versionnés dans l’ordre et jetons préchargés hors ligne',()=>{
 const html=read('v3-connected.html'),worker=read('sw.js');
 const tokenLink=html.indexOf('href="ui/tokens.css?v=rmdesign02l2"');
 const packLink=html.indexOf('href="rm-ux-pack.css?v=rmdesign02l2-lfmobile1-paxmotion1"');
 assert.ok(tokenLink>=0 && packLink>tokenLink,'les jetons doivent précéder le pack');
 assert.match(worker,/const SHELL=\[.*"ui\/tokens\.css"/);
 assert.doesNotMatch(pack,/@import/);
 assert.doesNotMatch(layer,/https?:\/\/|url\(/);
});
test('RM-DESIGN-02: toute variable --rmds-* utilisée par le pack est définie dans tokens.css',()=>{
 const used=new Set([...pack.matchAll(/var\((--rmds-[\w-]+)/g)].map(m=>m[1]));
 assert.ok(used.size>20);for(const v of used)assert.ok(v in light,v+' non définie');
});
test('RM-DESIGN-02: bouton destructif lisible (≥ 4,5:1) en clair et en sombre, survol compris',()=>{
 for(const [name,t] of [['clair',light],['sombre',dark]])for(const bg of ['--rmds-danger-solid','--rmds-danger-solid-hover'])
  assert.ok(ratio(t['--rmds-on-danger'],t[bg])>=4.5,`${name} ${bg} = ${ratio(t['--rmds-on-danger'],t[bg]).toFixed(2)}`);
});
test('RM-DESIGN-02: en sombre, principal et destructif des fenêtres ne sont pas neutralisés par la règle générique',()=>{
 // service-v3.css : html[data-theme="dark"] :is(...,button:not(.primary):not(.selected),...) — spécificité (0,3,2)
 assert.match(layer,/html\[data-theme="dark"\] \.rmNoticeCard \.rmNoticeActions button\.rmNoticeDanger \{ background: var\(--rmds-danger-solid\)/);
 assert.match(layer,/html\[data-theme="dark"\] \.restoConfirmSheet \.restoConfirmActions button\[data-decision="accept"\] \{ background: var\(--rmds-action\)/);
});
test('RM-DESIGN-02: focus visible, cible tactile et mouvement réduit',()=>{
 assert.match(layer,/:focus-visible[\s\S]*?outline: 3px solid var\(--rmds-focus\)/);
 assert.match(layer,/min-height: max\(var\(--rmds-tap\), 48px\)/);
 assert.match(layer,/@media \(prefers-reduced-motion: reduce\)[\s\S]*?transform: none !important/);
});
test('RM-DESIGN-02: périmètre — aucune règle Live Floor ni Coup de feu dans la couche',()=>{
 const rules=layer.replace(/\/\*[\s\S]*?\*\//g,'');
 assert.doesNotMatch(rules,/rm-livefloor|liveFloor|rmExpress|\.cf-|coupdefeu/i);
});

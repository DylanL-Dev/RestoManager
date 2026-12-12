'use strict';
// RM-DESIGN-02 — lot 2 : Réception sur tablette (recherche, confirmation d'arrivée) sur les jetons --rmds-*.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');
const tokens=read('ui/tokens.css'),pack=read('rm-ux-pack.css');
const vars=body=>Object.fromEntries([...body.matchAll(/(--rmds-[\w-]+):\s*([^;]+);/g)].map(m=>[m[1],m[2].trim()]));
const light=vars(tokens.match(/:root\s*\{([\s\S]*?)\n\}/)[1]);
const forced={...light,...vars(tokens.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)[1])};
const system={...light,...vars(tokens.match(/:root:not\(\[data-theme="light"\]\)\s*\{([\s\S]*?)\n  \}/)[1])};
const lum=h=>{h=h.replace('#','');const c=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const ratio=(a,b)=>{const[x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return(x+.05)/(y+.05)};
const start=pack.lastIndexOf('/*',pack.indexOf('RM-DESIGN-02 — Lot 2'));
const layer=pack.slice(start),rules=layer.replace(/\/\*[\s\S]*?\*\//g,'');

test('RM-DESIGN-02 lot 2: couche présente en fin de pack, après le lot 1',()=>{
 assert.ok(start>pack.indexOf('RM-DESIGN-02 — Lot 1'));
 assert.doesNotMatch(rules,/@import|url\(|https?:\/\//);
});
test('RM-DESIGN-02 lot 2: contour de champ ≥ 3:1 et identique en sombre système et forcé',()=>{
 assert.equal(system['--rmds-field-border'],forced['--rmds-field-border']);
 for(const bg of ['--rmds-surface','--rmds-canvas','--rmds-surface-soft'])
  assert.ok(ratio(light['--rmds-field-border'],light[bg])>=3,'clair '+bg);
 for(const bg of ['--rmds-surface','--rmds-canvas','--rmds-surface-soft'])
  assert.ok(ratio(forced['--rmds-field-border'],forced[bg])>=3,'sombre '+bg);
});
test('RM-DESIGN-02 lot 2: textes, focus et confirmation lisibles en clair et en sombre',()=>{
 for(const [name,t] of [['clair',light],['sombre',forced]]){
  const bgField=name==='clair'?t['--rmds-surface']:t['--rmds-surface-soft'];
  assert.ok(ratio(t['--rmds-text'],bgField)>=4.5,name+' texte saisi');
  assert.ok(ratio(t['--rmds-text-muted'],bgField)>=4.5,name+' indication');
  assert.ok(ratio(t['--rmds-link'],bgField)>=4.5,name+' Toutes les dates');
  assert.ok(ratio(t['--rmds-link'],t['--rmds-surface'])>=4.5,name+' actions secondaires');
  for(const bg of ['--rmds-surface','--rmds-surface-soft','--rmds-canvas'])assert.ok(ratio(t['--rmds-focus'],t[bg])>=3,name+' focus sur '+bg);
  for(const bg of ['--rmds-action','--rmds-action-hover'])assert.ok(ratio(t['--rmds-on-action'],t[bg])>=4.5,name+' Confirmer '+bg);
 }
});
test('RM-DESIGN-02 lot 2: périmètre limité à la Réception, sans Live Floor, Coup de feu, équipes ni accès',()=>{
 const selectors=rules.replace(/@(media|container)[^{]*\{/g,'').split('{').slice(0,-1).map(s=>s.split('}').pop().trim()).filter(Boolean);
 assert.ok(selectors.length>=10);
 for(const group of selectors)for(const sel of group.split(/,(?![^(]*\))/))assert.match(sel.trim(),/^html\.reception/,sel);
 assert.doesNotMatch(rules,/rm-livefloor|liveFloor|rmExpress|\.cf-|coupdefeu|team|staff|access|admin/i);
 for(const v of new Set([...rules.matchAll(/var\((--rmds-[\w-]+)/g)].map(m=>m[1])))assert.ok(v in light,v+' non définie');
});
test('RM-DESIGN-02 lot 2: focus 3 px, cibles 44 px sur tablette et mouvement réduit',()=>{
 assert.match(rules,/#reservationQuery, #reservationDate, #reservationShowAll, \.rmCalendarTrigger\):focus-visible \{\s*outline: 3px solid var\(--rmds-focus\)/);
 assert.match(rules,/reservationActionsModern button:focus-visible \{\s*outline: 3px solid var\(--rmds-focus\) !important/);
 assert.match(rules,/@container rmList \(min-width: 475px\) and \(max-width: 950px\)[\s\S]*?height: var\(--rmds-tap\) !important/);
 assert.match(rules,/minmax\(144px,\.95fr\)/,'colonne Actions assez large pour 3 × 44 px');
 assert.match(rules,/@media \(prefers-reduced-motion: reduce\)[\s\S]*?transition: none !important/);
});

'use strict';
// RM-DESIGN-01 (DS-0) — contrat des jetons du design system : présence, parité clair/sombre, contrastes, branchement de login.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const read=f=>fs.readFileSync(f,'utf8');
const css=read('ui/tokens.css');
const block=(re)=>{const m=css.match(re);assert.ok(m,String(re));return m[1]};
const vars=body=>Object.fromEntries([...body.matchAll(/(--rmds-[\w-]+):\s*([^;]+);/g)].map(m=>[m[1],m[2].trim()]));
const light=vars(block(/:root\s*\{([\s\S]*?)\n\}/));
const darkMedia=vars(block(/prefers-color-scheme:\s*dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{([\s\S]*?)\n  \}/));
const darkForced=vars(block(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/));
const lum=h=>{h=h.replace('#','');const c=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const ratio=(a,b)=>{const[x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return(x+.05)/(y+.05)};

test('RMDS: espace de noms propre, aucune collision avec les jetons --rm-* existants',()=>{
 assert.ok(Object.keys(light).length>60,'jeu de jetons attendu');
 assert.ok(!/--rm-[a-z]/.test(css.replace(/--rmds-/g,'')),'pas de jeton --rm-*');
});
test('RMDS: le thème sombre forcé reprend exactement le thème sombre système',()=>{
 assert.deepEqual(darkForced,darkMedia);
 for(const k of Object.keys(darkMedia))assert.ok(k in light,k+' absent du thème clair');
});
test('RMDS: contrastes de texte ≥ 4,5:1 dans les deux thèmes',()=>{
 for(const [name,t] of [['clair',light],['sombre',{...light,...darkMedia}]]){
  for(const bg of ['--rmds-canvas','--rmds-surface','--rmds-surface-soft'])for(const fg of ['--rmds-text','--rmds-text-muted','--rmds-link'])
   assert.ok(ratio(t[fg],t[bg])>=4.5,`${name} ${fg} sur ${bg} = ${ratio(t[fg],t[bg]).toFixed(2)}`);
  assert.ok(ratio(t['--rmds-on-action'],t['--rmds-action'])>=4.5,name+' bouton principal');
  assert.ok(ratio(t['--rmds-on-action'],t['--rmds-action-hover'])>=4.5,name+' bouton survolé');
  for(const s of ['success','warning','danger','info'])assert.ok(ratio(t[`--rmds-${s}-text`],t[`--rmds-${s}-bg`])>=4.5,`${name} statut ${s}`);
 }
});
test('RMDS: toute variable --rmds-* utilisée par login.html est définie',()=>{
 const html=read('login.html');const used=new Set([...html.matchAll(/var\((--rmds-[\w-]+)/g)].map(m=>m[1]));
 assert.ok(used.size>10);for(const v of used)assert.ok(v in light,v+' non définie');
 assert.match(html,/<link rel="stylesheet" href="ui\/tokens\.css\?v=[\w-]+">/);
 assert.match(html,/class="rmds-skip" href="#contenu"/);assert.match(html,/<main id="contenu">/);
});
test('RMDS: tokens.css est publié avec login.html (allowlist) et sans ressource externe',()=>{
 assert.ok(JSON.parse(read('deployment/rm015-site-files.json')).includes('ui/tokens.css'));
 assert.doesNotMatch(css,/@import|url\(|https?:\/\//);
});
test('RMDS: cibles tactiles — chaque règle pointer:coarse impose 44 px',()=>{
 for(const f of ['service-v3.css','service-v3-fusion-builder.css','creator-shell.css']){
  const m=[...read(f).matchAll(/@media \(pointer:coarse\)\{([\s\S]*?)\n?\}\n?(?=\/\*|$)/g)];assert.ok(m.length,f);
  assert.match(m.map(x=>x[1]).join(''),/(min-height|height):44px/,f);
 }
});

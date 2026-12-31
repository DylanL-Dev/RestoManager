'use strict';
// LF366 — raccord de la gestion Réception Hôtel dans les fichiers partagés. À lancer une seule fois, après l'intégration
// des lots qui touchent les mêmes fichiers : les versions sont lues dans l'arbre, jamais recopiées.
//   node scripts/lf366-hotel-integration.cjs --check=<dossier>   vérifie sans écrire
//   node scripts/lf366-hotel-integration.cjs --write=<dossier>   écrit
// Un point d'ancrage absent, multiple ou déjà raccordé arrête tout avant la première écriture.
const fs=require('node:fs'),path=require('node:path');
const LOT='lf366resp1';
const MODULES=['hotel-reception-manager.mjs','hotel-post-names.mjs','hotel-reception-manager.css'].map(name=>`ui/reception-hotel/${name}?v=${LOT}`);
const MOUNT=`   mountEmployeeManagement(establishmentBody,supabase,authUser.id)).catch(()=>{});\n`;
const HOTEL=`  if(document.querySelector('meta[name="restomanager-hotel-reception"]')?.content==='on'){
   const listed=document.querySelector('meta[name="restomanager-hotel-post"]')?.content==='on';
   void import('./${MODULES[0]}').then(({mountHotelReceptionManagement})=>
    mountHotelReceptionManagement(establishmentBody,supabase,authUser.id,{listed})).catch(()=>{});
  }\n`;
// La page bloque tout formulaire inconnu : sans cette ligne, l'écran s'affiche mais n'enregistre rien.
const GUARD=`  const permittedEmployees=!window.RestoReception&&form?.dataset?.employeeOperation&&form.closest('#manageEmployees');\n`;
const HOTEL_FORMS=`  const permittedHotel=!window.RestoReception&&form?.dataset?.form&&form.closest('#manageHotelReception');\n`;
const META='<meta name="restomanager-tables-v2" content="desk">\n';
const FLAGS='<meta name="restomanager-hotel-reception" content="off">\n<meta name="restomanager-hotel-post" content="off">\n';
function integrate(root){
 const read=file=>fs.readFileSync(path.join(root,file),'utf8'),out=new Map();
 const swap=(file,from,to,count=1)=>{
  const text=out.get(file)??read(file),parts=text.split(from);
  if(parts.length!==count+1)throw Error(`${file} : ${parts.length-1} ancrage(s) au lieu de ${count} : ${from.slice(0,90)}`);
  out.set(file,parts.join(to));
 };
 for(const file of ['v3-connected-auth.js','v3-connected.html','sw.js'])if(read(file).includes(LOT))throw Error(file+' : déjà raccordé');
 for(const ref of MODULES)if(!fs.existsSync(path.join(root,ref.split('?')[0])))throw Error('Module absent : '+ref);
 const versions=[...new Set([...read('v3-connected.html').matchAll(/v3-connected-auth\.js\?v=([\w.-]+)/g)].map(m=>m[1]))];
 if(versions.length!==1)throw Error('Version de v3-connected-auth.js ambiguë');
 const auth=`v3-connected-auth.js?v=${versions[0]}"`,next=`v3-connected-auth.js?v=${versions[0]}-${LOT}"`;
 swap('v3-connected-auth.js',MOUNT,MOUNT+HOTEL);
 swap('v3-connected-auth.js',GUARD,GUARD+HOTEL_FORMS);
 swap('v3-connected-auth.js','||permittedWeb||permittedEmployees);','||permittedWeb||permittedEmployees||permittedHotel);');
 swap('v3-connected-auth.js',"form.id!=='reportIssueForm'&&!permittedEmployees)","form.id!=='reportIssueForm'&&!permittedEmployees&&!permittedHotel)");
 swap('v3-connected.html',META,META+FLAGS);
 swap('v3-connected.html',auth,next,2);
 swap('sw.js',"const CACHE='restomanager-shell-20261126-rmsec0304b-",`const CACHE='restomanager-shell-20261126-rmsec0304b-${LOT}-`);
 swap('sw.js','const DEV_RELEASE_IMPORTS=[\n','const DEV_RELEASE_IMPORTS=[\n'+MODULES.map(ref=>` "${ref}",\n`).join(''));
 swap('sw.js',` "${auth},`,` "${next},`);
 swap('sw.js',")$/.test(url.searchParams.get('v')||'')",`|(?:^|-)${LOT})$/.test(url.searchParams.get('v')||'')`);
 // Contrôles existants qui citent la version complète : même suffixe, aucune assertion retirée.
 const literal=versions[0].replace(/\./g,'\\.');
 swap('tests/reception-weekly-readonly.test.cjs',literal+'"',literal+`-${LOT}"`);
 swap('tests/rm010-shared-threshold-sync.test.cjs',literal+'"',literal+`-${LOT}"`,2);
 swap('tests/rm-reception-desk.test.cjs',"'|(?:^|-)lfrecdoc1|(?:^|-)lfrecmentions1)$'",`'|(?:^|-)lfrecdoc1|(?:^|-)lfrecmentions1|(?:^|-)${LOT})$'`);
 swap('tests/rm-release-05-cache.test.cjs','-lfrecdoc1-lfrecmentions1$/:',`-lfrecdoc1-lfrecmentions1-${LOT}$/:`);
 swap('tests/rm-release-05-cache.test.cjs',"joined.replace(/-lfexpressfocus1$/,'')",`joined.replace(/-${LOT}$/,'').replace(/-lfexpressfocus1$/,'')`);
 for(const [file,count] of [['tests/lf405-cache.test.cjs',4],['tests/rm-release-05-cache.test.cjs',1],['tests/rm003-hours-save.test.cjs',1]])
  swap(file,'(?:-lfrecmentions1)?',`(?:-lfrecmentions1(?:-${LOT})?)?`,count);
 // LF393: only the auth asset may carry the new suffix; preserve exact 9-reference closure.
 swap('tests/lf393-reception-mentions-cache.test.cjs','lfrecmentions1)[',`lfrecmentions1(?:-${LOT})?)[`);
 swap('tests/lf393-reception-mentions-cache.test.cjs',' assert.equal(paths.size,9);',` assert.equal(paths.size,9);\n assert.deepEqual([...paths].filter(p=>p.endsWith('-${LOT}')),['v3-connected-auth.js?v=${versions[0]}-${LOT}']);`);
 return out;
}
if(require.main===module){
 const [,mode,dir]=/^--(check|write)=(.+)$/.exec(process.argv[2]??'')??[];
 if(!mode)throw Error('Utiliser --check=<dossier> ou --write=<dossier>.');
 const files=integrate(path.resolve(dir));
 if(mode==='write')for(const [file,text] of files)fs.writeFileSync(path.join(dir,file),text);
 console.log((mode==='write'?'Écrit : ':'Applicable : ')+[...files.keys()].join(', '));
}
module.exports={integrate,LOT,MODULES};

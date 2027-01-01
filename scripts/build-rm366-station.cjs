'use strict';
// RM366 DEV station package: no hosting, secrets, DNS, authentication or deployment changes.
// Run only for an explicitly reviewed HTTPS origin; the actual gateway origin is separate and authoritative.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ASSETS=Object.freeze([
  "employee-station.html",
  "ui/tokens.css",
  "ui/employee/rm-employee-ui.css",
  "ui/employee/rm-employee-station.css",
  "lucide-local.js",
  "ui/employee/rm-employee-station.mjs",
  "service-rooms/employee-placement-projection.mjs",
  "ui/employee/rm-employee-ui.mjs",
  "ui/employee/rm-employee-api.mjs",
  "ui/employee/rm-employee-session.mjs",
  "reservation-details.js",
  "service-v3-express-data.mjs",
  "ui/employee/rm-employee-floor.mjs",
  "service-v3-express.mjs",
  "ui/coupdefeu/cdf-station-adapter.mjs",
  "ui/coupdefeu/cdf-view.mjs",
  "ui/coupdefeu/cdf-release.mjs",
  "ui/coupdefeu/cdf-model.mjs",
  "ui/coupdefeu/cdf.css",
  "service-rooms/placement-scope.mjs",
  "rm-livefloor.js",
  "rm-livefloor-data.mjs",
  "placement-express-adapter.mjs",
  "ui/live-floor/lf-guest-mentions.mjs",
  "ui/live-floor/lf-guest-mentions-ui.mjs",
  "service-v3-express-simulation.mjs",
  "ui/live-floor/lf-toolbar.mjs",
  "ui/live-floor/lf-expected-panel.mjs",
  "ui/live-floor/lf-passage.mjs",
  "ui/live-floor/lf-icons.mjs",
  "smart-placement-engine.js",
  "ui/live-floor/lf-final.css",
  "service-v3-express.css",
  "service-rooms/capacity.mjs",
  "service-rooms/policy.mjs",
  "ui/tables-v2/tables-entry.mjs",
  "ui/tables-v2/tables-station.mjs",
  "ui/tables-v2/tables-mount.mjs",
  "ui/tables-v2/tables-access.mjs",
  "ui/tables-v2/tables-sources.mjs",
  "ui/tables-v2/tables-model.mjs",
  "ui/tables-v2/tables-view.mjs",
  "ui/tables-v2/tables-badges.mjs",
  "ui/tables-v2/tables-icons.mjs",
  "ui/tables-v2/tables-v2.css",
  "ui/employee-v2/station-v2.mjs",
  "ui/employee-v2/station-plan.mjs",
  "ui/employee-v2/station-v2.css"
]);
const MANAGERS=new Set(['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com']);
function stationOrigin(raw){
 const url=new URL(raw);
 if(url.protocol!=='https:'||url.origin!==raw||url.username||url.password||MANAGERS.has(raw)||url.hostname.endsWith('.github.io')||
    url.hostname==='restomanager-employee-qa-dev.onrender.com'||url.hostname==='localhost'||url.hostname==='127.0.0.1')throw Error('Use an exact separate HTTPS DEV station origin; never a manager or laboratory origin.');
 return url.origin;
}
// LF366 : la présentation V2 n'entre dans un paquet que sur demande explicite ; sans option, l'interface actuelle.
const UI_MARKER='<meta name="rm-employee-ui" content="classic">';
function buildStation({source,output,origin,manager='https://dev.livefloor.fr',ui='classic'}){
 if(!['classic','v2'].includes(ui))throw Error('Unknown station interface; use classic or v2.');
 const boundOrigin=stationOrigin(origin);
 if(!MANAGERS.has(manager))throw Error('Unapproved manager DEV origin');
 const root=fs.realpathSync(source),out=path.resolve(output);
 if(fs.existsSync(out))throw Error('Output already exists; choose a fresh directory.');
 // Reject unexpected paths and symlinks before writing any file.
 const contents=new Map();
 for(const rel of ASSETS){
  const filename=path.join(root,rel);
  if(!fs.lstatSync(filename).isFile()||fs.realpathSync(filename)!==filename)throw Error('Nonregular or linked input: '+rel);
  contents.set(rel,fs.readFileSync(filename));
 }
 const packageHash=crypto.createHash('sha256').update('rm366-station-assets-v2\0');
 for(const [rel,content] of contents){
  packageHash.update(rel).update('\0').update(crypto.createHash('sha256').update(content).digest());
 }
 const assetVersion=packageHash.digest('hex').slice(0,20);
 // Static imports/exports, lazy imports and stylesheet URLs used by the station.
 // Resolve against the importing file and rewrite only packaged relative URLs.
 const localReference=/(\b(?:from\s+|import\s*\(\s*|import\s+|new\s+URL\s*\(\s*))(['"])(\.\.?\/[\w./-]+\.(?:m?js|css))(\?[^'"#\s]*)?\2/g;
 for(const [rel,content] of contents){
  if(!/\.m?js$/.test(rel))continue;
  const versioned=content.toString('utf8').replace(localReference,(match,prefix,quote,asset,query='')=>{
   const target=path.posix.normalize(path.posix.join(path.posix.dirname(rel),asset));
   return contents.has(target) ? `${prefix}${quote}${asset}${query}${query?'&':'?'}station=${assetVersion}${quote}` : match;
  });
  contents.set(rel,Buffer.from(versioned));
 }
 let html=contents.get('employee-station.html').toString('utf8');
 const marker='<meta name="rm-manager-origin" content="https://restomanager-v3-supabase-integration.onrender.com">';
 if(html.split(marker).length!==2||html.includes('name="rm-station-origin"'))throw Error('Unexpected station entry point');
 if(html.split(UI_MARKER).length!==2)throw Error('Unexpected station interface marker');
 html=html.replace(UI_MARKER,'<meta name="rm-employee-ui" content="'+ui+'">');
 html=html.replace(marker,'<meta name="rm-manager-origin" content="'+manager+'">\n  <meta name="rm-station-origin" content="'+boundOrigin+'">');
 html=html.replace(/\b(src|href)="([^"?#]+)(\?[^"#]*)?"/g,(match,attribute,asset,query='')=>
  contents.has(asset) ? `${attribute}="${asset}${query}${query?'&amp;':'?'}station=${assetVersion}"` : match);
 if(!html.includes(`station=${assetVersion}"`) || !/src="ui\/employee\/rm-employee-station\.mjs\?[^\"]+&amp;station=/.test(html)){
  throw Error('Unversioned station module entry point');
 }
 if(!html.includes('noindex')||!html.includes('no-referrer')||!html.includes('form-action \'none\'')||!html.includes('https://lykoybacslvmhtzftqsf.supabase.co'))throw Error('Station privacy/security guard missing');
 contents.set('employee-station.html',Buffer.from(html));
 contents.set('robots.txt',Buffer.from('User-agent: *\nDisallow: /\n'));
 fs.mkdirSync(out,{recursive:false});
 const manifest=[];
 for(const [rel,content] of contents){
  const dest=path.join(out,rel);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,content,{flag:'wx'});
  manifest.push({path:rel,sha256:crypto.createHash('sha256').update(content).digest('hex')});
 }
 // Deployment must separately enforce headers, exact origin, and 404 for every excluded path.
 return {origin:boundOrigin,manager,ui,assetVersion,files:manifest,requiredHeaders:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff','Content-Security-Policy':"frame-ancestors 'none'"}};
}
if(require.main===module){
 const opts=Object.fromEntries(process.argv.slice(2).map(x=>{const i=x.indexOf('=');if(i<1)throw Error('Use --origin=https://… --output=/fresh/path');return [x.slice(2,i),x.slice(i+1)];}));
 if(!opts.origin||!opts.output)throw Error('Use --origin and --output; no default station deployment origin.');
 console.log(JSON.stringify(buildStation({source:path.resolve(__dirname,'..'),output:opts.output,origin:opts.origin,manager:opts.manager,ui:opts.ui}),null,2));
}
module.exports={ASSETS,stationOrigin,buildStation};

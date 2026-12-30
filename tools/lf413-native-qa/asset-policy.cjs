'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {CANDIDATE}=require('./guard.cjs');
const ORIGIN='https://dev.livefloor.fr';
const OFF='<meta name="restomanager-tables-v2" content="off">',ON=OFF.replace('off','on');
const ADD_ON='<meta name="restomanager-add-client" content="on">';
function checkOriginal(s){if(s.includes(ON)||s.split(OFF).length!==2||s.split(ADD_ON).length!==2)throw Error('Feature flag mismatch');}
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.woff':'font/woff','.woff2':'font/woff2'};
function assetResponse(assets,{url,method,on}){
 let u;try{u=new URL(url)}catch{return null}
 if(method!=='GET'||u.origin!==ORIGIN||u.username||u.password||u.hash||/%|\\/.test(u.pathname))return null;
 const name=u.pathname==='/'?'login.html':u.pathname.slice(1);
 if(!assets.has(name)||!MIME[path.extname(name)]||name==='sw.js')return null;
 let body=assets.get(name);
 if(name==='v3-connected.html'){const s=body.toString('utf8');checkOriginal(s);if(on===true)body=Buffer.from(s.replace(OFF,ON));}
 return {status:200,body,contentType:MIME[path.extname(name)],headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}};
}
function verifyAssets(source,manifestFile){
 const bytes=fs.readFileSync(manifestFile),sha=crypto.createHash('sha256').update(bytes).digest('hex');
 if(sha!=='a54438672306f74a70edbccb4680a4adb41ff390a373d24a088b0858cbc7cad8')throw Error('Manifest digest mismatch');
 const m=JSON.parse(bytes);if(m.candidate!==CANDIDATE||m.files.length!==188)throw Error('Wrong candidate');
 const root=fs.realpathSync(source),out=new Map();
 for(const row of m.files){const p=row.path;if(!/^[-a-zA-Z0-9_./]+$/.test(p)||p.split('/').some(v=>!v||v.startsWith('.'))||out.has(p)||!MIME[path.extname(p)]||p==='sw.js')throw Error('Invalid asset');
 const f=path.resolve(root,p);if(!f.startsWith(root+path.sep)||fs.realpathSync(f)!==f||!fs.lstatSync(f).isFile())throw Error('Invalid file');
 const b=fs.readFileSync(f);if(crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')!==row.sha)throw Error('Asset SHA mismatch');out.set(p,b);}
 const html=out.get('v3-connected.html').toString('utf8');if(!html.includes('<meta name="restomanager-channel" content="dev">'))throw Error('Invalid application flag');checkOriginal(html);
 return out;
}
module.exports={ORIGIN,assetResponse,verifyAssets};

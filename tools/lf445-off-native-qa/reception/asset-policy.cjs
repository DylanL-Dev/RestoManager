'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {CANDIDATE}=require('./guard.cjs');
const ORIGIN='https://dev.livefloor.fr';
const OFF='<meta name="restomanager-tables-v2" content="off">',ON=OFF.replace('off','desk');
const REC_ON='<meta name="restomanager-reception-desk" content="on">';
const ADD_ON='<meta name="restomanager-add-client" content="on">';
function checkOriginal(s){if(s.includes(OFF)||s.split(ON).length!==2||s.split(ADD_ON).length!==2||s.split(REC_ON).length!==2)throw Error('Feature flag mismatch');}
const {checkOffHTML}=require('./hotel-off-policy.cjs');
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.woff':'font/woff','.woff2':'font/woff2'};
function assetResponse(assets,{url,method,on}){
 let u;try{u=new URL(url)}catch{return null}
 if(method!=='GET'||u.origin!==ORIGIN||u.username||u.password||u.hash||/%|\\/.test(u.pathname))return null;
 const name=u.pathname==='/'?'login.html':u.pathname.slice(1);
 if(!assets.has(name)||!MIME[path.extname(name)]||name==='sw.js')return null;
 let body=assets.get(name);
 if(name==='v3-connected.html'){const s=body.toString('utf8');checkOriginal(s);checkOffHTML(s);}
 if(name==='reception-hotel-dev.html')checkOffHTML(body.toString('utf8'));
 return {status:200,body,contentType:MIME[path.extname(name)],headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}};
}
function verifyAssets(source,manifestFile){
 const bytes=fs.readFileSync(manifestFile),sha=crypto.createHash('sha256').update(bytes).digest('hex');
 if(sha!=='9ea94c0ec87c7da680776c94cb40d0cb8ee84bfdb9b4346c923af62efc8bd6e3')throw Error('Manifest digest mismatch');
 const m=JSON.parse(bytes);if(m.candidate!==CANDIDATE||m.files.length!==220)throw Error('Wrong candidate');
 const root=fs.realpathSync(source),out=new Map();
 const exec=require('node:child_process').execFileSync;
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')));
 const git=(...args)=>exec('git',['--no-replace-objects','-C',root,...args],{env,encoding:'utf8',timeout:10000}).trim();
 if(git('rev-parse','--verify','HEAD^{commit}')!==CANDIDATE||git('rev-parse','--verify','HEAD^{tree}')!=='d318434907ce826c321d5ba67171537b9bfef010')throw Error('Exact candidate checkout identity mismatch');
 for(const row of m.files){const p=row.path;if(!/^[-a-zA-Z0-9_./]+$/.test(p)||p.split('/').some(v=>!v||v.startsWith('.'))||out.has(p)||!MIME[path.extname(p)]||p==='sw.js')throw Error('Invalid asset');
 const f=path.resolve(root,p);if(!f.startsWith(root+path.sep)||fs.realpathSync(f)!==f||!fs.lstatSync(f).isFile())throw Error('Invalid file');
 const b=fs.readFileSync(f);if(crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')!==row.sha)throw Error('Asset SHA mismatch');out.set(p,b);}
 const html=out.get('v3-connected.html').toString('utf8');if(!html.includes('<meta name="restomanager-channel" content="dev">'))throw Error('Invalid application flag');checkOriginal(html);checkOffHTML(html);checkOffHTML(out.get('reception-hotel-dev.html').toString('utf8'));
 return out;
}
module.exports={ORIGIN,assetResponse,verifyAssets};

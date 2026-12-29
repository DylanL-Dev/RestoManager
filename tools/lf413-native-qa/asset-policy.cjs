'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {CANDIDATE}=require('./guard.cjs');
const ORIGIN='https://dev.livefloor.fr';
const OFF='<meta name="restomanager-add-client" content="off">',ON=OFF.replace('off','on');
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.woff':'font/woff','.woff2':'font/woff2'};
function assetResponse(assets,{url,method,on}){
 let u;try{u=new URL(url)}catch{return null}
 if(method!=='GET'||u.origin!==ORIGIN||u.username||u.password||u.hash||/%|\\/.test(u.pathname))return null;
 const name=u.pathname==='/'?'login.html':u.pathname.slice(1);
 if(!assets.has(name)||!MIME[path.extname(name)]||name==='sw.js')return null;
 let body=assets.get(name);
 if(name==='v3-connected.html'&&on===true){let s=body.toString('utf8');if(s.split(OFF).length!==2||s.includes(ON))throw Error('Feature flag mismatch');body=Buffer.from(s.replace(OFF,ON));}
 return {status:200,body,contentType:MIME[path.extname(name)],headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}};
}
function verifyAssets(source,manifestFile){
 const bytes=fs.readFileSync(manifestFile),sha=crypto.createHash('sha256').update(bytes).digest('hex');
 if(sha!=='788cba8de885d2c36197c6c28a47bc122ee9e2108ab40e8f320e203e4b3de998')throw Error('Manifest digest mismatch');
 const m=JSON.parse(bytes);if(m.candidate!==CANDIDATE||m.files.length!==177)throw Error('Wrong candidate');
 const root=fs.realpathSync(source),out=new Map();
 for(const row of m.files){const p=row.path;if(!/^[-a-zA-Z0-9_./]+$/.test(p)||p.split('/').some(v=>!v||v.startsWith('.'))||out.has(p)||!MIME[path.extname(p)]||p==='sw.js')throw Error('Invalid asset');
 const f=path.resolve(root,p);if(!f.startsWith(root+path.sep)||fs.realpathSync(f)!==f||!fs.lstatSync(f).isFile())throw Error('Invalid file');
 const b=fs.readFileSync(f);if(crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')!==row.sha)throw Error('Asset SHA mismatch');out.set(p,b);}
 const html=out.get('v3-connected.html').toString('utf8');if(!html.includes('<meta name="restomanager-channel" content="dev">')||html.split(OFF).length!==2||html.includes(ON))throw Error('Invalid application flag');
 return out;
}
module.exports={ORIGIN,assetResponse,verifyAssets};

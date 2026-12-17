'use strict';
const { execFileSync }=require('node:child_process');
const { createServer }=require('node:http');
const { extname }=require('node:path');

const SHA='013896dcb096430dd4804e6af5d9c191a65862b4';
const HOST='127.0.0.1';
const DEV='https://lykoybacslvmhtzftqsf.supabase.co';
const REQUIRED=['login.html','v3-connected.html','restomanager-env.js','v3-connected-auth.js','supabase-service-bridge.js','service-v3-express.mjs','sw.js'];
const TYPES=Object.freeze({
 '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json',
 '.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
 '.woff':'font/woff','.woff2':'font/woff2','.ico':'image/x-icon'
});

function requestPath(raw,method,host,expectedHost){
 if(host!==expectedHost||!['GET','HEAD'].includes(method)||typeof raw!=='string'||!raw.startsWith('/'))return null;
 const pathname=raw.split('?')[0];
 if(!/^\/[a-zA-Z0-9._/-]*$/.test(pathname)||pathname.includes('//'))return null;
 const sections=pathname.slice(1).split('/');
 if(sections.some(x=>x.startsWith('.')))return null;
 const path=pathname==='/'?'login.html':sections.join('/');
 if(path.includes('/')&&!/^(?:asset|ui|vendor|fonts|i18n|js|css|shared|modules)\//.test(path))return null;
 return Object.hasOwn(TYPES,extname(path))?path:null;
}
function candidate(cwd, git=(args)=>execFileSync('git',args,{cwd,maxBuffer:16*1024*1024})){
 if(String(git(['rev-parse','--verify','HEAD'])).trim()!==SHA)throw Error('Candidat Git inattendu');
 // Never read from the worktree or serve untracked files.
 const files=new Map();
 for(const entry of String(git(['ls-tree','-rz','--full-tree',SHA])).split('\0')){
  const m=/^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
  if(m&&requestPath('/'+m[2],'GET',HOST,HOST)===m[2])files.set(m[2],m[1]);
 }
 const read=path=>files.has(path)?git(['cat-file','blob',files.get(path)]):null;
 if(REQUIRED.some(path=>!files.has(path)))throw Error('Fichiers du candidat incomplets');
 if(!read('restomanager-env.js').includes(DEV)||!read('v3-connected.html').includes(DEV))throw Error('Cible DEV absente');
 return read;
}
async function start(cwd){
 const read=candidate(cwd);
 const server=createServer((req,res)=>{
  const path=requestPath(req.url,req.method,req.headers.host,HOST+':'+server.address().port);
  let body;
  try {body=path&&read(path);}catch{res.writeHead(500).end();return;}
  if(!body){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':TYPES[extname(path)],'X-Content-Type-Options':'nosniff','Content-Length':body.length});
  res.end(req.method==='HEAD'?undefined:body);
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,HOST,resolve);});
 return {origin:'http://'+HOST+':'+server.address().port,close:()=>new Promise(resolve=>server.close(resolve))};
}
module.exports={SHA,HOST,requestPath,candidate,start};

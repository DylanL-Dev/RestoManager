// Protected, temporary QA for #413. No proxy, writes, credentials, or public app.
import {createHash,timingSafeEqual} from 'node:crypto';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {createServer} from 'node:http';
import {dirname,extname,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const EXPECTED_CANDIDATE='b6ab3861eaf9ede0e6ac830f1e95852beb489347';
const EXPECTED_MANIFEST_SHA256='924fc66446a3de68cd0e4c69729b814afc49f7860f5fdae085785fc40e8e70f7';
const OFF='<meta name="restomanager-add-client" content="off">';
const ON='<meta name="restomanager-add-client" content="on">';
const CHANNEL='<meta name="restomanager-channel" content="dev">';
const TYPES={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff':'font/woff','.woff2':'font/woff2'};
const safeHtml=new Set(['index.html','login.html','v3-connected.html']);
const gitblob=data=>createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
const digest=data=>createHash('sha256').update(data).digest('hex');
function permitted(path){
 if(typeof path!=='string'||!path||!TYPES[extname(path)]||!/^[-a-zA-Z0-9_./]+$/.test(path)||path.split('/').some(part=>!part||part.startsWith('.')))return false;
 if(extname(path)==='.html')return safeHtml.has(path);
 if(path.includes('/'))return ['ui/','vendor/','asset/','service-rooms/'].some(prefix=>path.startsWith(prefix));
 return !/^(?:admin[-.]|creator[-.]|sw\.js$)/.test(path);
}
export async function prepareAssets(source,manifest){
 if(manifest?.candidate!==EXPECTED_CANDIDATE||!Array.isArray(manifest.files)||!manifest.files.length)throw Error('Invalid candidate manifest');
 const root=await realpath(source),assets=new Map();
 for(const entry of manifest.files){
  const path=entry.path;
  if(!permitted(path)||assets.has(path)||!/^[0-9a-f]{40}$/.test(entry.sha))throw Error('Forbidden path or manifest entry');
  const filename=resolve(root,path);
  if(!filename.startsWith(root+sep)||!(await lstat(filename)).isFile()||await realpath(filename)!==filename)throw Error('Nonregular or linked input');
  const data=await readFile(filename);
  if(gitblob(data)!==entry.sha)throw Error('Candidate parity mismatch: '+path);
  assets.set(path,data);
 }
 const html=assets.get('v3-connected.html')?.toString('utf8');
 if(!html||html.split(OFF).length!==2||html.includes(ON)||!html.includes(CHANNEL)||!assets.has('login.html'))throw Error('Invalid OFF candidate');
 return assets;
}
const TEMP_ACCESS_EXPIRES=Date.parse('2026-12-28T20:53:00Z');
export function createQaServer(assets,hex,candidate,temporaryHex,now=Date.now){
 if(candidate!==EXPECTED_CANDIDATE)throw Error('Wrong candidate');
 const expected=/^[0-9a-f]{64}$/.test(hex??'')?Buffer.from(hex,'hex'):null;
 const secondary=/^[0-9a-f]{64}$/.test(temporaryHex??'')?Buffer.from(temporaryHex,'hex'):null;
 const headers={
  'Cache-Control':'no-store','Content-Security-Policy':"frame-ancestors 'none'",
  'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'
 };
 return createServer((req,res)=>{
  const end=(status,data='',extra={})=>{
   res.writeHead(status,{...headers,...extra});
   res.end(req.method==='HEAD'?undefined:data);
  };
  if(!['GET','HEAD'].includes(req.method))return end(405,'',{Allow:'GET, HEAD'});
  const requestUrl=req.url??'',rawPath=requestUrl.split('?')[0];
  if(rawPath==='/healthz')return end(200,'ok',{'Content-Type':'text/plain; charset=utf-8'});
  if(rawPath==='/robots.txt')return end(200,'User-agent: *\nDisallow: /\n',{'Content-Type':'text/plain; charset=utf-8'});
  if(!rawPath.startsWith('/')||/%|\\/.test(rawPath)||rawPath.split('/').some(p=>p==='.'||p==='..'))return end(404);
  const name=rawPath==='/'?'login.html':rawPath.slice(1);
  if(!assets.has(name))return end(404);
  if(!expected)return end(503);
  const token=/^Basic ([A-Za-z0-9+/]{1,512}={0,2})$/i.exec(req.headers.authorization??'')?.[1];
  const supplied=token&&createHash('sha256').update(Buffer.from(token,'base64')).digest();
  const primaryMatch=supplied&&timingSafeEqual(expected,supplied);
  const secondaryMatch=supplied&&secondary&&now()<TEMP_ACCESS_EXPIRES&&timingSafeEqual(secondary,supplied);
  if(!primaryMatch&&!secondaryMatch)return end(401,'',{'WWW-Authenticate':'Basic realm="LiveFloor DEV QA", charset="UTF-8"'});
  const data=assets.get(name);
  const common={'Content-Type':TYPES[extname(name)],'X-LiveFloor-QA-Candidate':candidate};
  if(name!=='v3-connected.html')return end(200,data,common);
  const params=new URLSearchParams(requestUrl.split('?').slice(1).join('?'));
  const on=params.getAll('qa-add-client').length===1&&params.get('qa-add-client')==='on';
  const output=on?Buffer.from(data.toString('utf8').replace(OFF,ON)):data;
  return end(200,output,{...common,'X-LiveFloor-QA-Variant':on?'on':'off'});
 });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const manifestBytes=await readFile(new URL('./allowlist.json',import.meta.url));
 if(digest(manifestBytes)!==EXPECTED_MANIFEST_SHA256)throw Error('QA manifest parity mismatch');
 const manifest=JSON.parse(manifestBytes);
 const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
 const assets=await prepareAssets(root,manifest);
 createQaServer(assets,process.env.RM_QA_BASIC_SHA256,manifest.candidate,process.env.RM_QA_TEMP_BASIC_SHA256).listen(Number(process.env.PORT||10000),'0.0.0.0');
}

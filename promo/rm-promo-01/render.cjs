'use strict';
// RM-PROMO-01 — rendu image par image de composition.html puis encodage MP4 1920×1080 (H.264, 30 i/s).
// Usage : node promo/rm-promo-01/render.cjs [sortie.mp4] [--from=s --to=s] [--stills=t1,t2,...]
const path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process');
const {chromium}=require('playwright');
const dir=__dirname,args=process.argv.slice(2);
const opt=k=>args.find(a=>a.startsWith('--'+k+'='))?.split('=')[1];
const output=path.resolve(args.find(a=>!a.startsWith('--'))||path.join(dir,'out','RM-PROMO-01.mp4'));
const pageFile=path.resolve(dir,opt('page')||'composition.html'),audio=opt('audio')&&path.resolve(opt('audio')),scale=Number(opt('scale')||1),crf=opt('crf')||'17',preset=opt('preset')||'slow';
(async()=>{
 const browser=await chromium.launch({args:['--allow-file-access-from-files']});
 try{
  const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:scale});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith('file:')?r.continue():r.abort());
  await page.goto('file://'+pageFile);
  await page.evaluate(()=>window.PROMO_READY);
  if(errors.length)throw Error(errors.join('\n'));
  const {fps,duration}=await page.evaluate(()=>window.PROMO_TIMELINE);
  const stills=opt('stills');
  if(stills){fs.mkdirSync(path.dirname(output),{recursive:true});
   for(const t of stills.split(',').map(Number)){await page.evaluate(t=>window.renderAt(t),t-1/fps);await page.evaluate(t=>window.renderAt(t),t);
    await page.screenshot({path:output.replace(/\.mp4$/,'')+'-'+String(t).replace('.','_')+'.png'});}
   return;}
  const from=Number(opt('from')||0),to=Number(opt('to')||duration);
  fs.mkdirSync(path.dirname(output),{recursive:true});
  const audioArgs=audio?['-ss',String(from),'-i',audio,'-map','0:v','-map','1:a','-c:a','aac','-b:a','256k','-shortest']:[];
  const ff=spawn('ffmpeg',['-y','-loglevel','error','-f','image2pipe','-framerate',String(fps),'-c:v','mjpeg','-i','-',...audioArgs,
   '-c:v','libx264','-preset',preset,'-crf',crf,'-pix_fmt','yuv420p','-movflags','+faststart','-r',String(fps),output],{stdio:['pipe','inherit','inherit']});
  const total=Math.round((to-from)*fps);
  await page.evaluate(t=>window.renderAt(t),from-1/fps); // image d'amorçage : vitesses connues dès la 1re image
  for(let i=0;i<total;i++){
   await page.evaluate(t=>window.renderAt(t),from+i/fps);
   const buf=await page.screenshot({type:'jpeg',quality:95});
   if(!ff.stdin.write(buf))await new Promise(r=>ff.stdin.once('drain',r));
   if(i%150===0)console.log('image',i,'/',total);
  }
  ff.stdin.end();await new Promise((ok,ko)=>ff.on('close',c=>c?ko(Error('ffmpeg '+c)):ok()));
  console.log('MP4',output);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
// RM-PROMO-01 film — rendu 4K parallèle : N processus rendent chacun une tranche de film.html (render.cjs --scale=2),
// puis assemblage sans réencodage, ajout du son, et version 1080p sous-échantillonnée depuis la 4K (plus nette).
// Usage : node promo/rm-promo-01/film/render-film.cjs [--workers=3]
const path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process');
const dir=__dirname,root=path.resolve(dir,'..'),out=path.join(dir,'out');fs.mkdirSync(out,{recursive:true});
const workers=Number((process.argv.find(a=>a.startsWith('--workers='))||'=3').split('=')[1]);
const cues=JSON.parse(fs.readFileSync(path.join(dir,'cues.js'),'utf8').split('=').slice(1).join('=').trim().replace(/;$/,''));
const {fps,duration}=cues,frames=Math.round(duration*fps);
const run=(cmd,args,label)=>new Promise((ok,ko)=>{const p=spawn(cmd,args,{cwd:root,stdio:['ignore','pipe','pipe']});
 p.stdout.on('data',d=>process.stdout.write(`[${label}] ${d}`));p.stderr.on('data',d=>process.stderr.write(`[${label}] ${d}`));
 p.on('close',c=>c?ko(Error(label+' '+c)):ok());});
(async()=>{
 const t0=Date.now(),chunks=[];
 for(let k=0;k<workers;k++){const a=Math.round(frames*k/workers),b=Math.round(frames*(k+1)/workers);chunks.push({k,from:a/fps,to:b/fps,file:path.join(out,`chunk-${k}.mp4`)});}
 await Promise.all(chunks.map(c=>run('node',['render.cjs',c.file,'--page=film/film.html','--scale=2','--crf=19','--preset=medium',`--from=${c.from}`,`--to=${c.to}`],'tranche '+c.k)));
 const list=path.join(out,'chunks.txt');fs.writeFileSync(list,chunks.map(c=>`file '${c.file}'`).join('\n')+'\n');
 const master=path.join(out,'RestoManager-film-90s-4K.mp4'),hd=path.join(out,'RestoManager-film-90s-1080p.mp4'),music=path.join(out,'film-music.wav');
 await run('ffmpeg',['-y','-loglevel','error','-f','concat','-safe','0','-i',list,'-i',music,'-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','320k','-shortest','-movflags','+faststart',master],'4K');
 await run('ffmpeg',['-y','-loglevel','error','-i',master,'-vf','scale=1920:1080:flags=lanczos','-c:v','libx264','-preset','slow','-crf','18','-pix_fmt','yuv420p','-c:a','copy','-movflags','+faststart',hd],'1080p');
 for(const c of chunks)fs.unlinkSync(c.file);fs.unlinkSync(list);
 console.log('Terminé en',Math.round((Date.now()-t0)/60000),'min →',master,hd);
})().catch(e=>{console.error(e);process.exitCode=1;});

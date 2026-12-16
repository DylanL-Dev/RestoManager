'use strict';
// RM-PROMO-01 — exporte les sous-titres FR (SRT) depuis timeline.js.  Usage : node subtitles.cjs [sortie.srt]
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ctx={window:{}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'timeline.js'),'utf8'),ctx);
const tl=ctx.window.PROMO_TIMELINE,out=path.resolve(process.argv[2]||path.join(__dirname,'out','RM-PROMO-01.fr.srt'));
const ts=s=>{const ms=Math.round(s*1000),p=(n,l=2)=>String(n).padStart(l,'0');
 return `${p(Math.floor(ms/3600000))}:${p(Math.floor(ms/60000)%60)}:${p(Math.floor(ms/1000)%60)},${p(ms%1000,3)}`;};
const cues=[{a:0.5,b:5.7,text:'Du premier client à la dernière table. Trois appareils, un seul service.'},...tl.subs,
 {a:56.2,b:59.6,text:'RestoManager, par Web Labs. Demander une démo.'}];
fs.mkdirSync(path.dirname(out),{recursive:true});
fs.writeFileSync(out,cues.map((c,i)=>`${i+1}\n${ts(c.a)} --> ${ts(c.b)}\n${c.text.replace(/<[^>]+>/g,'')}\n`).join('\n'));
console.log(out,cues.length+' sous-titres');

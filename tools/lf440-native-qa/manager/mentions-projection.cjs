'use strict';
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>obj(x)&&Object.keys(x).sort().join('|')===keys.slice().sort().join('|');
function validMentions(m,revision){
 if(m===null)return true;
 if(revision===0||!obj(m))return false;
 const note=Object.hasOwn(m,'occasion_note');
 if(!exact(m,['v','vip','regular','occasion',...(note?['occasion_note']:[])])||m.v!==1||typeof m.vip!=='boolean'||typeof m.regular!=='boolean'||![null,'birthday','wedding','other'].includes(m.occasion)||!(m.vip||m.regular||m.occasion!==null))return false;
 if(!note)return true;
 if(m.occasion!=='other'||typeof m.occasion_note!=='string')return false;
 const n=[...m.occasion_note.replace(/^ +| +$/g,'')].length;
 return n>=1&&n<=80;
}
function validateMentionsProjection(data,requested,fixtureIds){
 return Array.isArray(requested)&&Array.isArray(fixtureIds)&&requested.every(id=>typeof id==='string'&&fixtureIds.includes(id))&&Array.isArray(data)&&data.length<=requested.length&&data.every(r=>exact(r,['id','revision','mentions'])&&requested.includes(r.id)&&fixtureIds.includes(r.id)&&Number.isSafeInteger(r.revision)&&r.revision>=0&&r.revision<=2147483647&&validMentions(r.mentions,r.revision))&&new Set(data.map(r=>r.id)).size===data.length;
}
module.exports={validateMentionsProjection};

'use strict';
const {BACKEND}=require('./guard.cjs');
const names=['restomanager-hotel-reception','restomanager-hotel-post'];
function checkOffHTML(html){
 for(const name of names){
  const tags=[...html.matchAll(/<meta\b[^>]*>/gi)].map(m=>m[0]).filter(tag=>new RegExp('(?:^|\\s)name\\s*=\\s*["\']'+name+'["\']','i').test(tag));
  if(tags.length!==1||tags[0]!=='<meta name="'+name+'" content="off">')throw Error('Hotel feature flag not exact OFF');
 }
}
function hotelForbidden(u,{authenticated=true}={}){
 if(u.origin===BACKEND&&u.pathname==='/functions/v1/rm-hotel-reception')return true;
 return authenticated&&u.origin==='https://dev.livefloor.fr'&&(u.pathname.startsWith('/ui/reception-hotel/')||u.pathname==='/reception-hotel-dev.html');
}
const ackPath='/rest/v1/rpc/reception_mark_notifications_read_v1';
const claimPath='/rest/v1/rpc/express_claims_v2';
module.exports={checkOffHTML,hotelForbidden,ackPath,claimPath,names};

// DEV-only transport. No SMTP credential, database credential or signing key leaves the Edge.
// The relay returns an accepted-for-delivery receipt, not proof of mailbox delivery.
export const O2SWITCH_DEV_RELAY='https://mail-dev.livefloor.fr/relay.php';
export const O2SWITCH_DEV_SENDER='reservation@livefloor.fr';
const idPattern=/^rm015-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const emailPattern=/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const encoder=new TextEncoder(), bytes=x=>encoder.encode(x).length;
const header=(v,max)=>typeof v==='string'&&Boolean(v.trim())&&bytes(v)<=max&&!/[\x00-\x1f\x7f]/.test(v);
const content=(v,max)=>typeof v==='string'&&v.length>0&&bytes(v)<=max&&!v.includes('\0');
const email=v=>header(v,254)&&emailPattern.test(v)&&!v.startsWith('.')&&!v.includes('..')&&!v.includes('@-');
const providerError=(permanent=false,deliveryUncertain=false)=>Object.assign(Error('o2switch mail relay request not accepted'),{permanent,deliveryUncertain});
export function isO2switchDevRecipient(value,testRecipient){return email(testRecipient)&&value===testRecipient;}
export function verifyO2switchSettings({url,hmacKey,testRecipient}){
 if(url!==O2SWITCH_DEV_RELAY||typeof hmacKey!=='string'||!/^[0-9a-f]{64}$/.test(hmacKey)||!email(testRecipient))throw Error('o2switch mail relay configuration invalid');
 return true;
}
export function o2switchTransport({url,hmacKey,testRecipient,fetcher=fetch,now=Date.now}){
 return async(message,{idempotencyKey})=>{
  verifyO2switchSettings({url,hmacKey,testRecipient});
  if(!idPattern.test(idempotencyKey)||!isO2switchDevRecipient(message?.to,testRecipient)||!header(message?.fromName,256)||!header(message?.subject,512)||!content(message?.text,20*1024)||!content(message?.html,110*1024))throw providerError(true);
  const body=JSON.stringify({to:message.to,fromName:message.fromName,subject:message.subject,text:message.text,html:message.html});
  if(bytes(body)>180*1024)throw providerError(true);
  const timestamp=String(Math.floor(now()/1000));
  if(!/^\d{10}$/.test(timestamp))throw providerError();
  const signingKey=await crypto.subtle.importKey('raw',Uint8Array.from(hmacKey.match(/../g),part=>parseInt(part,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',signingKey,encoder.encode('lf-mail-v1\n'+timestamp+'\n'+idempotencyKey+'\n'+body))),b=>b.toString(16).padStart(2,'0')).join('');
  let response;
  try{
   response=await fetcher(O2SWITCH_DEV_RELAY,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Idempotency-Key':idempotencyKey,'X-LF-Timestamp':timestamp,'X-LF-Signature':signature},body,signal:AbortSignal.timeout(12000)});
  }catch{throw providerError();}
  let answer;
  try{
   // Our relay response is bounded; never propagate provider data into exceptions/logs.
   const reader=response.body?.getReader();if(!reader)throw Error();
   let size=0;const chunks=[];for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();throw Error();}chunks.push(value);}
   const raw=new Uint8Array(size);let offset=0;for(const c of chunks){raw.set(c,offset);offset+=c.byteLength;}answer=JSON.parse(new TextDecoder().decode(raw));
  }catch{throw providerError();}
  if(!response.ok){
   const permanent=response.status===422||response.status===409&&['UNCERTAIN','CONFLICT'].includes(answer?.error);
   throw providerError(permanent,response.status===409&&answer?.error==='UNCERTAIN');
  }
  if(typeof answer?.id!=='string'||!/^o2s-[0-9a-f]{64}$/.test(answer.id))throw providerError();
  return {id:answer.id};
 };
}

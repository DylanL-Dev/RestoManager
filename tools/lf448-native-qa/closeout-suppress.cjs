'use strict';
// Scope only the unrelated stable closeout startup read to rejection, never network.
const isOptionalCloseout=(name,body,day)=>name==='rm012_services_v1'&&body!==null&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).sort().join(',')==='p_before,p_date,p_limit'&&body.p_before===null&&(body.p_date===null||body.p_date===day)&&body.p_limit===30;
module.exports={isOptionalCloseout};

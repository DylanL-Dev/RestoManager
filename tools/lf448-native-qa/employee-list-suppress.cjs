'use strict';
const {BACKEND}=require('./guard.cjs');
// Unrelated employee manager startup. Never send or synthesize an employee response; reject the exact two attempts.
const isOptionalEmployeeList=({origin,method,path,body,role,verified})=>origin===BACKEND&&method==='POST'&&path==='/functions/v1/rm-employee'&&role==='fb_admin'&&verified===true&&body!==null&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).join(',')==='operation'&&body.operation==='list';
module.exports={isOptionalEmployeeList};

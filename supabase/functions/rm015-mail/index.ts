import {createDatabaseRpc} from '../_shared/rm015-gateway.mjs';
import {createMailWorker,resendTransport} from '../_shared/rm015-mail.mjs';
import {mailSettings,reservationMail} from '../_shared/lf-reservation-mail.mjs';
// Même projet et mêmes origines exactes que la réservation publique : tout autre environnement est refusé.
const PROJECT_URL='https://lykoybacslvmhtzftqsf.supabase.co';
const env=(name:string)=>Deno.env.get(name)||'';
Deno.serve(createMailWorker({
 enabled:env('RM015_EMAIL_ENABLED')==='true'&&env('RM015_EMAIL_PROVIDER')==='resend',
 // Rappel H-1 : demande aussi la proposition SQL lf-email-02-reminder.
 reminders:()=>env('RM015_REMINDERS_ENABLED')==='true',
 keys:JSON.parse(env('RM015_TOKEN_KEYS_JSON')||'{}'),workerSecret:env('RM015_MAIL_WORKER_SECRET'),publicBase:env('RM015_PUBLIC_BASE'),
 prepare:()=>{if(env('SUPABASE_URL').replace(/\/$/,'')!==PROJECT_URL||!env('RM015_RESEND_API_KEY')||!env('RM015_EMAIL_FROM'))throw Error('Email settings missing');return mailSettings({publicBase:env('RM015_PUBLIC_BASE'),assetBase:env('RM015_EMAIL_ASSET_BASE'),origins:env('RM015_ALLOWED_ORIGINS').split(',').map(v=>v.trim()).filter(Boolean)});},
 render:reservationMail,
 rpc:createDatabaseRpc({url:env('SUPABASE_URL'),secret:env('SUPABASE_SECRET_KEY')||env('SUPABASE_SERVICE_ROLE_KEY')}),
 sendMessage:resendTransport({apiKey:env('RM015_RESEND_API_KEY'),from:env('RM015_EMAIL_FROM')})
}));

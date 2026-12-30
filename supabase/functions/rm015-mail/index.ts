import {createDatabaseRpc} from '../_shared/rm015-gateway.mjs';
import {createMailWorker} from '../_shared/rm015-mail.mjs';
import {mailSettings,reservationMail} from '../_shared/lf-reservation-mail.mjs';
import {o2switchTransport,isO2switchDevRecipient,verifyO2switchSettings,O2SWITCH_DEV_SENDER} from '../_shared/lf-o2switch-mail.mjs';
// Projet DEV strict et relais HTTPS fixe. Aucun SMTP direct ni fournisseur de secours.
const PROJECT_URL='https://lykoybacslvmhtzftqsf.supabase.co';
const env=(name:string)=>Deno.env.get(name)||'';
const workerSecret=env('RM015_MAIL_WORKER_SECRET');
const relay={url:env('RM015_O2SWITCH_RELAY_URL'),hmacKey:env('RM015_O2SWITCH_HMAC_KEY'),testRecipient:env('RM015_O2SWITCH_TEST_RECIPIENT')};
Deno.serve(createMailWorker({
 enabled:env('RM015_EMAIL_ENABLED')==='true'&&env('RM015_EMAIL_PROVIDER')==='o2switch',
 // Rappel H-1 : demande aussi la proposition SQL lf-email-02-reminder.
 reminders:()=>env('RM015_REMINDERS_ENABLED')==='true',
 keys:JSON.parse(env('RM015_TOKEN_KEYS_JSON')||'{}'),workerSecret,publicBase:env('RM015_PUBLIC_BASE'),
 prepare:()=>{if(workerSecret.length<32||workerSecret===relay.hmacKey||env('SUPABASE_URL').replace(/\/$/,'')!==PROJECT_URL||env('RM015_EMAIL_FROM')!==O2SWITCH_DEV_SENDER)throw Error('Email settings missing');verifyO2switchSettings(relay);return mailSettings({publicBase:env('RM015_PUBLIC_BASE'),assetBase:env('RM015_EMAIL_ASSET_BASE'),origins:env('RM015_ALLOWED_ORIGINS').split(',').map(v=>v.trim()).filter(Boolean)});},
 allowRecipient:(to:string)=>isO2switchDevRecipient(to,relay.testRecipient),
 render:reservationMail,
 rpc:createDatabaseRpc({url:env('SUPABASE_URL'),secret:env('SUPABASE_SECRET_KEY')||env('SUPABASE_SERVICE_ROLE_KEY')}),
 sendMessage:o2switchTransport(relay)
}));

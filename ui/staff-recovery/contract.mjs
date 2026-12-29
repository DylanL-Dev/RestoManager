export const DEV_RECOVERY_ORIGINS = Object.freeze([
  'https://dev.livefloor.fr',
  'https://restomanager-v3-supabase-integration.onrender.com'
]);
export const RECOVERY_PATH = '/staff-recovery.html';
export const DEV_AUTH_ORIGIN = 'https://lykoybacslvmhtzftqsf.supabase.co';
export const RECOVERY_ENDPOINT = DEV_AUTH_ORIGIN+'/functions/v1/lf401-staff-recovery';

export function validPassword(password,confirmation) {
  return typeof password==='string' && password===confirmation && password.length<=72 &&
    [...password].length>=12 && new TextEncoder().encode(password).length<=72 && Boolean(password.trim());
}

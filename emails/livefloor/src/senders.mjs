// Senders per category, as configuration variables only. No real address lives in this public repo.
// At send time the integration reads the variable named in `fromEnv` (e.g. from Supabase secrets).
export const KIND = Object.freeze({ commercial: 'commercial', transactional: 'transactional' });

export const SENDERS = Object.freeze({
  commercial:  { kind: KIND.commercial,    displayName: 'LiveFloor',            fromEnv: 'LF_EMAIL_FROM_COMMERCIAL',  replyToEnv: 'LF_EMAIL_REPLY_TO_COMMERCIAL' },
  account:     { kind: KIND.transactional, displayName: 'LiveFloor Sécurité',   fromEnv: 'LF_EMAIL_FROM_ACCOUNT',     replyToEnv: null },
  reservation: { kind: KIND.transactional, displayName: '{restaurant} via LiveFloor', fromEnv: 'LF_EMAIL_FROM_RESERVATION', replyToEnv: 'LF_EMAIL_REPLY_TO_RESERVATION' },
  support:     { kind: KIND.transactional, displayName: 'Assistance LiveFloor', fromEnv: 'LF_EMAIL_FROM_SUPPORT',     replyToEnv: 'LF_EMAIL_REPLY_TO_SUPPORT' },
});

const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** Builds the From header from the environment. Throws if the variable is missing: never a default address. */
export function resolveSender(category, env, { restaurant } = {}) {
  const sender = SENDERS[category];
  if (!sender) throw new Error(`Unknown email category "${category}"`);
  const address = env?.[sender.fromEnv];
  if (typeof address !== 'string' || !ADDRESS.test(address)) throw new Error(`Sender variable ${sender.fromEnv} is missing or invalid`);
  const name = sender.displayName.replace('{restaurant}', String(restaurant || 'Votre restaurant')).replace(/[\r\n"<>]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 90);
  const replyTo = sender.replyToEnv && ADDRESS.test(env?.[sender.replyToEnv] || '') ? env[sender.replyToEnv] : null;
  return { from: `"${name}" <${address}>`, replyTo, kind: sender.kind };
}

/** Placeholder shown in the gallery: the variable name, never an address. */
export function senderPreview(category, { restaurant } = {}) {
  const s = SENDERS[category];
  return `${s.displayName.replace('{restaurant}', restaurant || 'Votre restaurant')} <\${${s.fromEnv}}>`;
}

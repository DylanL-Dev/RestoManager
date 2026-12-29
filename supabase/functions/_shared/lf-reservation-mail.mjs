/* LF-EMAIL-02 — rendu des e-mails de réservation avec les modèles #403, pour la file rm015_mail existante.
 * Aucun envoi ici. Seules les données nécessaires sont lues : ni allergie, ni note, ni chambre, ni téléphone du client. */
import {SHELL} from './lf-reservation-shell.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const line = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
const invalid = () => { throw Object.assign(Error('Invalid transactional email data'), {permanent: true}); };
const LOCAL = ['localhost', '127.0.0.1'];

/** Adresses publiques vérifiées avant toute lecture de la file, contre la liste exacte des origines de l'environnement : une erreur de réglage ne consomme aucun e-mail. */
export function mailSettings({publicBase, assetBase, origins}) {
  const parse = value => { let url; try { url = new URL(value); } catch { throw Error('Email settings invalid'); } if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.includes(url.hostname)))) throw Error('Email settings invalid'); return url.href.endsWith('/') ? url : new URL(url.href + '/'); };
  const base = parse(publicBase), asset = parse(assetBase); if (asset.origin !== base.origin || !Array.isArray(origins) || !origins.includes(base.origin)) throw Error('Email settings invalid');
  const page = file => new URL(file, base).href;
  return Object.freeze({base: base.href, asset: asset.href.replace(/\/$/, ''), legalUrl: page('mentions-legales.html'), privacyUrl: page('confidentialite.html'), termsUrl: page('cgu.html')});
}

const KEPT = 'Votre réservation initiale reste conservée. Retrouvez son récapitulatif à jour avec votre lien personnel.';
/* icône, sur-titre, titre, introduction, titre du récapitulatif, note, états acceptés. */
const COPY = {
  confirmed: {icon: 'circle-check', states: ['confirmed'], subject: v => `Réservation confirmée — ${v.restaurant}`, eyebrow: 'Réservation confirmée', title: 'Votre table vous attend', intro: 'votre réservation est confirmée. Nous avons hâte de vous accueillir.'},
  modified: {icon: 'pencil', states: ['confirmed'], subject: v => `Réservation modifiée — ${v.restaurant}`, eyebrow: 'Réservation modifiée', title: 'Votre réservation a été mise à jour', intro: 'voici le nouveau récapitulatif de votre réservation.', details: 'Nouveau récapitulatif'},
  cancelled: {icon: 'circle-x', states: ['cancelled'], subject: v => `Réservation annulée — ${v.restaurant}`, eyebrow: 'Réservation annulée', title: 'L’annulation est enregistrée', intro: 'votre réservation est annulée. Aucune table ne vous est réservée pour ce créneau.', details: 'Réservation annulée'},
  reminder: {icon: 'bell', states: ['confirmed'], subject: v => `Rappel : ${v.restaurant} vous attend à ${v.time}`, preheader: v => `${v.date} · ${v.covers} · pensez à prévenir en cas d’empêchement`, eyebrow: 'Rappel', title: 'C’est bientôt l’heure', intro: 'petit rappel de votre réservation. Un empêchement ? Prévenez l’établissement, la table pourra profiter à d’autres.'},
  pending: {icon: 'clock-3', states: ['pending', 'pending_change'], subject: v => `${v.change ? 'Modification' : 'Demande'} en attente — ${v.restaurant}`, eyebrow: 'En attente de confirmation', title: v => v.change ? 'Votre modification attend une réponse' : 'Votre demande attend une réponse', intro: 'l’établissement a bien reçu votre demande. Elle n’est pas encore confirmée.', details: 'Votre demande', notice: v => ['Pas encore confirmé', `Réponse attendue avant le ${v.deadline}.${v.change ? ' ' + KEPT : ''}`]},
  rejected: {icon: 'circle-x', states: ['rejected', 'confirmed'], subject: v => `${v.change ? 'Modification' : 'Demande'} non confirmée — ${v.restaurant}`, eyebrow: 'Demande non confirmée', title: v => v.change ? 'Votre modification n’a pas été acceptée' : 'Votre demande n’a pas été acceptée', intro: v => v.change ? 'l’établissement n’a pas pu accepter votre modification.' : 'l’établissement n’a pas pu accepter votre demande. Aucune table ne vous est réservée.', details: v => v.change ? 'Votre réservation' : 'Votre demande', notice: v => v.change ? ['Réservation conservée', KEPT] : null},
  expired: {icon: 'clock-3', states: ['expired', 'confirmed'], subject: v => `${v.change ? 'Modification' : 'Demande'} expirée — ${v.restaurant}`, eyebrow: 'Demande expirée', title: v => v.change ? 'Votre modification a expiré' : 'Votre demande a expiré', intro: v => v.change ? 'votre demande de modification n’a pas reçu de réponse à temps.' : 'votre demande n’a pas reçu de réponse à temps. Aucune table ne vous est réservée.', details: v => v.change ? 'Votre réservation' : 'Votre demande', notice: v => v.change ? ['Réservation conservée', KEPT] : null},
  change_superseded: {icon: 'pencil', states: ['confirmed', 'cancelled'], subject: v => `Réservation mise à jour — ${v.restaurant}`, eyebrow: 'Réservation mise à jour', title: 'L’établissement a mis à jour votre réservation', intro: 'votre demande de modification est remplacée par ce récapitulatif.', details: 'Votre réservation'}
};
export const MAIL_EVENTS = Object.freeze(Object.keys(COPY));

const PARIS = 'Europe/Paris'; // seul fuseau géré par le moteur de réservation (rm015_booking_draft)
const dateText = iso => { const s = new Intl.DateTimeFormat('fr-FR', {timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'}).format(new Date(iso + 'T12:00:00Z')); return s[0].toUpperCase() + s.slice(1); };
function phoneOf(value) {
  const text = line(value, 40), digits = (text.startsWith('+') ? text.replace(/\(0\)/g, '') : text).replace(/[^0-9]/g, '');
  return /^\+?[0-9 ().-]+$/.test(text) && digits.length >= 6 && digits.length <= 15 ? {text, tel: 'tel:' + (text.startsWith('+') ? '+' : '') + digits} : null;
}
function initialsOf(name) {
  const words = name.split(/[\s'’-]+/).filter(w => /^[\p{L}\p{N}]/u.test(w)), strong = words.filter(w => !/^(l|la|le|les|de|des|du|d|et|au|aux|chez)$/i.test(w));
  return (strong.length ? strong : words).slice(0, 2).map(w => [...w][0].toUpperCase()).join('') || 'R';
}
/** Un seul passage : une valeur qui contiendrait {{x}} ou un commentaire n'est jamais réinterprétée. */
function fill(parts, values) {
  let html = SHELL; for (const [name, keep] of Object.entries(parts)) { const a = `<!--lf:${name}-->`, b = `<!--/lf:${name}-->`, i = html.indexOf(a), j = html.indexOf(b); html = keep ? html.slice(0, i) + html.slice(i + a.length, j) + html.slice(j + b.length) : html.slice(0, i) + html.slice(j + b.length); }
  return html.replace(/\{\{(\w+)\}\}/g, (_, key) => { if (!(key in values)) throw Error('Email field missing: ' + key); return esc(values[key]); });
}

/** @returns {{to:string, fromName:string, subject:string, text:string, html:string}} */
export function reservationMail(job, token, settings, now = Date.now()) {
  const copy = Object.hasOwn(COPY, job.event) ? COPY[job.event] : invalid(), r = job.record;
  if (!/^[a-f0-9]{64}$/.test(token) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(job.restaurant || '') || job.restaurant.length < 3 || job.restaurant.length > 80 || !r || !copy.states.includes(r.state)) invalid();
  if (typeof job.email !== 'string' || job.email.length > 254 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(job.email)) invalid();
  if (r.tokenExpiresAt && !(Date.parse(r.tokenExpiresAt) > now)) invalid();
  const change = Boolean(r.booking), d = job.event === 'pending' ? r.draft : r.booking || r.draft;
  // Un refus ou une expiration sans réservation ne peut pas annoncer un dossier confirmé, et inversement.
  if (['confirmed', 'modified', 'reminder'].includes(job.event) && !r.booking || ['rejected', 'expired'].includes(job.event) && change !== (r.state === 'confirmed')) invalid();
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d.date || '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time || '') || !Number.isInteger(d.party) || d.party < 1 || d.party > 50) invalid();
  const day = new Date(d.date + 'T12:00:00Z'); if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== d.date) invalid();
  const reference = line(r.reference, 40); if (!reference) invalid();

  const link = new URL('reservation/live.html', settings.base); link.searchParams.set('restaurant', job.restaurant); link.hash = 'manage=' + token;
  const profile = job.restaurantProfile || {}, restaurant = line(job.restaurantName, 80) || 'Votre restaurant', address = typeof profile.address === 'string' ? line(profile.address, 300) : '', phone = typeof profile.phone === 'string' ? phoneOf(profile.phone) : null;
  const first = line(job.firstName ?? r.contact?.firstName, 40), hello = first ? `Bonjour ${first}, ` : 'Bonjour, ';
  const v = {restaurant, change, time: d.time.replace(':', ' h ')};
  if (job.event === 'pending') { const at = new Date(r.deadline); if (!r.deadline || !Number.isFinite(at.getTime())) invalid(); const part = o => new Intl.DateTimeFormat('fr-FR', {timeZone: PARIS, ...o}).format(at); v.deadline = `${part({day: 'numeric', month: 'long'})} à ${part({hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).replace(':', ' h ')}`; }
  const say = value => typeof value === 'function' ? value(v) : value;
  const date = v.date = dateText(d.date), covers = v.covers = `${d.party} personne${d.party > 1 ? 's' : ''}`, title = say(copy.title), intro = hello + say(copy.intro), details = say(copy.details), notice = say(copy.notice), subject = line(copy.subject(v), 150);
  const open = r.state !== 'cancelled' && r.state !== 'rejected' && r.state !== 'expired', modify = open && r.canModify === true, cancel = open && r.canCancel === true;
  const reason = `Vous recevez ce message car une ${r.booking ? 'réservation a été enregistrée à votre nom' : 'demande de réservation a été faite'} chez ${restaurant}.`, url = link.href;
  const html = fill({detailsTitle: details, notice, modify, cancel, call: phone, address, phone, contact: address || phone}, {
    subject, preheader: say(copy.preheader) || `${date} à ${v.time} · ${covers}`, restaurant, initials: initialsOf(restaurant), asset: settings.asset, heroIcon: copy.icon, eyebrow: copy.eyebrow, title, intro, detailsTitle: details, noticeTitle: notice?.[0], notice: notice?.[1],
    date, time: v.time, covers, reference, viewUrl: url, modifyUrl: url, cancelUrl: url, address, phone: phone?.text, tel: phone?.tel, reason, legalUrl: settings.legalUrl, privacyUrl: settings.privacyUrl, termsUrl: settings.termsUrl
  });
  const text = [
    `${restaurant} — Réservation`, title.toUpperCase(), intro, [details, `- Date : ${date}`, `- Heure : ${v.time}`, `- Couverts : ${covers}`, `- Référence : ${reference}`].filter(Boolean).join('\n'), notice && `[${notice[0]}] ${notice[1]}`,
    ['Vos actions', `- Consulter ma réservation : ${url}`, modify && `- Modifier ma réservation : ${url}`, cancel && `- Annuler ma réservation : ${url}`, phone && `- Appeler l’établissement : ${phone.tel.slice(4)}`].filter(Boolean).join('\n'),
    (address || phone) && ['L’établissement', address, phone && `Téléphone : ${phone.text}`].filter(Boolean).join('\n'), 'Ces liens sont personnels : ne les partagez pas. Aucun compte n’est nécessaire.',
    `À bientôt,\nL’équipe de ${restaurant}\nPropulsé par LiveFloor · une solution Web Labs`, `—\n${reason}\nMessage de service : il ne contient aucune publicité.\nMentions légales : ${settings.legalUrl}\nConfidentialité : ${settings.privacyUrl}\nConditions d’utilisation : ${settings.termsUrl}`
  ].filter(Boolean).join('\n\n') + '\n';
  return {to: job.email, fromName: `${restaurant.replace(/["<>\\,;:@]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 60) || 'Votre restaurant'} via LiveFloor`, subject, text, html};
}

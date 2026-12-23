// RM-LIVEFLOOR-UX-FINAL (RM-RELEASE-05B) — informations client optionnelles.
//
// VIP (Crown dorée) et Habitué (Star bleue) : indépendants et cumulables.
// Occasion : une seule à la fois — Anniversaire (Cake), Anniversaire de mariage (Heart) ou
// Autre occasion (PartyPopper) avec précision facultative. Aucune date de naissance n'est demandée
// ni conservée. Les allergies restent prioritaires dans tous les affichages.
//
// ÉTAT DES CHAMPS (vérifié sur DEV 6d9ba4d) : `public.reservations` ne possède AUCUNE colonne
// VIP / habitué / occasion. `rm-livefloor-data.mjs` lit `row.vip`/`row.isVip`, mais
// `service-snapshot.js` ne les produit jamais. Ce module définit donc le CONTRAT de lecture/écriture
// (colonne proposée `guest_mentions jsonb`, voir supabase/proposals/rm-livefloor-ux-final/) sans
// simuler de persistance : `createMentionsStore` refuse toute écriture tant qu'aucune persistance
// réelle n'est déclarée par l'appelant.

export const MENTIONS_VERSION = 1;
export const OCCASION_NOTE_MAX = 80;

export const FLAGS = Object.freeze({
  vip: Object.freeze({label: 'VIP', icon: 'crown', tone: 'gold'}),
  regular: Object.freeze({label: 'Habitué', icon: 'star', tone: 'blue'})
});
export const OCCASIONS = Object.freeze({
  birthday: Object.freeze({label: 'Anniversaire', icon: 'cake', tone: 'rose'}),
  wedding: Object.freeze({label: 'Anniversaire de mariage', icon: 'heart', tone: 'rose'}),
  other: Object.freeze({label: 'Autre occasion', icon: 'party-popper', tone: 'violet'})
});

export const EMPTY_MENTIONS = Object.freeze({vip: false, regular: false, occasion: null, occasionNote: ''});

const cleanNote = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, OCCASION_NOTE_MAX);

/** Normalisation stricte : seul `true` active un drapeau ; toute date (naissance…) est ignorée. */
export function normalizeMentions(input) {
  const src = input && typeof input === 'object' ? input : {};
  const occasion = Object.hasOwn(OCCASIONS, src.occasion) ? src.occasion : null;
  return Object.freeze({
    vip: src.vip === true,
    regular: src.regular === true,
    occasion,
    occasionNote: occasion === 'other' ? cleanNote(src.occasionNote) : ''
  });
}

export const hasMentions = m => { const n = normalizeMentions(m); return n.vip || n.regular || n.occasion !== null; };
export const sameMentions = (a, b) => JSON.stringify(normalizeMentions(a)) === JSON.stringify(normalizeMentions(b));

export const toggleFlag = (m, flag) => {
  if (!Object.hasOwn(FLAGS, flag)) throw Error(`Mention inconnue : ${flag}`);
  const n = normalizeMentions(m);
  return normalizeMentions({...n, [flag]: !n[flag]});
};
export const setOccasion = (m, occasion, occasionNote = '') =>
  normalizeMentions({...normalizeMentions(m), occasion: occasion || null, occasionNote});
export const clearMentions = () => EMPTY_MENTIONS;

/**
 * Badges ordonnés pour toutes les surfaces (plan, attendus, fiche, Coup de feu, détails).
 * Allergies TOUJOURS en premier ; puis VIP, Habitué, occasion.
 */
export function mentionBadges(mentions, {allergy = ''} = {}) {
  const m = normalizeMentions(mentions), out = [];
  const al = String(allergy ?? '').trim();
  if (al) out.push({key: 'allergy', icon: 'triangle-alert', tone: 'danger', label: 'Allergies', detail: al, priority: 0});
  if (m.vip) out.push({key: 'vip', ...FLAGS.vip, detail: '', priority: 1});
  if (m.regular) out.push({key: 'regular', ...FLAGS.regular, detail: '', priority: 2});
  if (m.occasion) out.push({key: m.occasion, ...OCCASIONS[m.occasion], detail: m.occasion === 'other' ? m.occasionNote : '', priority: 3});
  return out;
}

/* ——— Contrat de stockage (proposition : colonne `guest_mentions jsonb`) ——— */
export function toStorage(mentions) {
  const m = normalizeMentions(mentions);
  if (!hasMentions(m)) return null; // suppression : la colonne revient à NULL
  const out = {v: MENTIONS_VERSION, vip: m.vip, regular: m.regular, occasion: m.occasion};
  if (m.occasion === 'other' && m.occasionNote) out.occasion_note = m.occasionNote;
  return out;
}
export function fromStorage(json) {
  if (!json || typeof json !== 'object' || json.v !== MENTIONS_VERSION) return EMPTY_MENTIONS;
  return normalizeMentions({vip: json.vip, regular: json.regular, occasion: json.occasion, occasionNote: json.occasion_note});
}

/**
 * Lecture depuis une ligne de l'instantané. `source` indique si la donnée vient réellement du
 * serveur ('column') ou si le champ n'existe pas encore ('none' → aucune mention affichée).
 */
export function readGuestMentions(row) {
  if (row && Object.hasOwn(row, 'guestMentions')) return {mentions: fromStorage(row.guestMentions), source: 'column'};
  return {mentions: EMPTY_MENTIONS, source: 'none'};
}

/** Patch d'écriture minimal (null si rien ne change). */
export function mentionsPatch(before, after) {
  return sameMentions(before, after) ? null : {guest_mentions: toStorage(after)};
}

/**
 * Magasin d'écriture. `persistence` DOIT être fourni par l'appelant (RPC serveur une fois la
 * migration appliquée). Sans persistance déclarée, l'écriture est refusée : aucune donnée n'est
 * gardée en mémoire ou en stockage local pour faire croire qu'elle est enregistrée.
 */
export function createMentionsStore({persistence = null} = {}) {
  const available = Boolean(persistence && persistence.available === true && typeof persistence.write === 'function');
  return Object.freeze({
    available,
    reason: available ? '' : 'Informations client non enregistrables : champ serveur en attente de migration.',
    async write({reservationId, revision, version, mentionsRevision, before, after}) {
      if (!available) throw Object.assign(Error('Informations client non enregistrables pour le moment.'), {code: 'MENTIONS_NOT_PERSISTED'});
      if (typeof reservationId !== 'string' || !reservationId) throw Object.assign(Error('Réservation requise.'), {code: 'INVALID'});
      const patch = mentionsPatch(before, after);
      if (!patch) return {ok: true, changed: false};
      const result = await persistence.write({reservationId, revision, ...(version == null ? {} : {version}), ...(mentionsRevision == null ? {} : {mentionsRevision}), patch});
      return {ok: true, changed: true, result};
    }
  });
}

// Private contract: only a revision obtained in the same authenticated shared snapshot may be used.
export function privateMentionsWriteArgs(input,snapshot) {
  const {reservationId,revision,mentionsRevision,patch}=input;
  const row=snapshot?.reservations?.find(r=>r.id===reservationId);
  if (!snapshot?.fresh || revision==null || snapshot.revision!==revision || !row ||
      !Object.hasOwn(row,'guestMentions') || !Number.isSafeInteger(mentionsRevision) ||
      mentionsRevision<0 || row.guestMentionsRevision!==mentionsRevision ||
      !patch || !Object.hasOwn(patch,'guest_mentions')) {
    throw Object.assign(Error('La fiche a changé ou reste à synchroniser.'),{code:'40001'});
  }
  return {p_id:reservationId,p_revision:mentionsRevision,p_mentions:patch.guest_mentions};
}

// RM-LIVEFLOOR-UX-FINAL (RM-RELEASE-05B) — Passage embarqué dans Live Floor.
//
// Réutilise l'adaptateur et le moteur ACTUELS (placement-express-adapter.mjs → createLiveAdapter,
// au-dessus de window.RestoPlacement / placement-gateway.js) : walkAvailability, walkOptions,
// previewWalk, walkIn. Aucune bascule vers Coup de feu (l'écran Express n'est jamais ouvert),
// aucun reprovisionnement du moteur, aucune règle de placement dupliquée.
//
// Garanties :
//  - aucune installation sans capacité réelle : l'aperçu moteur est RELU juste avant l'écriture,
//    et la passerelle revérifie révision, périmètre et service (STALE / OUT_OF_SERVICE) ;
//  - salle, zoom, cadrage et plein écran capturés à l'ouverture et restaurés après validation,
//    échec ou annulation, y compris après la resynchronisation du plan ;
//  - resynchronisation via le mécanisme existant fourni par l'hôte (`synchronize`) ;
//  - droits : `rights.canWelcome` (fourni par le serveur) ; en périmètre « Mon rang », seules les
//    tables du rang sont proposées et acceptées ;
//  - changement de poste / d'établissement pendant la saisie (scopeKey) : abandon sans écriture.

import {hasMentions, normalizeMentions} from './lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';
import {mentionsFieldsetHTML} from './lf-guest-mentions-ui.mjs?v=rm05b-lf382';
import {esc, lfxIcon} from './lf-icons.mjs?v=rm05b-lf382';
import {PASSAGE_MAX_GUESTS} from '../../service-v3-express-data.mjs?v=2027.4-ops051-lf3-rm05c1-recux2-lf382-rm384r2-lf405-claim1';

const MESSAGES = Object.freeze({
  STALE: 'Le plan a changé : cette table n’est plus compatible. Choisissez de nouveau.',
  OUT_OF_SERVICE: 'Le service est fermé au Passage.',
  OFFLINE: 'Hors connexion : aucune installation n’a été enregistrée.',
  NOT_SYNCED: 'Synchronisation en cours : réessayez dans un instant.',
  FORBIDDEN: 'Ce poste n’est pas autorisé à installer un client.',
  CAPABILITY_REQUIRED: 'Cette action n’est pas disponible sur ce service.',
  ROOM_CONFLICT: 'Une réservation existe déjà pour cette chambre.',
  SCOPE_CHANGED: 'Le poste ou l’établissement a changé : saisie annulée sans enregistrement.',
  RANK: 'Cette table n’appartient pas à votre rang.',
  RESULT_UNKNOWN: 'Confirmation non reçue. Vérifiez le plan avant toute nouvelle action.',
  UNKNOWN: 'Installation non confirmée. Vérifiez le plan avant de réessayer.'
});
export const passageMessage = code => MESSAGES[code] ?? MESSAGES.UNKNOWN;

const AVAILABILITY = Object.freeze({
  now: 'Table compatible disponible maintenant.',
  later: at => `Pas de table maintenant · première disponibilité à ${at}.`,
  none: 'Aucune table compatible jusqu’à la fin du service.',
  uncertain: 'Disponibilité incertaine : une réservation sans table occupe le créneau.',
  unavailable: 'Données non synchronisées : disponibilité inconnue.',
  closed: 'Le service n’est pas ouvert au Passage.',
  invalid: 'Indiquez un nombre de couverts.'
});
export function availabilityText(a) {
  if (!a) return '';
  if (a.status === 'later') return AVAILABILITY.later(a.time ?? '—');
  return AVAILABILITY[a.status] ?? AVAILABILITY.unavailable;
}

const tableNumbers = table => (table.numbers ?? [table.number]).map(Number);

export function createPassageFlow({adapter, read, synchronize = async () => {}, view, rights = {}, scopeKey = () => 'default', mentionsStore = null, onState = () => {}, canName = () => true} = {}) {
  if (!adapter || typeof adapter.walkIn !== 'function' || typeof adapter.previewWalk !== 'function') throw Error('Passage : adaptateur moteur requis.');
  if (typeof read !== 'function') throw Error('Passage : lecture de l’instantané requise.');
  if (!view || typeof view.get !== 'function' || typeof view.set !== 'function') throw Error('Passage : contexte de vue requis.');

  let st = {step: 'closed'}, saved = null, openedScope = null, busy = false;
  const emit = patch => { st = Object.freeze({...st, ...patch}); onState(st); return st; };
  const sameScope = () => scopeKey() === openedScope;
  const restore = () => { if (saved && sameScope()) view.set(saved); };
  const rankFilter = () => (rights.scope === 'mine' && rights.rankTables instanceof Set ? rights.rankTables : null);
  const allowedTables = numbers => rights.scope !== 'mine' || Boolean(rankFilter()?.size && numbers.every(n => rankFilter().has('T' + n)));
  const room = () => { const v = saved?.room; return v && v !== 'all' ? v : null; };

  function options(snapshot, guests) {
    const {primary = [], entries = []} = adapter.walkOptions(snapshot, guests, room()) ?? {};
    const seen = new Set(), out = [];
    for (const entry of [...primary, ...entries]) {
      if (!entry?.plan?.ok) continue;
      const numbers = tableNumbers(entry.table), key = numbers.join('+');
      if (seen.has(key) || !allowedTables(numbers)) continue;
      seen.add(key);
      out.push(Object.freeze({key, numbers, label: numbers.map(n => 'T' + n).join(' + '), capacity: entry.table.capacity ?? null,
        roomId: entry.table.roomId ?? null, moves: entry.plan.changes?.length ?? 0, recommended: primary.includes(entry)}));
    }
    return out;
  }

  return Object.freeze({
    state: () => st,
    open() {
      if (busy) return st;
      if (rights.canWelcome !== true || rights.scope === 'mine' && !rankFilter()?.size) return emit({step: 'denied', error: 'FORBIDDEN', message: passageMessage('FORBIDDEN')});
      saved = Object.freeze({...view.get()}); openedScope = scopeKey();
      return emit({step: 'guests', guests: null, availability: null, options: [], choice: null, name: '', mentions: normalizeMentions(null), error: null, message: '', maxGuests: PASSAGE_MAX_GUESTS});
    },
    setGuests(n) {
      if (!['guests', 'choose', 'error'].includes(st.step)) return st;
      const guests = Number(n);
      if (!Number.isInteger(guests) || guests < 1 || guests > st.maxGuests) return emit({guests: null, availability: {status: 'invalid'}, options: [], choice: null});
      const snapshot = read();
      const availability = adapter.walkAvailability(snapshot, guests);
      const list = availability.status === 'now' ? options(snapshot, guests) : [];
      return emit({step: 'choose', guests, availability, options: list, choice: list.find(o => o.recommended)?.key ?? list[0]?.key ?? null, error: null, message: availabilityText(availability)});
    },
    choose(key) {
      if (st.step !== 'choose' && st.step !== 'error') return st;
      return st.options.some(o => o.key === key) ? emit({step: 'choose', choice: key, error: null}) : st;
    },
    // Miroirs de champs de saisie : mis à jour sans notification pour ne pas re-rendre la feuille en cours de frappe.
    setName(name) { st = Object.freeze({...st, name: String(name ?? '').slice(0, 80)}); return st; },
    setMentions(m) { st = Object.freeze({...st, mentions: normalizeMentions(m)}); return st; },
    async confirm() {
      if (busy || !['choose', 'error'].includes(st.step)) return st;
      const option = st.options.find(o => o.key === st.choice);
      if (!option) return st;
      if (!sameScope()) return emit({step: 'closed', error: 'SCOPE_CHANGED', message: passageMessage('SCOPE_CHANGED')});
      if (rights.canWelcome !== true) return emit({step: 'error', error: 'FORBIDDEN', message: passageMessage('FORBIDDEN')});
      if (!allowedTables(option.numbers)) return emit({step: 'error', error: 'RANK', message: passageMessage('RANK')});
      busy = true; emit({step: 'saving', error: null});
      try {
        const snapshot = read();
        const availability = snapshot?.fresh ? adapter.walkAvailability(snapshot, st.guests) : null;
        if (availability?.status === 'closed') return emit({step:'error', error:'OUT_OF_SERVICE', message:passageMessage('OUT_OF_SERVICE'), options:[], choice:null});
        const plan = snapshot?.fresh ? adapter.previewWalk(snapshot, st.guests, option.numbers) : null;
        if (!plan?.ok) {
          const fresh = snapshot?.fresh ? options(snapshot, st.guests) : [];
          return emit({step: 'error', error: 'STALE', message: passageMessage('STALE'), options: fresh, choice: fresh[0]?.key ?? null});
        }
        const versioned = adapter.capabilities?.().version === 2;
        const name = canName() ? st.name.trim() : '';
        const result = await adapter.walkIn({plan, guests: st.guests, tables: option.numbers, type: 'external',
          ...(name ? {name} : {}), scope: snapshot.scope, revision: snapshot.revision, ...(versioned ? {contract: 2} : {})});
        if (!sameScope()) return emit({step:'closed'});
        let mentionsSaved = false, mentionsPending = false;
        if (hasMentions(st.mentions)) {
          if (mentionsStore?.available && result?.reservationId) {
            try {
              await synchronize();
              if(!sameScope())return emit({step:'closed'});
              const {revision, reservations, fresh} = read();
              const row = reservations.find(row => row.id === result.reservationId);
              if(!fresh || row?.guestMentionsRevision!==0 || row.guestMentions!==null)throw Error('Mentions à vérifier.');
              await mentionsStore.write({reservationId: result.reservationId, revision, mentionsRevision:row.guestMentionsRevision, before: null, after: st.mentions});
              mentionsSaved = true;
            }
            catch { mentionsPending = true; }
          } else mentionsPending = true;
        }
        try { await synchronize(); } catch { /* la synchronisation existante reprendra seule */ }
        if (!sameScope()) return emit({step:'closed'});
        restore();
        return emit({step: 'done', result: Object.freeze({reservationId: result?.reservationId ?? null, tables: option.numbers, verified: result?.verified !== false}),
          mentionsSaved, mentionsPending, message: `Installé à ${option.label}.`});
      } catch (error) {
        const code = error?.code && MESSAGES[error.code] ? error.code : 'UNKNOWN';
        let fresh = st.options;
        if (code === 'STALE') { try { fresh = options(read(), st.guests); } catch { fresh = []; } }
        if (['UNKNOWN','RESULT_UNKNOWN'].includes(code)) fresh = [];
        return emit({step: 'error', error: code, message: error?.code === 'STALE' && error.message && !/^[A-Z_]+$/.test(error.message) ? error.message : passageMessage(code),
          options: fresh, choice: fresh.some(o => o.key === st.choice) ? st.choice : fresh[0]?.key ?? null});
      } finally { busy = false; }
    },
    cancel() { if (busy) return st; restore(); saved = null; return emit({step: 'closed', error: null, message: ''}); },
    close() { restore(); saved = null; return emit({step: 'closed'}); }
  });
}

/* ——— Rendu de la feuille Passage (dans le cadre Live Floor, jamais dans Coup de feu) ——— */

export function passageSheetHTML(state, {mentionsNote = '', mentionsDisabled = false, nameEnabled = true} = {}) {
  if (!state || state.step === 'closed') return '';
  const guests = [1, 2, 3, 4, 5, 6, 7, 8].map(n => `<button type="button" class="lfx-num" data-lfx-guests="${n}" aria-pressed="${state.guests === n}">${n}</button>`).join('');
  const opts = (state.options ?? []).map(o => `<label class="lfx-opt"><input type="radio" name="lfx-table" value="${esc(o.key)}"${o.key === state.choice ? ' checked' : ''}>
   <span class="lfx-opt-t">${esc(o.label)}</span><span class="lfx-opt-m">${o.capacity ? `${esc(o.capacity)} places` : ''}${o.moves ? ` · ${o.moves} déplacement${o.moves > 1 ? 's' : ''}` : ''}${o.recommended ? ' · conseillée' : ''}</span></label>`).join('');
  const saving = state.step === 'saving';
  const alertTone = state.step === 'error' || state.step === 'denied' ? 'danger' : state.availability?.status === 'now' ? 'ok' : 'info';
  return `<div class="lfx-sheet" role="dialog" aria-modal="true" aria-labelledby="lfx-pass-h" data-step="${esc(state.step)}">
 <div class="lfx-sheet-head"><h2 id="lfx-pass-h">${lfxIcon('user-plus')}<span>Accueillir un client sans réservation</span></h2>
  <button type="button" class="lfx-ibtn" data-lfx-pass-cancel aria-label="Annuler le passage">${lfxIcon('x')}</button></div>
 ${state.step === 'denied' ? '' : `<fieldset class="lfx-guests"><legend>Combien de couverts ?</legend><div class="lfx-nums">${guests}
  <label class="lfx-num-more"><span class="lfx-sr">Autre nombre de couverts</span><input type="number" inputmode="numeric" min="1" max="${state.maxGuests ?? PASSAGE_MAX_GUESTS}" data-lfx-guests-input value="${state.guests > 8 ? esc(state.guests) : ''}" placeholder="9+"></label></div></fieldset>`}
 ${state.message ? `<p class="lfx-status" role="status" data-tone="${alertTone}">${esc(state.message)}</p>` : '<p class="lfx-status" role="status"></p>'}
 ${opts ? `<fieldset class="lfx-opts"><legend>Table compatible</legend>${opts}</fieldset>` : ''}
 ${state.step === 'choose' || state.step === 'error' || saving ? `${nameEnabled ? `<label class="lfx-field"><span>Nom (facultatif)</span><input type="text" data-lfx-pass-name maxlength="80" autocomplete="off" value="${esc(state.name)}"></label>` : ''}
 ${mentionsFieldsetHTML(state.mentions, {idPrefix: 'lfx-pass', note: mentionsNote, disabled:mentionsDisabled || saving})}` : ''}
 <div class="lfx-sheet-acts">
  <button type="button" class="lfx-btn" data-lfx-pass-cancel>Annuler</button>
  <button type="button" class="lfx-btn lfx-btn--primary" data-lfx-pass-confirm${state.choice && !saving && state.step !== 'denied' ? '' : ' disabled'}>${lfxIcon('check')}<span>${saving ? 'Installation…' : 'Installer'}</span></button>
 </div>
</div>`;
}

// RM-LIVEFLOOR-UX-FINAL (RM-RELEASE-05B) — panneau « Réservations attendues ».
//
// Entrée : lignes au format `floorReservations` de rm-livefloor-data.mjs (id, rid, name, guests,
// time et seatedAt en minutes depuis l'origine du service, table ['T5'] | null, status
// 'booked'|'waiting'|'seated', allergy, vip, hotel, walk, present, inService) enrichies, si
// disponibles, de `rank` {id,name,color}, `forecast` (texte déjà calculé) et `mentions`.
// Le panneau ne calcule ni placement ni disponibilité : il trie et présente.
//
// Séparation demandée par #371 :
//  - « Réservations attendues » : réservations non installées (alertes, rangs, prévisions conservés) ;
//  - « Clients sans réservation » : passages du service (en attente ou installés) ;
//  - commande autonome « Accueillir un client sans réservation » (UserPlus), jamais logée sous une fiche.

import {badgesHTML} from './lf-guest-mentions-ui.mjs?v=rm05b-lf382';
import {esc, lfxIcon} from './lf-icons.mjs?v=rm05b-lf382';

export const LATE_AFTER_MINUTES = 15;
const hm = (origin, minutes) => {
  if (!Number.isFinite(minutes)) return '—';
  const d = new Date(origin + minutes * 60000);
  return d.toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris'});
};

/** Alerte d'une réservation attendue (retard / arrivée imminente / arrivée sans table). */
export function arrivalAlert(row, now) {
  if (row.status === 'waiting' || (row.present && !row.table)) return {key: 'waiting', label: 'Arrivé · sans table', tone: 'warn'};
  if (!Number.isFinite(row.time) || !Number.isFinite(now)) return null;
  const delta = Math.round(now - row.time);
  if (delta >= LATE_AFTER_MINUTES) return {key: 'late', label: `En retard · ${delta} min`, tone: 'danger'};
  if (delta >= 0) return {key: 'due', label: 'Attendu maintenant', tone: 'info'};
  if (delta >= -15) return {key: 'soon', label: `Dans ${-delta} min`, tone: 'neutral'};
  return null;
}

/**
 * Sépare et filtre. `scope` 'mine' + `rankTables` (Set de 'T5'…) : n'affiche que le rang, mais
 * conserve les arrivées sans table (elles doivent rester visibles pour être dirigées).
 */
export function splitArrivals(rows, {now = NaN, scope = 'all', rankTables = null} = {}) {
  const inRank = row => scope !== 'mine' || (
    rankTables instanceof Set && rankTables.size > 0 && (!row.table?.length || row.table.every(t => rankTables.has(t)))
  );
  const list = (Array.isArray(rows) ? rows : []).filter(row => row && row.inService !== false && inRank(row));
  const expected = list.filter(r => !r.walk && r.status !== 'seated')
    .map(r => ({...r, alert: arrivalAlert(r, now)}))
    .sort((a, b) => Number(b.alert?.key === 'waiting') - Number(a.alert?.key === 'waiting') ||
      Number(b.alert?.key === 'late') - Number(a.alert?.key === 'late') || (a.time - b.time) || String(a.name).localeCompare(String(b.name), 'fr'));
  const walkIns = list.filter(r => r.walk)
    .sort((a, b) => Number(a.status === 'seated') - Number(b.status === 'seated') || (b.seatedAt - a.seatedAt));
  return {expected, walkIns, counts: {expected: expected.length, guests: expected.reduce((s, r) => s + (Number(r.guests) || 0), 0), walkIns: walkIns.length}};
}

const tableLabel = row => row.table?.length ? row.table.join(' + ') : 'Sans table';

function rowHTML(row, origin, kind, floorHost, canEdit) {
  const alert = kind === 'expected' && row.alert
    ? `<span class="lfx-chip" data-tone="${esc(row.alert.tone)}" data-alert="${esc(row.alert.key)}">${esc(row.alert.label)}</span>` : '';
  const rank = row.rank ? `<span class="lfx-rank" style="--rank:${/^#[0-9a-f]{6}$/i.test(row.rank.color) ? row.rank.color : '#6b8a7c'}">${esc(row.rank.name)}</span>` : '';
  const state = kind === 'walk' ? `<span class="lfx-chip" data-tone="${row.status === 'seated' ? 'ok' : 'warn'}">${row.status === 'seated' ? 'Installé' : 'En attente'}</span>` : '';
  const forecast = row.forecast ? `<p class="lfx-forecast">${lfxIcon('clock')}<span>${esc(row.forecast)}</span></p>` : '';
  const time = kind === 'walk' ? hm(origin, row.seatedAt) : hm(origin, row.time);
  return `<li class="lfx-arr" data-row="${esc(row.id)}" data-kind="${kind}">
  <button type="button" class="lfx-arr-main" data-open-row="${esc(row.id)}"${floorHost && kind === 'expected' ? ` data-g="${esc(row.id)}"` : ''} aria-label="${esc(`${floorHost ? 'Consulter ' : ''}${row.name}, ${row.guests} couverts, ${time}, ${tableLabel(row)}`)}">
   <span class="lfx-arr-time">${esc(time)}</span>
   <span class="lfx-arr-name">${esc(row.name)}</span>
   <span class="lfx-arr-meta">${lfxIcon('users')}<span>${esc(row.guests)}</span><span class="lfx-arr-table">${esc(tableLabel(row))}</span></span>
  </button>
  <div class="lfx-arr-tags">${alert}${state}${rank}${badgesHTML(row.mentions, {allergy: row.allergy, compact: true})}</div>${forecast}
  ${canEdit?.(row) ? `<button type="button" class="lfx-btn" data-lfx-edit="${esc(row.id)}">Informations client</button>` : ''}
 </li>`;
}

/**
 * HTML du panneau. `canWelcome` vient des droits serveur (Passage autorisé pour ce poste) ;
 * sans droit, la commande reste visible mais désactivée avec sa raison, sans masquer les listes.
 */
export function expectedPanelHTML(model, {origin = 0, canWelcome = false, welcomeReason = '', scope = 'all', floorHost = false, canEdit, welcomeAction} = {}) {
  const {expected, walkIns, counts} = model;
  const welcome = welcomeAction ?? `<div class="lfx-welcome">
  <button type="button" class="lfx-btn lfx-btn--primary" data-lfx-welcome${canWelcome ? '' : ' disabled aria-describedby="lfx-welcome-why"'}>${lfxIcon('user-plus')}<span>Accueillir un client sans réservation</span></button>${
    canWelcome ? '' : `<p class="lfx-hint" id="lfx-welcome-why">${esc(welcomeReason || 'Passage réservé aux postes autorisés.')}</p>`}
 </div>`;
  const empty = text => `<li class="lfx-empty">${esc(text)}</li>`;
  return `<section class="lfx-panel" aria-labelledby="lfx-exp-h" data-scope="${esc(scope)}">
 ${welcome}
 <h2 id="lfx-exp-h" class="lfx-h">${lfxIcon('calendar-clock')}<span>Réservations attendues</span><span class="lfx-count" aria-label="${counts.expected} réservations, ${counts.guests} couverts">${counts.expected} · ${counts.guests} couv.</span></h2>
 <ul class="lfx-list" data-list="expected">${expected.length ? expected.map(r => rowHTML(r, origin, 'expected', floorHost, canEdit)).join('') : empty('Aucune réservation attendue sur ce créneau.')}</ul>
 <h2 id="lfx-walk-h" class="lfx-h lfx-h--sub">${lfxIcon('users')}<span>Clients sans réservation</span><span class="lfx-count">${counts.walkIns}</span></h2>
 <ul class="lfx-list" data-list="walk" aria-labelledby="lfx-walk-h">${walkIns.length ? walkIns.map(r => rowHTML(r, origin, 'walk', floorHost, canEdit)).join('') : empty('Aucun client sans réservation pour ce service.')}</ul>
</section>`;
}

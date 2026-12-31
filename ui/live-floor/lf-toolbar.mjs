// RM-LIVEFLOOR-UX-FINAL (RM-RELEASE-05B) — barre plein écran de Live Floor.
//
// Plein écran : [Quitter, modes du service] · recherche CENTRÉE · [Salle, Plan/Planning, menu].
// Une fonction = une commande : zoom, Arrivées et Accueillir flottent sur le plan (hôte), pas ici.
// Une seule ligne sur PC, tablette paysage et téléphone paysage ; deux lignes en portrait ;
// recherche repliable sur téléphone.
// Aucune logique de service ici : la barre émet des intentions (data-lfx-*), l'hôte décide.

import {esc, lfxIcon} from './lf-icons.mjs?v=rm05b-lf382';

export const ZOOM = Object.freeze({min: 0.5, max: 3, step: 0.25});
export const clampZoom = z => Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round((Number(z) || 1) / ZOOM.step) * ZOOM.step));

/** Disposition selon le support (mêmes seuils que les recettes LF13–LF19). */
export function toolbarLayout(width, height) {
  const w = Number(width) || 0, h = Number(height) || 0;
  const short = Math.min(w, h);
  if (short < 600) return w > h ? 'phone-landscape' : 'phone-portrait';
  if (w < 1024 && h > w) return 'tablet-portrait';
  if (w < 1280) return 'tablet-landscape';
  return 'desktop';
}

const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').trim();

/**
 * Recherche plan : numéro de table (« 12 », « T12 », « t 12 »), nom de client (sans accents),
 * chambre d'hôtel (« Ch. 215 »). Renvoie les tables à mettre en évidence et les lignes trouvées.
 */
export function searchFloor(query, {tables = [], rows = []} = {}) {
  const q = fold(query);
  if (!q) return {query: '', tables: [], rows: []};
  const num = q.match(/^t?\s*(\d{1,4})$/);
  const hitTables = new Set();
  if (num) for (const t of tables) if (String(t.num ?? t.number) === String(Number(num[1]))) hitTables.add(t.id ?? 'T' + num[1]);
  const hitRows = rows.filter(r => fold(r.name).includes(q) || (num && (r.table ?? []).includes('T' + Number(num[1]))));
  for (const r of hitRows) for (const t of r.table ?? []) {
    const found = tables.find(x => 'T' + (x.num ?? x.number) === t);
    if (found) hitTables.add(found.id ?? t);
  }
  return {query: q, tables: [...hitTables], rows: hitRows.map(r => r.id)};
}

/**
 * HTML de la barre. `state` : {layout, query, rooms:[{id,name}], room, view:'plan'|'planning',
 * zoom, fullscreen, canWelcome, searchOpen}.
 */
export function toolbarHTML(state) {
  const s = {rooms: [], room: 'all', view: 'plan', zoom: 1, fullscreen: true, canWelcome: false, query: '', searchOpen: false, ...state};
  const compactSearch = s.layout === 'phone-landscape' && !s.searchOpen && !s.query;
  const rooms = [{id: 'all', name: 'Toutes les salles'}, ...s.rooms]
    .map(r => `<option value="${esc(r.id)}"${String(r.id) === String(s.room) ? ' selected' : ''}>${esc(r.name)}</option>`).join('');
  const seg = (v, label, icon) => `<button type="button" class="lfx-seg-b" data-lfx-view="${v}" aria-pressed="${s.view === v}">${lfxIcon(icon)}<span>${label}</span></button>`;
  const pct = Math.round(clampZoom(s.zoom) * 100);
  // `embedded` : l'hôte Live Floor place ses propres commandes dans les emplacements nommés.
  if (s.embedded) return `<header class="lfx-bar lfx-bar--host" data-layout="${esc(s.layout)}" data-fullscreen="true">
 <div class="lfx-bar-start"><button type="button" data-lfx-fullscreen></button><span data-lfx-slot="modes"></span></div>
 <div class="lfx-bar-center" role="search"></div>
 <div class="lfx-bar-end">
  <label class="lfx-room"><span class="lfx-sr">Salle affichée</span></label>
  <div class="lfx-seg" role="group" aria-label="Affichage">${seg('plan', 'Plan', 'map')}${seg('planning', 'Planning', 'calendar-clock')}</div>
  <button type="button" class="lfx-ibtn" data-lfx-search-open aria-label="Ouvrir la recherche" hidden>${lfxIcon('search')}</button>
  <span data-lfx-slot="menu"></span>
 </div>
</header>`;
  return `<header class="lfx-bar" data-layout="${esc(s.layout)}" data-fullscreen="${s.fullscreen}">
 <div class="lfx-bar-start">
  <button type="button" class="lfx-ibtn" data-lfx-fullscreen aria-pressed="${s.fullscreen}" aria-label="${s.fullscreen ? 'Quitter le plein écran' : 'Plein écran'}">${lfxIcon(s.fullscreen ? 'minimize' : 'maximize')}</button>
  <div class="lfx-seg" role="group" aria-label="Affichage">${seg('plan', 'Plan', 'map')}${seg('planning', 'Planning', 'calendar-clock')}</div>
 </div>
 <div class="lfx-bar-center" role="search">${s.externalSearch ? '' : compactSearch
    ? `<button type="button" class="lfx-ibtn" data-lfx-search-open aria-label="Rechercher une table ou un client">${lfxIcon('search')}</button>`
    : `<label class="lfx-search"><span class="lfx-sr">Rechercher une table ou un client</span>${lfxIcon('search')}
   <input type="search" data-lfx-search placeholder="Table, client, chambre…" value="${esc(s.query)}" autocomplete="off" enterkeyhint="search">
   ${s.query ? `<button type="button" class="lfx-ibtn lfx-ibtn--sm" data-lfx-search-clear aria-label="Effacer la recherche">${lfxIcon('x')}</button>` : ''}</label>`}
 </div>
 <div class="lfx-bar-end">
  <label class="lfx-room"><span class="lfx-sr">Salle affichée</span>${lfxIcon('map')}<select data-lfx-room>${rooms}</select></label>
  <div class="lfx-zoom" role="group" aria-label="Zoom du plan">
   <button type="button" class="lfx-ibtn" data-lfx-zoom="-1" aria-label="Zoom arrière"${pct <= ZOOM.min * 100 ? ' disabled' : ''}>${lfxIcon('zoom-out')}</button>
   <output class="lfx-zoom-v" aria-live="polite" data-lfx-zoom-value>${pct} %</output>
   <button type="button" class="lfx-ibtn" data-lfx-zoom="1" aria-label="Zoom avant"${pct >= ZOOM.max * 100 ? ' disabled' : ''}>${lfxIcon('zoom-in')}</button>
  </div>
  <button type="button" class="lfx-ibtn lfx-ibtn--accent" data-lfx-welcome aria-label="Accueillir un client sans réservation"${s.canWelcome ? '' : ' disabled'}>${lfxIcon('user-plus')}</button>
 </div>
</header>`;
}

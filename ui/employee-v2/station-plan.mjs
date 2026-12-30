// LF366 — plan de salle intégré au poste V2. Rendu pur : positions publiées (`snapshot.plan`), états des cartes Tables V2.
// Lecture stricte : une salle ou une table sans position valable n'est jamais devinée, elle reste dans la liste.
import { esc } from '../live-floor/lf-icons.mjs?v=rm05b-lf382';

/** Tailles des formes du plan Live Floor (`SH`, rm-livefloor.js). */
const SHAPES = Object.freeze({ round2: [62, 62, 'round'], round4: [86, 86, 'round'], round8: [132, 132, 'round'], square2: [62, 62], square4: [84, 84], rect6: [140, 80], rect8: [186, 84], rect10: [236, 92], bench: [190, 60], high: [54, 54, 'round'] });
const TAP = 48; // px : aucune table ne descend sous cette taille ; au besoin le plan défile
const finite = (...v) => v.every(Number.isFinite);

export function planRooms(plan, tables) {
  if (plan?.version !== 1 || !Array.isArray(plan.rooms) || !plan.pos || typeof plan.pos !== 'object') return [];
  return plan.rooms.filter(r => r && typeof r.id === 'string' && finite(r.x, r.y, r.w, r.h) && r.w > 0 && r.h > 0).map(room => ({
    id: room.id, w: room.w, h: room.h,
    items: tables.filter(t => t.roomId === room.id).flatMap(t => {
      const p = Object.hasOwn(plan.pos, 't-' + t.id) ? plan.pos['t-' + t.id] : null, shape = SHAPES[p?.type];
      if (!shape || p.room !== room.id || !finite(p.x, p.y)) return [];
      const [w, h] = finite(p.w, p.h) ? [p.w, p.h] : shape, turned = Math.round((Number(p.r) || 0) / 90) % 2 === 1;
      return [{ id: t.id, number: t.number, x: p.x - room.x, y: p.y - room.y, w: turned ? h : w, h: turned ? w : h, round: shape[2] === 'round' }];
    }),
  })).filter(r => r.items.length);
}

/** Échelle minimale (px par unité) pour que deux tables voisines restent touchables séparément. */
export function minimumScale(items) {
  let gap = Infinity;
  items.forEach((a, i) => items.slice(i + 1).forEach(b => { gap = Math.min(gap, Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))); }));
  return Math.min(1.2, Math.max(TAP / Math.min(...items.map(t => Math.min(t.w, t.h))) * .75, Number.isFinite(gap) && gap > 0 ? (TAP + 4) / gap : 0));
}

/** Cadre utile : les tables du périmètre et leur marge, dans la salle. Un rang de cinq tables occupe ainsi tout l'écran. */
export function frame(items, room, margin = 34) {
  const x = Math.max(0, Math.min(...items.map(t => t.x - t.w / 2)) - margin), y = Math.max(0, Math.min(...items.map(t => t.y - t.h / 2)) - margin);
  return { x, y, w: Math.min(room.w, Math.max(...items.map(t => t.x + t.w / 2)) + margin) - x, h: Math.min(room.h, Math.max(...items.map(t => t.y + t.h / 2)) + margin) - y };
}

const SHORT = { soon: c => c.guest?.time ?? '', later: c => c.guest?.time ?? '', late: () => 'Retard', seated: c => c.detail.replace(/^Reste /, ''), over: () => 'Départ ?', reserve: () => 'Réserve', closed: () => 'Fermée', unknown: () => 'À vérifier' };

/** @returns {{html:string, missing:object[]}} `missing` : cartes sans position publiée, à montrer en liste. */
export function renderPlan({ plan, tables, cards, rooms, roomId }) {
  const byNumber = new Map(cards.flatMap(c => c.numbers.map(n => [n, c]))), drawn = new Set();
  const visible = planRooms(plan, tables).filter(r => roomId === 'all' || r.id === roomId);
  const html = visible.map(room => {
    const name = rooms.find(r => r.id === room.id)?.name ?? 'Salle', pct = (v, total) => (v / total * 100).toFixed(3) + '%';
    const items = room.items.filter(t => byNumber.has(t.number)).sort((a, b) => a.y - b.y || a.x - b.x);
    if (!items.length) return '';
    const box = frame(items, room);
    return `<figure class="stn2-room" style="--rw:${box.w};--rh:${box.h};--min:${(box.w * minimumScale(items)).toFixed(0)}px"><figcaption>${esc(name)}</figcaption><div class="stn2-scroll" tabindex="-1"><div class="stn2-floor">${items.map(t => {
      const c = byNumber.get(t.number); drawn.add(c.key);
      return `<button type="button" class="stn2-t" data-stn="card" data-card="${esc(c.key)}" data-key="plan-${t.number}" data-state="${c.state}"${t.round ? ' data-round' : ''}${c.guest?.claim.state === 'mine' ? ' data-mine' : ''} style="left:${pct(t.x - box.x, box.w)};top:${pct(t.y - box.y, box.h)};width:${pct(t.w, box.w)};aspect-ratio:${t.w}/${t.h}" aria-label="Table ${t.number}, ${esc(c.status)}, ${esc(c.title)}"><b>${t.number}</b><small>${esc(SHORT[c.state]?.(c) ?? '')}</small></button>`;
    }).join('')}</div></div></figure>`;
  }).join('');
  return { html, missing: cards.filter(c => !drawn.has(c.key) && (roomId === 'all' || c.roomId === roomId)) };
}

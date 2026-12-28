/* LF-ONBOARDING-01 — progression, astuces et célébrations. Aucun nom, aucun code, aucune donnée client. */
import {LESSONS, TIPS, lessonsFor} from './lf-learning-content.mjs';

const KEY = 'livefloor:learning:v1:';
const empty = () => ({done: {}, tipsSeen: {}, tipsOff: false, partyOff: false, parties: {}, ready: {}});
const flags = value => Object.fromEntries(Object.entries(value && typeof value === 'object' && !Array.isArray(value) ? value : {}).filter(([k, v]) => /^[a-z0-9:-]{1,40}$/.test(k) && Number.isInteger(v)));

/** scope : identifiant opaque fourni par l'hôte (jamais un nom). Sans scope, rien n'est conservé. */
export function createProgress({scope = null, storage = null} = {}) {
  const key = scope ? KEY + encodeURIComponent(scope) : null; let data = empty(), kept = Boolean(key && storage);
  if (kept) try { const v = JSON.parse(storage.getItem(key) || 'null'); if (v && typeof v === 'object') data = {done: flags(v.done), tipsSeen: flags(v.tipsSeen), tipsOff: v.tipsOff === true, partyOff: v.partyOff === true, parties: flags(v.parties), ready: flags(v.ready)}; } catch { kept = false; }
  const save = () => { if (key && storage) try { storage.setItem(key, JSON.stringify(data)); kept = true; } catch { kept = false; } };
  return {
    get data() { return data; }, get kept() { return kept; },
    done: lesson => data.done[lesson.id] === lesson.version,
    complete(lesson) { data.done[lesson.id] = lesson.version; save(); },
    set(name, value) { if (['tipsOff', 'partyOff'].includes(name)) { data[name] = value === true; save(); } },
    tick(id) { if (data.ready[id]) delete data.ready[id]; else data.ready[id] = 1; save(); },
    seen(tip) { data.tipsSeen[tip.id] = 1; save(); },
    party(id) { data.parties[id] = 1; save(); },
    reset() { data = {...empty(), partyOff: data.partyOff, tipsOff: false}; save(); }
  };
}
export const share = (progress, role, mode) => { const l = lessonsFor(role, mode), n = l.filter(progress.done).length; return {n, total: l.length, all: l.length > 0 && n === l.length}; };

const TIP_PAUSE = 10 * 60 * 1000;
/** Une astuce au bon moment : jamais pendant une action, jamais deux fois, pas plus d'une par dix minutes. */
export function pickTip({role, when, progress, busy = false, now = 0, last = null, pointer = 'coarse'}) {
  if (busy || progress.data.tipsOff || (last !== null && now - last < TIP_PAUSE)) return null;
  return TIPS.find(t => t.roles.includes(role) && t.when === when && !progress.data.tipsSeen[t.id] && (!t.pointer || t.pointer === pointer)) || null;
}

/** Jalons seulement : premier exercice, prise en main, configuration fictive, parcours complet. */
export function milestone({role, lesson, progress}) {
  if (progress.data.partyOff || lesson.calm) return null;
  const setup = LESSONS.filter(l => l.roles.includes(role) && l.setup);
  const list = [
    ['full:' + role, share(progress, role, 'full').all, 'Parcours complet terminé'],
    ['quick:' + role, share(progress, role, 'quick').all, 'Prise en main terminée'],
    ['setup:' + role, setup.length > 0 && setup.every(progress.done), 'Configuration fictive terminée'],
    ['first', Object.keys(progress.data.done).length === 1, 'Premier exercice réussi']
  ];
  const hit = list.find(([id, ok]) => ok && !progress.data.parties[id]);
  return hit ? {id: hit[0], label: hit[2]} : null;
}

/** Confettis de `rm-ux-pack.js` (RM-UX), même tracé et même classe : la fonction d'origine n'est pas exportée seule. */
export function confetti(doc = document, {reduce = matchMedia('(prefers-reduced-motion: reduce)').matches} = {}) {
  if (reduce || doc.querySelector('.rm-confetti')) return false;
  const win = doc.defaultView, c = doc.createElement('canvas'); c.className = 'rm-confetti'; c.setAttribute('aria-hidden', 'true'); doc.body.append(c);
  const ctx = c.getContext('2d'), dpr = win.devicePixelRatio || 1, w = win.innerWidth, h = win.innerHeight, colors = ['#6fd3a4', '#146c55', '#b8f0d2', '#ffd166', '#ffffff'];
  c.width = w * dpr; c.height = h * dpr; ctx.scale(dpr, dpr);
  const parts = Array.from({length: 90}, () => ({x: w / 2 + (Math.random() - .5) * 120, y: h * .35, vx: (Math.random() - .5) * 14, vy: -Math.random() * 13 - 4, w: 6 + Math.random() * 6, h: 3 + Math.random() * 4, a: Math.random() * Math.PI, va: (Math.random() - .5) * .4, c: colors[(Math.random() * colors.length) | 0]}));
  const t0 = win.performance.now();
  (function frame(now) {
    const k = (now - t0) / 1800; ctx.clearRect(0, 0, w, h);
    for (const p of parts) { p.vy += .38; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.a += p.va; ctx.save(); ctx.globalAlpha = Math.max(0, 1 - k); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore(); }
    if (k < 1) win.requestAnimationFrame(frame); else c.remove();
  })(t0);
  return true;
}

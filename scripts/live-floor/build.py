import re, os
from pathlib import Path
BASE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(BASE, 'prototype', 'live-floor-prototype-v3.html')).read()
css = src[src.index('<style>')+7:src.index('</style>')]
html = src[src.index('<body>')+6:src.index('<script>')]
js = src[src.index('<script>')+8:src.rindex('</script>')]
lines = js.split('\n')

def R(s, a, b, n=1):
    c = s.count(a)
    assert c == n, (c, a[:100])
    return s.replace(a, b)

# Occupation sur le plan : NOW est une minute entière, seatedAt garde les secondes du serveur.
# Un dossier déjà installé dans la minute affichée est occupé dès l'instantané, sans modifier la projection.
js = R(js, "      if (t >= s && t < e) return {k:'seated', r, s, e, p:(t - s) / r.dur};",
       "      const installedInLiveMinute = REAL && t === NOW && Math.floor(s) === t;\n"
       "      if ((t >= s || installedInLiveMinute) && t < e) return {k:'seated', r, s, e, p:Math.max(0, t - s) / r.dur};")

# ---------------- CSS ----------------
css = R(css, ':root{color-scheme:light dark;', '.lf{color-scheme:light dark;')
css = R(css, ':root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}', '.lf[data-theme=light]{color-scheme:light}.lf[data-theme=dark]{color-scheme:dark}')
css = R(css, 'html,body{height:100%}', ':host{all:initial;position:fixed;inset:0;z-index:2147482000;display:block}:host([hidden]){display:none}')
css = R(css, 'body{margin:0;background:var(--ground);color:var(--ink);font:14.5px/1.45 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;overflow:hidden;-webkit-font-smoothing:antialiased}',
             '.lf{height:100%;margin:0;background:var(--ground);color:var(--ink);font:14.5px/1.45 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;overflow:hidden;-webkit-font-smoothing:antialiased;text-align:left}')
css = R(css, 'body{overflow:auto}', '.lf{overflow:auto}')
css += '''
.rsz{fill:var(--panel);stroke:var(--ink);stroke-width:2}.rsz[data-rsz$="|w"]{cursor:ew-resize}.rsz[data-rsz$="|h"]{cursor:ns-resize}.rsz[data-rsz$="|wh"]{cursor:nwse-resize}
.dimlab{fill:var(--ink-2);font-weight:650}
.wacts{display:flex;gap:6px}.wacts .btn{min-height:36px;padding:0 10px}.wacts .btn.main{grid-column:auto}
.paint{margin:8px 2px 0;padding:8px 10px;border-radius:10px;border:1.5px dashed var(--c);background:color-mix(in srgb,var(--c) 12%,transparent);font-size:13px}
.roomdim{padding:6px 2px 10px;border-bottom:1px solid var(--line);margin-bottom:8px}.roomdim>span{display:block;font-size:12px;color:var(--ink-2)}
.dims{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px}.props .dims label{display:flex;flex-direction:column;align-items:stretch;gap:3px;margin:0;position:relative}
.props input[type=number]{font-size:16px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:7px 30px 7px 10px;min-height:42px;width:100%;color:var(--ink)}
.dims em{position:absolute;right:10px;bottom:11px;font-style:normal;color:var(--ink-2)}
.marks span{display:inline-grid;place-items:center;width:18px;height:18px;border-radius:50%;color:#fff;font-weight:800;font-size:11px;vertical-align:-4px}
.legend kbd{font:600 11px Inter,sans-serif;border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;padding:0 5px}
.lf [hidden]{display:none!important}
.srcchip{display:flex;align-items:center;gap:6px;border:1px dashed var(--brass);color:light-dark(#7a4f0a,#f3cf94);background:color-mix(in srgb,var(--brass) 12%,transparent);border-radius:12px;padding:0 12px;min-height:42px;font-weight:700;white-space:nowrap}
.srcchip[data-real=true]{border-style:solid;border-color:var(--free);color:var(--free);background:color-mix(in srgb,var(--free) 10%,transparent)}
.unplaced{display:flex;flex-wrap:wrap;gap:6px}
.unplaced button{border:1px dashed var(--ink-2);background:var(--panel-2);border-radius:10px;min-height:40px;padding:0 12px;font-weight:750;font-family:"Inter Tight",Inter,sans-serif;touch-action:none}
.ro{font-size:13px;color:var(--ink);font-weight:650}
.emptyroom{font:600 15px Inter,sans-serif;fill:var(--ink-2)}

.acts .floor-actions{grid-column:1/-1;display:flex;flex-direction:column;gap:10px;min-width:0}
.fa-status{margin:0;font-size:12.5px;line-height:1.4;color:var(--ink-2);overflow-wrap:anywhere}
.fa-primary{display:grid;gap:8px}
.floor-actions .btn{white-space:nowrap;min-width:0;transition:background-color .16s ease,border-color .16s ease,box-shadow .16s ease,transform .16s ease}
.floor-actions .btn span{overflow:hidden;text-overflow:ellipsis}
.fa-publish{grid-column:auto;min-height:46px;font-size:15px;font-weight:750;letter-spacing:.01em;background:linear-gradient(135deg,var(--act),color-mix(in srgb,var(--act) 82%,var(--free)));box-shadow:0 6px 18px -8px color-mix(in srgb,var(--free) 70%,transparent)}
.fa-save{border-color:color-mix(in srgb,var(--free) 45%,var(--line));background:color-mix(in srgb,var(--free) 8%,var(--panel));font-weight:700}
.fa-group{display:flex;flex-direction:column;gap:2px;padding:4px;border:1px solid var(--line);border-radius:14px;background:var(--panel-2)}
.fa-row{justify-content:flex-start;min-height:42px;border-color:transparent;background:transparent;font-weight:600;font-size:13.5px;border-radius:10px;cursor:pointer;position:relative}
.fa-row .i{stroke:var(--ink-2)}
.fa-history{margin:0;font-size:12.5px;color:var(--ink-2);overflow-wrap:anywhere}.fa-history:empty{display:none}
.fa-file{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:0}
.fa-row:focus-within{outline:3px solid var(--rec);outline-offset:1px}
.edhist{display:flex;gap:4px;margin-inline-start:auto}
.fa-icon{width:40px;min-height:36px;padding:0}
.fa-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (hover:hover){.fa-publish:not(:disabled):hover{transform:translateY(-1px);box-shadow:0 10px 22px -8px color-mix(in srgb,var(--free) 80%,transparent)}.fa-save:not(:disabled):hover{border-color:var(--free)}.fa-row:not(:disabled):hover,label.fa-row:hover{background:color-mix(in srgb,var(--ink) 7%,transparent)}.fa-icon:not(:disabled):hover{border-color:var(--ink-2)}}
.floor-actions .btn:focus-visible{outline:3px solid var(--rec);outline-offset:2px}
.floor-actions .btn:active:not(:disabled){transform:scale(.985)}
.floor-actions .btn:disabled{opacity:.42;cursor:not-allowed;box-shadow:none}
.fa-publish:disabled{background:var(--panel-2);color:var(--ink-2);border-color:var(--line)}
@media (prefers-reduced-motion:reduce){.floor-actions .btn{transition:none}.floor-actions .btn:hover,.floor-actions .btn:active{transform:none!important}}
@media (min-width:1100px){.fa-primary{grid-template-columns:1fr}}
'''

# ---------------- HTML ----------------
# En-tête, modes et navigation : même identité que l'écran Tables (scripts/live-floor/shell.html).
ROOT = Path(BASE).parent.parent
MARK = re.sub(r' width="256" height="256"><title>LiveFloor</title>', ' aria-hidden="true">', (ROOT / 'asset/brand/favicon.svg').read_text(encoding='utf-8').strip(), count=1)
LOGO = re.sub(r' width="1141" height="256"><title>LiveFloor</title>', ' aria-hidden="true">', (ROOT / 'asset/brand/livefloor-horizontal-couleur-fond-sombre.svg').read_text(encoding='utf-8').strip(), count=1)
assert 'aria-hidden' in MARK and 'aria-hidden' in LOGO
ICONS = {
    # Tracés Lucide (ISC) déjà utilisés par ui/tables-v2 et ui/live-floor.
    'layout-grid': '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    'map': '<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15"/><path d="M9 3.236v15"/>',
    'zap': '<path d="M15.914 4a1.5 1.5 0 00-2.474-1.561l-9 9A1.5 1.5 0 005.5 14h4.002a.5.5 0 01.471.666L8.086 20a1.5 1.5 0 002.475 1.56l9-9A1.5 1.5 0 0018.5 10h-3.997a.5.5 0 01-.472-.667z"/>',
    'bell': '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
    'calendar-days': '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M8 13h.01"/><path d="M12 13h.01"/><path d="M16 13h.01"/><path d="M8 17h.01"/><path d="M12 17h.01"/><path d="M16 17h.01"/>',
    'user-plus': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
    'utensils-crossed': '<path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/><path d="m19 5-7 7"/>',
    'settings': '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
    'ruler': '<path d="M3 21h6"/><path d="M14.5 4.5l5 5L9 20H4v-5z"/>',
    'search': '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
    'trend': '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    'devices': '<rect x="3" y="4" width="12" height="16" rx="2"/><rect x="15" y="8" width="6" height="12" rx="1.5"/>',
}
shell = (Path(BASE) / 'shell.html').read_text(encoding='utf-8').replace('@@LOGO@@', LOGO)
for name, path in ICONS.items():
    shell = shell.replace('@@' + name + '@@', '<svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + path + '</svg>')
assert '@@' not in shell
a = html.index('<div class="app">'); z = html.index('    </header>\n') + len('    </header>\n')
html = '<div class="lf lfx-root" id="lf">' + shell + html[z:].rstrip()
i = html.rindex('<div class="toast" id="toast"')
html += '</div>'

# ---------------- JS ----------------
# section B: data + state init
s = js
a = s.index("/* ================= Données d'exemple (fictives) ================= */")
b = s.index("let E = null;")
s = s[:a] + "/*@@DATA@@*/\n" + s[b:]
# editor + publish
a = s.index("const DECO = {"); b = s.index("/* ================= Recherche ================= */")
s = s[:a] + "/*@@EDITOR@@*/\n" + s[b:]
# setMode .. demo synchro
a = s.index("function setMode(m) {"); b = s.index("/* ================= Démo synchro (simulation) ================= */")
s = s[:a] + "/*@@MODES@@*/\n" + s[b:]
# init tail
a = s.index("function after() { roomsRender(); kpis(); render(); sideRender(); banner(); }")
s = s[:a] + "/*@@INIT@@*/\n"
# header consts
s = R(s, "const NOW = 20 * 60 + 4, T_MIN = 1110, T_MAX = 1470; const ACT = [];", "let NOW = 20 * 60 + 4, T_MIN = 1110, T_MAX = 1470; const ACT = [];")
s = R(s, "const $ = s => document.querySelector(s);", "const host = document.createElement('div'); host.id = 'rmLiveFloor'; host.hidden = true; document.body.append(host);\nconst root = host.attachShadow({mode:'open'});\nroot.innerHTML = '<style>' + LF_CSS + '</style>' + LF_HTML;\nconst $ = s => root.querySelector(s);")
s = R(s, "const tm = s => { const [h, m] = s.split(':').map(Number); const v = h * 60 + m; return v < 12 * 60 ? v + 1440 : v; };", "const tm = s => { const [h, m] = String(s).split(':').map(Number); const v = h * 60 + m; return v < 5 * 60 ? v + 1440 : v; };")
s = R(s, "document.querySelector('.stage')", "$('.stage')")
s = R(s, "document.body.append(gh);", "$('#lf').append(gh);")
s = R(s, "document.elementFromPoint", "root.elementFromPoint", 2)
# time windows
s = R(s, "const steps = []; for (let t = 1140; t <= 1440; t += 30) steps.push([t, covers(t)]);", "const steps = []; for (let t = Math.ceil(T_MIN / 30) * 30; t <= T_MAX - 30; t += 30) steps.push([t, covers(t)]);")
s = R(s, "${[19, 20, 21, 22, 23, 24].map(x => `<span style=\"left:${X(x * 60)}px\">${hm(x * 60)}</span>`).join('')}", "${hours().map(x => `<span style=\"left:${X(x)}px\">${hm(x)}</span>`).join('')}")
s = R(s, "for (let t = 1140; t <= 1440; t += 30) h += `<div class=\"tlv\"", "for (let t = Math.ceil(T_MIN / 30) * 30; t <= T_MAX; t += 30) h += `<div class=\"tlv\"")
s = R(s, "$('#ticks').innerHTML = ['18:30', '20:00', '21:30', '23:00', '00:30'].map(t => `<span>${t}</span>`).join('');", "$('#ticks').innerHTML = [0, .25, .5, .75, 1].map(f => `<span>${hm(Math.round((T_MIN + (T_MAX - T_MIN) * f) / 5) * 5)}</span>`).join('');")
# kpis for empty
s = R(s, "[IC.chart, `${Math.round(c / cap * 100)} %`", "[IC.chart, `${cap ? Math.round(c / cap * 100) : 0} %`")
# Fictional mutations stay local. Connected commands use the existing service workflow.
s = R(s, "function seat(g, tables, how) {\n", "function seat(g, tables, how, changes = []) {\n  if (REAL || !bridge.scope() || !live() || !tables.length) return;\n")
s = R(s, "  snap(); g.table", "  snap(); for (const move of changes) if (move.row) move.row.table = move.to; g.table")
s = R(s, "function doMove(tb) {", "function doMove(tb) {\n  if (REAL || !bridge.scope() || !live()) return;")
s = R(s, "function walkIn(tb, n) { snap();", "function walkIn(tb, n) { const option = !REAL && bridge.scope() && live() ? waitFor(n, tb) : null; if (!option?.tables.includes(tb)) return; snap();")
s = R(s, "  act2[a.dataset.a] && act2[a.dataset.a](st.r);", "  if (!REAL && bridge.scope() && live() && st.r) act2[a.dataset.a]?.(st.r);")
s = R(s, "  if (e.type === 'pointercancel') return renderTL();", "  if (REAL || !bridge.scope() || !live() || e.type === 'pointercancel') return renderTL();")
s = R(s, "const ok = live(); tld.dx", "const ok = !REAL && live(); tld.dx")
s = R(s, "ro = !live()", "ro = REAL || !live()")
a = s.index("function combos() {"); b = s.index("/* ================= Plan SVG", a)
s = s[:a] + s[b:]
a = s.index("function tryPlace(g, tb)"); b = s.index("function doMove(tb)", a)
s = s[:a] + """function choose(g, option) {
  if (!option || !bridge.scope()) return;
  if (REAL) {
    return openService(g, option.tables);
  }
  seat(g, option.tables, option.changes.length ? 'permutation simulée' : null, option.changes);
}
function tryPlace(g, tb) {
  if (!tb || !live()) return;
  const option = rank(g).recs.find(item => item.tables.includes(tb));
  if (option) choose(g, option);
  else if (REAL && serviceReady()) openService(g, [tb]);
  else toast('Cette table ne figure pas dans les propositions', null, true);
}
""" + s[b:]
# keydown / click listeners: keep on document but guard open state
s = R(s, "document.addEventListener('keydown', e => {\n  if (e.target.matches('input,select,textarea')) return;", "document.addEventListener('keydown', e => {\n  if (host.hidden) return; const tg = e.composedPath()[0]; if (tg && tg.matches && tg.matches('input,select,textarea')) return;")
# remote(): only sim
s = R(s, "function remote() {\n  if (!live() || mode !== 'serve' || act || gd) return;", "function remote() {\n  if (REAL || host.hidden || !live() || mode !== 'serve' || act || gd) return;")


s = R(s, "const W_ = id => S.waiters.find(w => w.id === id);", "const W_ = id => ((mode === 'edit' && E && E.sections) ? E.sections : (S ? S.waiters : [])).find(w => w.id === id);")
s = R(s, "const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };", "const save = () => saveState();")
s = R(s, "if (c.kind === 'table') c.name = nextName(c.room); E.items.push(c); selE = c.id; after(); }", "if (c.kind === 'table') return; E.items.push(c); selE = c.id; after(); }")
s = R(s, "if (e.key === 'Delete' || e.key === 'Backspace') { snap(); E.items = E.items.filter(x => x !== it); E.merges = E.merges.filter(m => !m.includes(it.name)); selE = null; after(); return; }", "if (e.key === 'Delete' || e.key === 'Backspace') { snap(); E.items = E.items.filter(x => x !== it); selE = null; after(); return; }")
s = R(s, "const card = e.target.closest('[data-g]'), pal = e.target.closest('[data-add],[data-deco]');", "const card = e.target.closest('[data-g]'), pal = e.target.closest('[data-add],[data-deco],[data-place]');")
s = R(s, "if (el && el.closest && el.closest('#plan')) { const p = toW(e); edAdd(d.pal.dataset.add || null, d.pal.dataset.deco || null, p.x, p.y); }", "if (el && el.closest && el.closest('#plan')) { const p = toW(e); d.pal.dataset.place ? placeTable(+d.pal.dataset.place, p.x, p.y) : edAdd(null, d.pal.dataset.deco || null, p.x, p.y); }")
# In published real service, the compact viewport must fit the whole plan.
s = R(s, "if (W < 600) k = Math.max(k, .42);", "const compactCrop = W < 600 && !planFull && !(REAL && mode === 'serve' && roomF === 'all'); if (compactCrop) k = Math.max(k, .42);")
s = R(s, "if (W < 600 && roomF === 'all')", "if (compactCrop && roomF === 'all')")
s = R(s, "function bounds() { if (roomF === 'all') return {x:0, y:-36, w:1880, h:796}; const r = roomOf(roomF); return {x:r.x, y:r.y - 36, w:r.w, h:r.h + 36}; }", "function bounds() { if (roomF === 'all') { const x = extents(L().rooms); return {x:x.x - 70, y:x.y - 40, w:x.w + 140, h:x.h + 90}; } const r = roomOf(roomF); return {x:r.x - 70, y:r.y - 40, w:r.w + 140, h:r.h + 90}; }")
s = R(s, "  h += `<rect x=\"1240\" y=\"0\" width=\"40\" height=\"760\" fill=\"var(--corr)\" data-bg=\"1\"/>`;\n", "")
s = R(s, "if (lay.bg) h += `<image href=\"${lay.bg.src}\" x=\"0\" y=\"0\" width=\"1880\" height=\"760\"", "const ex = extents(lay.rooms); if (lay.bg) h += `<image href=\"${lay.bg.src}\" x=\"${ex.x}\" y=\"${ex.y}\" width=\"${ex.w}\" height=\"${ex.h}\"")
s = R(s, "  for (const rm of lay.rooms) h += roomSVG(rm);", "  for (const rm of lay.rooms) { h += roomSVG(rm); if (!TABLES(lay).some(t => t.room === rm.id)) h += `<text x=\"${rm.x + rm.w / 2}\" y=\"${rm.y + rm.h / 2}\" text-anchor=\"middle\" class=\"emptyroom\">Aucune table dans cette salle</text>`; }")
s = R(s, "esc(innerWidth < 600 ? r.name.split(' ')[0] : r.name)", "esc(roomLabel(r))")

s = R(s, "function render() {\n", "function render() {\n  if (!S || host.hidden) return;\n")
s = R(s, "const fit = anim => fitTo(bounds(), anim);", "const fit = anim => { if (S && !host.hidden) fitTo(bounds(), anim); };")
s = R(s, "function spark() {\n", "function spark() {\n  if (!S || host.hidden) return;\n")


# ---- v2: portes, pinceau des rangs, poignées de salle, repères ----
s = R(s, "function decorSVG(d) {\n", """function decorSVG(d) {
  if (DOORS[d.type]) { const [lab, dir, col] = DOORS[d.type], w = d.w;
    const ar = dir === 'in' ? 'M0 26V-22M-9 -11 0 -22 9 -11' : dir === 'out' ? 'M0 -22V26M-9 15 0 26 9 15' : '';
    return `<g transform="translate(${d.x} ${d.y}) rotate(${d.r})" data-id="${d.id}" class="dc door"><rect x="${-w / 2}" y="-9" width="${w}" height="18" fill="var(--corr)"/><rect x="${-w / 2}" y="-9" width="${w}" height="18" fill="none" stroke="${col}" stroke-width="2.5" stroke-dasharray="7 5" rx="3"/>${ar ? `<path d="${ar}" fill="none" stroke="${col}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}<g transform="translate(0 38)"><text transform="rotate(${-d.r})" y="5" text-anchor="middle" class="rlab" style="fill:${col};font-size:calc(var(--lab,16)*.8px)">${esc(d.label || lab)}</text></g></g>`; }
""")
s = R(s, "  if (mode === 'edit' && e.target.dataset.rot) {", "  if (mode === 'edit' && e.target.dataset.rsz) { const [id, k] = e.target.dataset.rsz.split('|'); snap(); act = {type:'rsz', rm:E.rooms.find(r => r.id === id), k}; return; }\n  if (mode === 'edit' && paintW) { snap(); act = {type:'paint', seen:new Set(), op:null, changed:false}; paintAt(e); return; }\n  if (mode === 'edit' && e.target.dataset.rot) {")
s = R(s, "  if (act.type === 'pan') { const dx", "  if (act.type === 'paint') { paintAt(e); return; }\n  if (act.type === 'pan') { const dx")
s = R(s, "  if (act.type === 'rot') {", "  if (act.type === 'rsz') { resizeRoom(act.rm, act.k.includes('w') ? p.x - act.rm.x : act.rm.w, act.k.includes('h') ? p.y - act.rm.y : act.rm.h); render(); return; }\n  if (act.type === 'rot') {")
s = R(s, "act.it.y = Math.max(rm.y + m, Math.min(rm.y + rm.h - m, y)); render();", "act.it.y = Math.max(rm.y + m, Math.min(rm.y + rm.h - m, y)); if (DOORS[act.it.type]) snapDoor(act.it); render();")
s = R(s, "  if (act.type === 'move') { guides = [];", "  if (act.type === 'paint') { if (!act.changed) hist.pop(); act = null; after(); return; }\n  if (act.type === 'rsz') { act = null; after(); return; }\n  if (act.type === 'move') { guides = [];")
s = R(s, "if (edit && selE) { const it = lay.items.find(i => i.id === selE); if (it) {", "if (edit) { const k = vb.w / (svg.clientWidth || 900), hs = 12 * k, hl = 46 * k;\n    for (const rm of lay.rooms) { h += `<text x=\"${rm.x + rm.w}\" y=\"${rm.y - 14}\" text-anchor=\"end\" class=\"rlab dimlab\">≈ ${(rm.w / U).toFixed(1).replace('.', ',')} × ${(rm.h / U).toFixed(1).replace('.', ',')} m</text>`;\n      h += `<rect class=\"rsz\" data-rsz=\"${esc(rm.id)}|w\" x=\"${rm.x + rm.w - hs / 2}\" y=\"${rm.y + rm.h / 2 - hl / 2}\" width=\"${hs}\" height=\"${hl}\" rx=\"${hs / 2}\"/><rect class=\"rsz\" data-rsz=\"${esc(rm.id)}|h\" x=\"${rm.x + rm.w / 2 - hl / 2}\" y=\"${rm.y + rm.h - hs / 2}\" width=\"${hl}\" height=\"${hs}\" rx=\"${hs / 2}\"/><circle class=\"rsz\" data-rsz=\"${esc(rm.id)}|wh\" cx=\"${rm.x + rm.w}\" cy=\"${rm.y + rm.h}\" r=\"${hs * .9}\"/>`; } }\n  if (edit && selE) { const it = lay.items.find(i => i.id === selE); if (it && !DOORS[it.type]) {")
s = R(s, "  if (mode === 'edit') { $('#legend').innerHTML = `<span>Les traits cyan relient les tables qui peuvent être fusionnées</span>`; return; }", "  if (mode === 'edit') { const pw = paintW && W_(paintW); $('#legend').innerHTML = pw ? `<span style=\"color:var(--ink)\"><i style=\"border-color:${pw.color};background:${pw.color}\"></i>Attribution à <b>${esc(pw.name)}</b> : touchez ou balayez ses tables · <kbd>Échap</kbd> pour terminer</span>` : `<span>Les traits cyan relient les tables qui peuvent être fusionnées</span>`; return; }")
s = R(s, "  if (e.key === 'Escape') { if (place || moveRes) return cancel();", "  if (e.key === 'Escape') { if (paintW) { paintW = null; after(); return; } if (place || moveRes) return cancel();")
s = R(s, "'<div class=\"empty\">Aucune alerte en cours.</div>'}</section>`;", "'<div class=\"empty\">Aucune alerte en cours.</div>'}<p class=\"hint marks\">Repères sur le plan : <span style=\"background:var(--danger)\">!</span> allergie · <span style=\"background:#c8952f\">♛</span> client VIP · <span style=\"background:#db2777\">◆</span> occasion (anniversaire, gâteau)</p></section>`;")


# Read-only floor and the common placement previews replace the prototype's rules.
a = s.index("  const showPerm"); b = s.index("\n", a)
s = s[:a] + s[b+1:]
a = s.index("    if (showPerm)"); b = s.index("\n", a)
s = s[:a] + s[b+1:]
a = s.index("  if (showPerm)"); b = s.index("  if (edit) {", a)
s = s[:a] + s[b:]
s = R(s, "rk && !showPerm", "rk", 2)
s = R(s, " || (showPerm && it === rk.perm.X ? '★' : 0)", " || 0")
s = R(s, "let permPrev = false, sel", "let sel")
s = R(s, "permPrev = false; ", "", 2)
a = s.index("  const pm = rk.perm"); b = s.index("  el.innerHTML = ", a)
s = s[:a] + s[b:]
s = R(s, "${pm}${!rec && !pm ? '<small style=\"margin-top:6px\">Aucune table adaptée maintenant. Consultez l’attente estimée.</small>' : '<small style=\"margin-top:6px\">Ou touchez une autre table compatible sur le plan.</small>'}", "${!rec ? `<small>${esc(rk.message || 'Aucune proposition disponible pour cet instantané.')}</small>` : ''}")
s = R(s, "Installer en ${esc(x.tables", "${REAL ? 'Vérifier et installer en' : 'Installer en'} ${esc(x.tables")
s = R(s, "${rec ? `<div class=\"recs\">${rec}</div>` : ''}", "${rec ? `<div class=\"recs\">${rec}</div>` : ''}${REAL && serviceReady() ? '<button class=\"btn\" type=\"button\" data-service-booking>Ouvrir le placement</button>' : ''}")
s = R(s, "</div>${b}\n    ${nexts", "</div>${b}${serviceTableActions(tb, st)}\n    ${nexts")
a = s.index("  const r = e.target.closest('[data-rec]')"); b = s.index("});", a)
s = s[:a] + "  const r = e.target.closest('[data-rec]'); if (r && place) choose(place, rank(place).recs[+r.dataset.rec]);\n" + s[b:]
s = R(s, "const rk = rank(g), ts = rk.perm ? [rk.perm.X, rk.perm.Y] : rk.recs.flatMap(x => x.tables);", "const ts = rank(g).recs.flatMap(option => option.tables);")
s = R(s, "const g = S.res.find(x => x.id === id); if (", "const g = S?.res.find(x => x.id === id); if (!g || !bridge.scope()) return; if (")
a = s.index("function waitFor(n)"); b = s.index("function covers(", a)
s = s[:a] + s[b:]
s = R(s, "<b>${!w ? 'Complet' : w.at <= NOW ? 'Maintenant' : '~' + (w.at - NOW) + ' min'}</b><small>${w ? esc(w.tb.name) + ' · ' + esc(roomOf(w.tb.room).name) : 'ce soir'}</small>", "<b>${w ? 'Maintenant' : 'À vérifier'}</b><small>${w ? esc(w.label) + ' · ' + esc(roomOf(w.tb.room).name) : 'aucune proposition immédiate'}</small>")
s = R(s, ": 'Complet', 'attente passage · 2 pers.']", ": 'À vérifier', 'disponibilité passage · 2 pers.']")
s = R(s, "attente à annoncer", "disponibilité immédiate")
s = R(s, '<h2 style="margin-top:12px">${I(IC.walk)}Passage sans réservation',
         '${REAL ? realPassageAction() : `<h2 style="margin-top:12px">${I(IC.walk)}Passage sans réservation')
s = R(s, "'aucune proposition immédiate'}</small></button>`; }).join('')}</div></section>",
         "'aucune proposition immédiate'}</small></button>`; }).join('')}</div>`}</section>")
s = R(s, "À taille égale, la recommandation va au rang le moins chargé. Aucune répartition n’est imposée.", "Les rangs sont propres au service affiché.")
s = R(s, "if (!place) { el.hidden = true; return; }", "if (!place) { el.hidden = true; el.replaceChildren(); return; }")
s = R(s, "const L = () => E || S;", "const L = () => mode === 'edit' && E ? E : S;")
s = R(s, "const hm = m => {", "const hm = m => { if (REAL && SV && Number.isFinite(m)) return bridge.time(SV.origin + Math.round(m) * bridge.minute);")
s = R(s, "  const rs = S.res.filter(r => r.table && r.table.includes(tb.name) && active(r));", "  const rs = S.res.filter(r => r.table && r.table.includes(tb.name) && active(r)).sort((a,b) => Number(b.status === 'seated') - Number(a.status === 'seated') || a.time - b.time);")
s = R(s, "      if (t <= NOW && t >= s && t < s + 45) return {k:'late', r, s, e, late:t - s};", """      if (t <= NOW && (r.present || t >= s && t < e)) {
        if (!r.present && t - s >= bridge.presence) return {k:'late', r, s, e, late:Math.floor(t - s)};
        return {k:'booked', r, s};
      }""")
s = R(s, "next.time - t <= 45", "next.time - t <= 15")
s = R(s, "  return S.res.filter(r => (r.status === 'waiting') || (r.status === 'booked' && !r.table && r.time <= NOW + 75) || (r.status === 'booked' && r.table && r.time <= NOW + 20 && r.time >= NOW - 45)).sort((a, b) => a.time - b.time);", "  return S.res.filter(r => r.inService && ['waiting','booked'].includes(r.status)).sort((a,b) => Number(b.present) - Number(a.present) || a.time - b.time);")
s = R(s, "r.status === 'waiting' ? 'présent'", "r.present || r.status === 'waiting' ? 'Arrivé'")
s = R(s, "aria-label=\"Placer ${esc(r.name)}\"", "aria-label=\"${REAL ? 'Consulter' : 'Placer'} ${esc(r.name)}\"")
a = s.index('  h += `<section class="card${side === \'arr\' ? \' show\' : \'\'}" data-sec="arr">')
b = s.index('\n  h += `<section class="card${side === \'al\'',a)
s = s[:a] + "  if (REAL) h += `<section class=\"card${side === 'arr' ? ' show' : ''}\" data-sec=\"arr\">${groupedArrivals()}</section>`;\n  else " + s[a:b].lstrip() + s[b:]
s = R(s, "  const tags = r => `<div class=\"tags\">", "  const tags = r => REAL ? guestInfoHTML(r) : `<div class=\"tags\">")
s = R(s, "${st.k === 'late' ? `<span><b style=\"color:var(--over)\">en retard de ${st.late} min</b></span>` : `<span>dans <b>${r.time - T0} min</b></span>`}", "${arrivalDelayHTML(st)}")
s = R(s, "Math.min(wr.height - ph - 10, sy - ph / 2)", "Math.min(wr.height - ph - (cinemaLayout() ? 66 : 10), sy - ph / 2)")
s = R(s, "  pop.hidden = false; popPlace();", "  if (pop.dataset.table !== tb.id) { pop.dataset.table = tb.id; pop.scrollTop = 0; }\n  pop.hidden = false; popPlace();")
s = R(s, "  if (LAY.alert && mode === 'serve' && st.r) {", """  if (REAL && LAY.alert && mode === 'serve' && st.r) {
    const marks = planMarksHTML(st.r.mentions,{allergy:st.r.allergy});
    return o + (marks ? `<foreignObject x="${-bx - 13}" y="${-by - 25}" width="82" height="29" pointer-events="none"><div xmlns="http://www.w3.org/1999/xhtml" class="lfx-svg-marks">${marks}</div></foreignObject>` : '');
  }
  if (LAY.alert && mode === 'serve' && st.r) {""")
s = R(s, "  $('#zpc').textContent = Math.round(scale * 100) + ' %';", "  $('#zpc').textContent = Math.round(scale * 100) + ' %'; patchToolbar();")
s = R(s, "const q = $('#q'), sres = $('#sres'); let sOut = [];", "const q = $('#q'), sres = $('#sres'); let sOut = [], searchHits = new Set();")
a = s.index('  const v = q.value.trim().toLowerCase();')
b = s.index('  sres.innerHTML = ',a)
s = s[:a] + '''  if (!S) return;
  const v = q.value.trim().toLowerCase();
  if (!v) { searchHits.clear(); sres.hidden = true; render(); return; }
  const tables = TABLES(S), match = searchFloor(v,{rows:S.res,tables});
  searchHits = new Set(match.tables);
  sOut = [...S.res.filter(r => match.rows.includes(r.id)).map(r => ({r})),
    ...tables.filter(t => match.tables.includes(t.id) || t.name.toLowerCase().startsWith(v)).map(t => ({t}))].slice(0,7);
  render();
''' + s[b:]
s = R(s, "const pick = o => { q.value = ''; sres.hidden = true; q.blur();", "const pick = o => { q.value = ''; searchHits.clear(); sres.hidden = true; q.blur(); render();")
s = R(s, "if (e.key === 'Escape') { q.value = ''; sres.hidden = true; q.blur(); }", "if (e.key === 'Escape') { q.value = ''; searchHits.clear(); sres.hidden = true; q.blur(); render(); }")
s = R(s, "hoverId === it.id ? 'hover' : '',", "hoverId === it.id ? 'hover' : '', searchHits.has(it.id) ? 'lfx-search-hit' : '',")
s = R(s, "glissez sur le plan ou touchez", "${REAL ? 'touchez pour consulter' : 'glissez sur le plan ou touchez'}")
s = R(s, "Math.round(pk[1] / cap * 100)", "(cap ? Math.round(pk[1] / cap * 100) : 0)")
s = R(s, "Math.min(1, covers(t) / cap)", "cap ? Math.min(1, covers(t) / cap) : 0")
s = R(s, "data-id=\"${it.id}\" transform=\"translate", "data-id=\"${esc(it.id)}\" role=\"button\" tabindex=\"0\" aria-label=\"${esc(it.name)} · ${it.seats} places · ${st.roomLabel || ({free:REAL&&bridge.employee?'Sans client déclaré':'Libre',booked:'Prévue',late:'Présence à vérifier',seated:'Installée',over:'Départ à vérifier'})[st.k] || 'Plan'}\" transform=\"translate")
s = R(s, "  return {k:'free', next};", """  if (REAL && bridge.employee) {
    const room = snapshot?.roomPlacement?.tableState(tb.num);
    if (room !== 'open') return {k:'unavailable', roomLabel:({reserve:'En réserve',closed:'Fermée'})[room] || 'À vérifier'};
  }
  return {k:'free', next};""")
s = R(s, "    const ri = recIdx.get(it.id)", "    if (st.roomLabel) sub = st.roomLabel;\n    if (REAL && bridge.employee && st.k === 'free') sub = 'Sans client';\n    const ri = recIdx.get(it.id)")
s = R(s, "const c = {free:0, booked:0, seated:0, over:0}", "const c = {free:0, booked:0, seated:0, over:0, unavailable:0}")
s = R(s, "[['free', 'Libre'], ['booked'", "[['free', REAL&&bridge.employee?'Sans client déclaré':'Libre'], ['booked'")
s = R(s, "['over', 'À vérifier']].map", "['over', 'À vérifier'], ...(c.unavailable || stateF === 'unavailable' ? [['unavailable', 'Disponibilité de salle bloquée']] : [])].map")
s = R(s, "`<span><i style=\"border-color:var(--${k})\"></i>${l} <b>${c[k]}</b></span>`).join('')", "`<button type=\"button\" data-state=\"${k}\" aria-pressed=\"${stateF === k}\"><i style=\"border-color:var(--${k})\"></i>${l} <b>${c[k]}</b></button>`).join('')")
s = R(s, "  $('#legend').innerHTML = [['free'", "  const held = root.activeElement?.closest?.('#legend [data-state]')?.dataset.state;\n  $('#legend').innerHTML = [['free'")
s = R(s, "Recommandée</span>` : '');", "Recommandée</span>` : '');\n  if (held) $(`#legend [data-state=\"${held}\"]`)?.focus({preventScroll:true});")
s = R(s, "focusW && it.wt !== focusW ? 'dim' : ''", "focusW && it.wt !== focusW || !edit && stateF && !place && !moveRes && (st.k === 'late' ? 'booked' : st.k) !== stateF ? 'dim' : ''")
s = R(s, "let mode = 'serve', view = 'plan', T0 = NOW, roomF = 'all',", "let mode = 'serve', view = 'plan', T0 = NOW, roomF = 'all', stateF = null,")
s = R(s, "  const P = {free:['var(--free)', 'Libre']", "  const P = {unavailable:['var(--unavailable)', st.roomLabel], free:REAL&&bridge.employee?['var(--unavailable)', 'Sans client déclaré']:['var(--free)', 'Libre']")
s = R(s, "  } else {\n    const fu = freeUntil(tb, T0);", """  } else if (st.roomLabel) {
    b = '<div class="g">Aucune nouvelle installation</div>';
  } else if (REAL && bridge.employee) {
    b = '<p class="note">La disponibilité est vérifiée au moment de l’installation.</p>';
  } else {
    const fu = freeUntil(tb, T0);""")
s = R(s, "const lbl = {free:'Libre'", "const lbl = {unavailable:s.roomLabel,free:REAL&&bridge.employee?'Sans client déclaré':'Libre'")
s = R(s, "document.addEventListener('keydown', e => {\n  if (host.hidden) return;", "root.addEventListener('keydown', e => {\n  if (host.hidden || host.inert || !bridge.scope() || $('#fullPublish').open) return;\n  const table = e.target.closest('.tb[data-id]');\n  if (table && mode === 'serve' && ['Enter',' '].includes(e.key)) { e.preventDefault(); tapTable(TABLES(S).find(t => t.id === table.dataset.id)); $('#pop button')?.focus(); return; }")
s = R(s, "function remote() {\n  if (REAL || host.hidden || !live() || mode !== 'serve' || act || gd) return;", "function remote() {\n  if (!demoT || REAL || host.hidden || !bridge.scope() || !live() || mode !== 'serve' || act || gd) return;")
a = s.index("const busy = "); b = s.index("function wload", a)
s = s[:a] + s[b:]
a = s.index("  const r = S.res.find(x => x.id === moveRes), s = startOf(r);")
b = s.index("  snap(); const from", a)
s = s[:a] + """  const r = S.res.find(x => x.id === moveRes);
  if (!r) return;
  const check = bridge.simulatedMove(SV, simRows(), SIM_PLAN, SIM_LINKS, r.id, [tb.num]);
  if (!check.ok) return toast(check.message || 'Table incompatible avec ce déplacement', null, true);
""" + s[b:]
a = s.index("  arrive: r => {"); b = s.index("  noshow:", a)
s = s[:a] + """  arrive: r => startPlace(r.id),
""" + s[b:]
a = s.index("  if (r.table.length === 1 && target.seats"); b = s.index("  snap(); r.table = names", a)
s = s[:a] + """  const numbers = names.map(name => tByName(name)?.num);
  const check = bridge.simulatedMove(SV, simRows(), SIM_PLAN, SIM_LINKS, r.id, numbers, r.status === 'booked' ? s : null);
  if (!check.ok) {
    toast(check.message || 'Table incompatible avec ce déplacement', null, true);
    return renderTL();
  }
""" + s[b:]
s = R(s, "n > tb.seats ? 'disabled' : ''", "!waitFor(n, tb) ? 'disabled' : ''")
s = R(s, "time:NOW, dur:75, table:[tb.name]", "time:NOW, dur:90, table:option.tables.map(t => t.name)")
s = R(s, "const e = startOf(r) + r.dur; return r.status === 'seated' && NOW > e ? NOW + 10 : e;", "const e = startOf(r) + r.dur; return r.status === 'seated' && NOW > e ? NOW : e;")
css += """
.tb:focus-visible { outline: 4px solid var(--rec); }
@media (pointer:coarse) {
  [data-service], [data-service-booking], [data-rec] { min-height:var(--rmds-tap,44px); }
}
@media (min-width:901px) {
}
}
@media (max-width:900px) {
  .avbtn { min-height:44px; }
  .stabs { position:static; }
  .stage { scroll-margin-block-start:155px; }
}
"""
s = R(s, "let uid = 500; const nid = p => p + (++uid);", "const nid = p => p + crypto.randomUUID();")

s = R(s, "sd.innerHTML = editorHTML(); return;", "sd.innerHTML = editorHTML(); updateFloorControls(); return;")
s = R(s, "it.x += mv[0]; it.y += mv[1]; render();", "moveDraftItem(it,mv[0],mv[1]); after();")
s = R(s, "c.id = nid('x'); c.x += 30; c.y += 30;", "c.id = nid('d'); moveDraftItem(c,30,30);")

# ---- RM-LIVEFLOOR-UX-TABLET : plan prioritaire sur tablette ----
IC_USERS = '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'
IC_MAX = '<path d="m15 15 6 6"/><path d="m15 9 6-6"/><path d="M21 16v5h-5"/><path d="M21 8V3h-5"/><path d="M3 16v5h5"/><path d="m3 21 6-6"/><path d="M3 8V3h5"/><path d="M9 9 3 3"/>'
IC_MIN = '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>'
IC_FILTER = '<path d="M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z"/>'
IC_X = '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'
html = R(html, '<div class="water" id="water" hidden>', '<div class="ovr" id="ovr"><select id="fullRoom" aria-label="Salle affichée" hidden></select>'
         '<button class="ovbtn" id="fullService" type="button" hidden>Retour au service</button>'
         '<button class="ovbtn" id="drawerBtn" type="button" aria-controls="side" aria-expanded="false" hidden><svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + IC_USERS + '</svg><span>Arrivées</span><b id="drawerN">0</b></button>'
         '<button class="ovbtn" id="fullWelcome" type="button" data-lfx-welcome aria-label="Accueillir un client sans réservation" hidden><svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + ICONS['user-plus'] + '</svg><span>Accueillir</span></button>'
         '<button class="ovbtn" id="toolsBtn" type="button" aria-controls="planFooter" aria-expanded="false" hidden><svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + IC_FILTER + '</svg><span>États et repères</span></button>'
         '<button class="ovbtn" id="fullDisposition" type="button" aria-label="Disposition du plan" hidden><svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + ICONS['ruler'] + '</svg><span>Disposition</span></button>'
         '<button class="ovbtn exit" id="fullExit" type="button" hidden><svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + IC_MIN + '</svg><span>Quitter le plein écran</span></button></div>\n          <div class="water" id="water" hidden>')
html = R(html, '<div class="water" id="water" hidden>', '<div id="fullContext" role="status" hidden></div><div class="water" id="water" hidden>')
html = R(html, '<div class="body">', '<div id="lfServiceToolbar" hidden></div><dialog id="lfServiceDialog" aria-labelledby="lfx-pass-h"></dialog><div class="body">')
html = R(html, '<button id="zin" aria-label="Zoomer">+</button></div>', '<button id="zin" aria-label="Zoomer">+</button><button id="zfull" type="button" aria-pressed="false" aria-label="Plan en plein écran"><svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + IC_MAX + '</svg></button></div>')
s = R(s, "const roW = new ResizeObserver(() => fit(false)); roW.observe($('#wrap'));", "const roW = new ResizeObserver(() => wrapResized()); roW.observe($('#wrap'));")
s = R(s, "function zoomAt(f, cx, cy) { const nw", "function zoomAt(f, cx, cy) { viewManual = true; const nw")
s = R(s, "if (act.moved) { const k = act.vb.w / svg.clientWidth;", "if (act.moved) { viewManual = true; const k = act.vb.w / svg.clientWidth;")
s = R(s, "function fitTo(b, anim) {\n", "function fitTo(b, anim) {\n  viewManual = false; viewSize = [svg.clientWidth, svg.clientHeight];\n")
s = R(s, "const lab = Math.max(16, 12 / scale);", "const lab = Math.max(16, labPx() / scale);")
s = R(s, "const lay = L(), edit = mode === 'edit';\n  const rk", "const source = L(), edit = mode === 'edit';\n  const focused = !edit && cinemaLayout() && tabletFocus.matches && roomF !== 'all';\n  const lay = focused ? {...source, rooms:source.rooms.filter(r => r.id === roomF), items:source.items.filter(it => it.room === roomF)} : source;\n  const rk")
s = R(s, "const ex = extents(lay.rooms); if (lay.bg)", "const ex = extents(source.rooms); if (lay.bg)")
s = R(s, "function roomsRender() {\n", "function roomsRender() {\n  syncFullRooms();\n")
s = R(s, "function setView(v) { view = v;", "function setView(v) { view = v; syncFullRooms();")

s = R(s, 'let h = `<div class="stabs" role="tablist">', 'let h = `<button class="dclose" type="button" data-drawer-close><svg class="i" viewBox="0 0 24 24" aria-hidden="true">' + IC_X + '</svg><span>Masquer le panneau</span></button><div class="stabs" role="tablist">')
html = R(html, '<div class="sfoot">', '<div class="sfoot" id="planFooter">')
css += """
/* RM-LIVEFLOOR-UX-TABLET */
.lf[data-lay=compact] .lab .n{paint-order:stroke;stroke:var(--table);stroke-width:calc(var(--lab,16)*.16px);stroke-linejoin:round}
.ovr{position:absolute;top:12px;right:12px;z-index:4;display:flex;gap:8px;pointer-events:none}
.ovr>*{pointer-events:auto}
.ovbtn{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;border-radius:13px;border:1px solid var(--line);background:color-mix(in srgb,var(--panel) 94%,transparent);color:var(--ink);font-weight:750;font-size:14px;white-space:nowrap;backdrop-filter:blur(10px);box-shadow:0 10px 24px -16px rgba(0,0,0,.5)}
.ovbtn b{min-width:26px;height:26px;padding:0 7px;border-radius:999px;display:grid;place-items:center;background:var(--act);color:var(--act-ink);font:800 14px/1 "Inter Tight",Inter,sans-serif;font-variant-numeric:tabular-nums}
.ovbtn[data-count="0"] b{background:var(--panel-2);color:var(--ink-2)}
.ovbtn[aria-expanded=true]{border-color:var(--ink)}
.ovbtn.exit{background:var(--act);color:var(--act-ink);border-color:transparent}
.ovbtn:focus-visible,.dclose:focus-visible,#zfull:focus-visible{outline:3px solid var(--rec);outline-offset:2px}
#zfull[hidden]{display:none!important}
#zfull[aria-pressed=true]{background:var(--act);color:var(--act-ink);border-color:transparent}
.dclose{display:none}
/* Les commandes tactiles agrandies restent limitées à la tablette. */
.lf[data-lay=compact] .chips{gap:6px}
.lf[data-lay=compact] .chips button{min-height:44px;padding:0 14px}
.lf[data-lay=compact] .zoom{gap:8px}
.lf[data-lay=compact] .zoom button,.lf[data-lay=compact] .x,.lf[data-lay=compact] .play{width:44px;height:44px}
.lf[data-lay=compact] :is(.mode button,.ghostbtn,.srcchip,.stabs button,.water button,.toast button){min-height:44px}
/* Tablette tactile (600–1366 px) : plan prioritaire, bandeau compact */
.lf[data-lay=compact]{overflow:hidden}
.lf[data-lay=compact] .main{grid-template-rows:auto auto minmax(0,1fr);min-height:0}
.lf[data-lay=compact] .kpis{display:flex;overflow-x:auto;scrollbar-width:none;gap:6px;padding:0 10px 8px}
.lf[data-lay=compact] .kpi{flex:1 0 auto;min-width:0;padding:6px 12px;border-radius:12px}
.lf[data-lay=compact] .kpi svg.i{display:none}
.lf[data-lay=compact] .kpi>div{display:flex;align-items:baseline;gap:6px;white-space:nowrap}
.lf[data-lay=compact] .kpi strong{font-size:15px}
.lf[data-lay=compact] .kpi span{font-size:11.5px}
.lf[data-lay=compact] .body{padding:0 10px 10px}
.lf[data-lay=compact] .stage{height:100%;min-height:0;border-radius:16px}
.lf[data-lay=compact] .stage>.wrap{height:auto;min-height:0}
/* Panneau de service en surimpression : il ne réduit plus le plan */
.lf:is([data-drawer=open],[data-drawer=closed]) .body{grid-template-columns:minmax(0,1fr);position:relative;gap:0;overflow:hidden}
.lf:is([data-drawer=open],[data-drawer=closed]) .side{position:absolute;top:0;bottom:10px;right:10px;z-index:20;width:min(380px,calc(100% - 64px));overflow:auto;overscroll-behavior:contain;padding:10px;background:var(--ground);border:1px solid var(--line);border-radius:18px;box-shadow:0 30px 60px -24px rgba(0,0,0,.55);transition:transform .26s cubic-bezier(.2,.9,.3,1),visibility 0s linear 0s}
.lf[data-drawer=closed] .side{transform:translateX(calc(100% + 24px));visibility:hidden;box-shadow:none;transition:transform .22s ease-in,visibility 0s linear .22s}
.lf:is([data-drawer=open],[data-drawer=closed]) .dclose{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:44px;border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:12px;font-weight:700;flex:none}
.lf:is([data-drawer=open],[data-drawer=closed]) .stabs{display:flex;position:sticky;top:-10px;z-index:5;background:var(--ground);padding:4px 0;flex:none}
.lf:is([data-drawer=open],[data-drawer=closed]) .side .card[data-sec]:not(.show){display:none}
.lf:is([data-drawer=open],[data-drawer=closed]) .stabs{gap:4px;margin-top:8px}
.lf:is([data-drawer=open],[data-drawer=closed]) .stabs button{flex:1;border:1px solid var(--line);background:var(--panel);border-radius:12px;min-height:44px;padding:0 6px;font-weight:650;color:var(--ink-2);font-size:13px;white-space:nowrap}
.lf:is([data-drawer=open],[data-drawer=closed]) .stabs button[aria-selected=true]{background:var(--act);color:var(--act-ink);border-color:transparent}
.lf:is([data-drawer=open],[data-drawer=closed]) .stabs button:focus-visible{outline:3px solid var(--rec);outline-offset:2px}
/* Plein écran du plan (API native si disponible, sinon affichage plein cadre) */
.lf[data-full] .app{grid-template-columns:minmax(0,1fr);height:100%;min-height:0}
.lf[data-full] .rail,.lf[data-full] header.top,.lf[data-full] .kpis{display:none}
.lf[data-full] .sub{display:none}
.lf[data-full] .main{grid-template-rows:minmax(0,1fr);min-height:0}
.lf[data-full] .body{padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
.lf[data-full] .stage{height:100%;min-height:0;border:0;border-radius:0}
.lf[data-full] .stage>.wrap{height:auto;min-height:0}
/* Mode paysage cinéma : le plan n'abandonne aucune ligne aux commandes.
   Le tiroir animé ne doit pas rendre le cadre défilable lors d'un focus. */
.lf[data-cinema],.lf[data-cinema][data-drawer] .body{overflow:clip}
.lf[data-cinema] .stage>.wrap{grid-row:1/-1}
.lf[data-cinema] .stage>.arrival{position:absolute;z-index:7;inset:auto 0 0;max-height:40%;overflow:auto}
.lf[data-cinema] .stage>.arrival[hidden]{display:none}
.lf[data-cinema][data-drawer=open] .side{top:66px}
:host([data-express]){visibility:hidden;pointer-events:none}
.lf[data-full] .app{min-height:0}
.lf[data-full] .stage>.wrap{min-height:0}
.lf[data-cinema] .main{grid-template-rows:minmax(0,1fr)}
.lf[data-cinema] .main>.body,.lf[data-cinema] #lfServiceToolbar{grid-area:1/1}
.lf[data-cinema] #lfServiceToolbar{align-self:start}
.lf[data-cinema] #tl{margin-top:var(--lf-service-bar,56px)}
.lf[data-disposition] .body{padding-top:64px}
.lf[data-disposition] .stage{border:2px solid #a66300}
.lf[data-disposition] .ovr{top:8px;isolation:isolate}
.lf[data-disposition] #fullService{background:#965800;color:#fff;border-color:transparent}
#fullRoom:not([hidden]){min-height:44px;min-width:120px;max-width:205px;padding:0 12px;border:1px solid var(--line);border-radius:12px;background:var(--panel);color:var(--ink);font:inherit;font-weight:700;pointer-events:auto}
#fullRoom:focus-visible{outline:3px solid var(--rec);outline-offset:2px}
@media(max-width:599px), (pointer:coarse) and (max-height:599px){
 .lf[data-full] .body{min-height:0}
 .lf[data-full] .ovbtn{min-width:44px;padding-inline:8px;font-size:13px}
 .lf[data-full] #drawerN{min-width:22px;padding-inline:4px;font-size:12px}
 .lf[data-cinema][data-drawer=open] .side{top:auto;bottom:0;right:0;width:100%;max-height:65%;border-radius:16px 16px 0 0}
 .lf[data-cinema][data-drawer=closed] .side{top:auto;bottom:0;right:0;width:100%;max-height:65%;transform:translateY(calc(100% + 24px))}
}
@media (pointer:coarse) and (orientation:landscape) and (max-height:599px){
 .lf[data-cinema][data-drawer=open] .side,.lf[data-cinema][data-drawer=closed] .side{top:64px;right:0;width:min(390px,70%);max-height:none}
}
@media (prefers-reduced-motion:reduce){.lf .side{transition:none!important}}
"""
s = R(s, "e.preventDefault(); q.focus(); return;", "e.preventDefault(); if (cinemaLayout()) { searchExpanded = true; updateServiceToolbar(); } q.focus(); return;")
s = R(s, 'pad = 24, top = 56;', 'pad = 24, top = cinemaLayout() ? serviceToolbar.offsetHeight + 50 : 56;')
s = R(s, 'pop.style.top = Math.max(60,', 'pop.style.top = Math.max(cinemaLayout() ? serviceToolbar.offsetHeight + 8 : 60,')
html = R(html, '<div class="toast" id="toast"', '<dialog id="fullPublish" aria-labelledby="fullPublishTitle"><form method="dialog"><h2 id="fullPublishTitle">Publier le brouillon ?</h2><p>Le brouillon enregistré remplacera le plan de salle visible en service.</p><div class="full-publish-actions"><button class="btn" type="submit" value="cancel" autofocus>Continuer à modifier</button><button class="btn main" type="submit" value="publish">Confirmer la publication</button></div></form></dialog><div class="toast" id="toast"')
css += """
#fullPublish{width:min(440px,calc(100% - 32px));border:1px solid var(--line);border-radius:16px;background:var(--panel);color:var(--ink);padding:20px;box-shadow:0 20px 70px #0005}
#fullPublish::backdrop{background:#121c21a6}
#fullPublish h2{margin-top:0;font-size:1.2rem}
.full-publish-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
.full-publish-actions .btn{min-height:44px}
"""
css += """
#serviceRankDialog{width:min(560px,calc(100% - 24px));max-height:85dvh;border:1px solid var(--line);border-radius:16px;background:var(--panel);color:var(--ink);padding:16px}
#serviceRankDialog::backdrop{background:#121c21a6}
#serviceRankDialog fieldset{display:grid;gap:12px;border:0;padding:0 0 12px;min-width:0}
#serviceRankDialog input,#serviceRankDialog select{min-height:44px;max-width:100%;font-size:16px;color:var(--ink);background:var(--panel-2);border:1px solid var(--line);border-radius:8px}
#serviceRankDialog .btn{min-height:44px}
.rank-line,.rank-tables{display:flex;flex-wrap:wrap;gap:8px;align-items:end}
.rank-tables label{display:grid;gap:2px;min-width:120px}
"""

# LF440: future allocated table marks are informational only, in existing manager scope.
# A suggestion is never converted into a table assignment.
s = R(s, 'function badges(it, st) {', """function canPreviewGuestMentions(row) {
  const scope = bridge.scope();
  return Boolean(REAL && LAY.alert && mode === 'serve' && live() && !bridge.employee &&
    bridge.restaurant() && scope && snapshot?.scope === scope && snapshot.fresh &&
    row?.inService && splitArrivals([row],{now:NOW,...rankContext()}).expected.some(item => item.id === row.id));
}
function futureMentionRow(st) {
  const row = st.k === 'free' && !st.r ? st.next : null;
  return canPreviewGuestMentions(row) && (row.mentions?.vip || row.mentions?.regular || row.mentions?.occasion) ? row : null;
}
function previewMentions(row) { return {...row.mentions, occasionNote:''}; }
function futureMentionText(st) {
  const row = futureMentionRow(st);
  if (!row) return '';
  const m = row.mentions, labels = [m.vip?'VIP':'',m.regular?'Habitué':'',
    ({birthday:'Anniversaire',wedding:'Anniversaire de mariage',other:'Autre occasion'})[m.occasion]].filter(Boolean);
  return ' · À venir ' + hm(row.time) + ' : ' + labels.join(', ');
}
function badges(it, st) {""")
s = R(s, "  if (LAY.alert && mode === 'serve' && st.r) {", """  const future = futureMentionRow(st);
  if (future) {
    const marks = planMarksHTML(previewMentions(future));
    return o + (marks ? `<foreignObject x="${-bx - 13}" y="${-by - 41}" width="92" height="45" pointer-events="none"><div xmlns="http://www.w3.org/1999/xhtml" class="lfx-svg-marks lfx-future-marks" aria-label="À venir · ${hm(future.time)}"><span class="lfx-future-time">À venir · ${hm(future.time)}</span>${marks}</div></foreignObject>` : '');
  }
  if (LAY.alert && mode === 'serve' && st.r) {""")
# Close the overlay at successful selection, before pointerup can replace the source row.
s = R(s, "  place = g; moveRes = null; sel = null; $('#pop').hidden = true; banner(); render(); sideRender();", """  place = g; moveRes = null; sel = null; $('#pop').hidden = true; banner(); render(); sideRender();
  if (drawerOpen && overlayDrawer()) {
    setDrawer(false,false);
    const close = $('#arrival:not([hidden]) [data-x]:not(:disabled)');
    (close?.getClientRects().length ? close : drawerBtn).focus({preventScroll:true});
  }""")
s = R(s, '  const g = place, rk = rank(g);', """  const g = place, rk = rank(g);
  const current = S.res.find(row => row.id === g.id);
  const preview = canPreviewGuestMentions(current) ? badgesHTML(previewMentions(current)) : '';""")
s = R(s, '${g.guests} couverts</strong>${rec ?', '${g.guests} couverts</strong>${preview}${rec ?')
s = R(s, "[st.k] || 'Plan'}\" transform=", "[st.k] || 'Plan'}${esc(futureMentionText(st))}\" transform=")
css += """
.arrival [data-service-booking] { margin-top:8px; background:var(--panel);color:var(--ink);border-color:var(--panel); }
.arrival [data-service-booking]:focus-visible { outline:2px solid var(--brass);outline-offset:3px; }
.arrival .lfx-badges {margin-top:6px}
.lfx-future-marks .lfx-future-time {display:table; white-space:nowrap; padding:1px 3px; border-radius:4px; background:var(--panel);color:var(--ink);font:700 10px/13px Inter,sans-serif;}
.lfx-future-marks .lfx-marks {margin-top:2px}
"""

DATA = open(os.path.join(BASE, 'module', 'data.js')).read()
SERVICE = open(os.path.join(BASE, 'module', 'service.js')).read()
EDITOR = open(os.path.join(BASE, 'module', 'plan-editor.js')).read() + open(os.path.join(BASE, 'module', 'editor.js')).read()
MODES = open(os.path.join(BASE, 'module', 'modes.js')).read()
INIT = open(os.path.join(BASE, 'module', 'init.js')).read()
TABLET = open(os.path.join(BASE, 'module', 'tablet.js')).read()
FINAL = (Path(BASE) / 'module' / 'final.js').read_text(encoding='utf-8')
css += (ROOT / 'ui/live-floor/lf-final.css').read_text(encoding='utf-8')
css += (ROOT / 'ui/live-floor/lf-shell.css').read_text(encoding='utf-8')
# Le champ historique est déplacé dans la barre plein écran ; garder un seul focus
# visible, porté par la forme arrondie du composant et non par son input.
css += """
#lfServiceToolbar .search input:focus-visible { outline: none; }
#lfServiceToolbar .search:focus-within { border-color: var(--rec); box-shadow: inset 0 0 0 2px var(--rec); }
"""
s = s.replace("/*@@DATA@@*/", DATA + "\n" + SERVICE).replace("/*@@EDITOR@@*/", EDITOR).replace("/*@@MODES@@*/", MODES).replace("/*@@INIT@@*/", TABLET + "\n" + (Path(BASE) / "module" / "rank-dialog.js").read_text() + "\n" + FINAL + "\n" + INIT)

import json
from pathlib import Path
import sys
version = '2027.5-lf19'
out = f"/* RestoManager · Live Floor — v{version}. Generated by scripts/live-floor/build.py. */\n"
out += """import {toolbarHTML,toolbarLayout,searchFloor} from './ui/live-floor/lf-toolbar.mjs?v=rm05b-lf382-lf454ux1';
import {expectedPanelHTML,splitArrivals} from './ui/live-floor/lf-expected-panel.mjs?v=rm05b-lf382-lffiche1';
import {createPassageFlow,passageSheetHTML} from './ui/live-floor/lf-passage.mjs?v=rm05b-lf382-rm384r2-lf405-claim1';
import {createMentionsStore} from './ui/live-floor/lf-guest-mentions.mjs?v=rm05b-lf382-mentions2';
import {badgesHTML,bindMentionsFieldset,mentionsFieldsetHTML,planMarksHTML,readMentionsFieldset} from './ui/live-floor/lf-guest-mentions-ui.mjs?v=rm05b-lf382';
import {lfxIcon} from './ui/live-floor/lf-icons.mjs?v=rm05b-lf382';
"""
out += (Path(BASE) / 'module' / 'persistence.mjs').read_text(encoding='utf-8') + "\n"
out += (Path(BASE) / "module" / "ranks.mjs").read_text(encoding="utf-8") + "\n"
out += f"export const LIVE_FLOOR_VERSION = {json.dumps(version)};\n"
out += "export function mountLiveFloor(bridge) {\nconst LF_CSS = " + json.dumps(css) + ";\nconst LF_HTML = " + json.dumps(html) + ";\nconst LF_MARK = " + json.dumps(MARK) + ";\n" + s.strip().lstrip('{') + "\n}\n"
target = Path(BASE).parent.parent / 'rm-livefloor.js'
if '--check' in sys.argv:
    if target.read_text(encoding='utf-8') != out:
        raise SystemExit('rm-livefloor.js does not match the sources')
else:
    target.write_text(out, encoding='utf-8')

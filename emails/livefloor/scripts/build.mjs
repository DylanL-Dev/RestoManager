// Compiles every template with its fictional sample data into dist/ and writes the local gallery.
// Nothing is sent. Asset links are relative (local preview); production passes an https assetBase.
import { writeFile, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { TEMPLATES, CATEGORIES, CATEGORY_LABEL, render, LEGAL_STATUS } from '../src/index.mjs';
import { esc } from '../src/escape.mjs';
import { color } from '../src/tokens.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
await rm(dist, { recursive: true, force: true });
for (const d of ['html', 'text', 'mjml']) await mkdir(join(dist, d), { recursive: true });

const meta = [];
for (const tpl of TEMPLATES) {
  const r = render(tpl.id, tpl.sample, { assetBase: '../../assets' });
  await writeFile(join(dist, 'html', `${tpl.id}.html`), r.html);
  await writeFile(join(dist, 'text', `${tpl.id}.txt`), r.text);
  await writeFile(join(dist, 'mjml', `${tpl.id}.mjml`), r.mjml);
  meta.push({ id: tpl.id, label: tpl.label, category: tpl.category, kind: r.kind, priority: tpl.priority ?? null, subject: r.subject, preheader: r.preheader, sender: r.sender, headers: r.headers, htmlBytes: Buffer.byteLength(r.html), variables: Object.fromEntries(Object.entries(tpl.vars).map(([k, s]) => [k, s.optional ? `${s.kind}?` : s.kind])) });
}
await writeFile(join(dist, 'templates.json'), JSON.stringify(meta, null, 2) + '\n');

const card = (m) => `<article class="tpl" id="${m.id}">
<header><span class="cat">${esc(CATEGORY_LABEL[m.category])} · ${m.kind === 'commercial' ? 'commercial' : 'transactionnel'}</span>${m.priority ? `<span class="prio">Priorité ${m.priority}</span>` : ''}<h3>${esc(m.label)}</h3>
<dl><dt>Objet</dt><dd>${esc(m.subject)}</dd><dt>Aperçu</dt><dd>${esc(m.preheader)}</dd><dt>Expéditeur</dt><dd><code>${esc(m.sender)}</code></dd></dl>
<p class="links"><a href="html/${m.id}.html">HTML</a> · <a href="text/${m.id}.txt">Texte</a> · <a href="mjml/${m.id}.mjml">MJML</a> · ${(m.htmlBytes / 1024).toFixed(1)} Ko</p></header>
<div class="frames"><iframe title="${esc(m.label)} — ordinateur" src="html/${m.id}.html" width="680" height="900" loading="lazy"></iframe><iframe class="m" title="${esc(m.label)} — mobile" src="html/${m.id}.html" width="375" height="900" loading="lazy"></iframe></div>
</article>`;

const priority = meta.filter((m) => m.priority).sort((a, b) => a.priority - b.priority);
const gallery = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Galerie e-mails LiveFloor — LF-EMAIL-DESIGN-01</title>
<style>
:root{color-scheme:light}body{margin:0;font:15px/1.5 Inter,'Segoe UI',Arial,sans-serif;background:${color.cloth};color:${color.ink}}
.top{background:${color.deep};color:#fff;padding:28px 32px}.top h1{margin:0;font-size:26px}.top p{margin:6px 0 0;color:${color.mint}}
.warn{background:${color.warnBg};color:${color.warnText};padding:12px 32px;font-weight:600}
main{padding:24px 32px}h2{color:${color.forest};margin:32px 0 12px}
.tpl{background:#fff;border:1px solid ${color.line};border-radius:18px;padding:20px;margin:0 0 24px}
.tpl h3{margin:4px 0 10px;color:${color.forest}}.cat{font-size:12px;font-weight:700;text-transform:uppercase;color:${color.emerald}}
.prio{margin-left:10px;font-size:12px;font-weight:700;background:${color.mintSoft};color:${color.forest};padding:2px 8px;border-radius:8px}
dl{display:grid;grid-template-columns:110px 1fr;gap:2px 10px;margin:0;font-size:14px}dt{color:${color.muted}}dd{margin:0}
.links a{color:${color.emerald};font-weight:700}
.frames{display:flex;gap:16px;flex-wrap:wrap;margin-top:12px}iframe{border:1px solid ${color.line};border-radius:12px;background:#fff}
nav a{color:${color.emerald};margin-right:12px}
</style></head><body>
<div class="top"><h1>Bibliothèque d’e-mails LiveFloor</h1><p>LF-EMAIL-DESIGN-01 · ${meta.length} modèles · contenus fictifs · aucun envoi</p></div>
<div class="warn">Maquettes en attente de validation graphique (Dylan). Liens juridiques ${esc(LEGAL_STATUS)}. Les liens pointent vers exemple.invalid.</div>
<main>
<nav>${priority.map((m) => `<a href="#${m.id}">${esc(m.label)}</a>`).join('')}</nav>
<h2>Priorité : cinq modèles</h2>${priority.map(card).join('\n')}
${CATEGORIES.map((cat) => `<h2>${esc(CATEGORY_LABEL[cat] === 'LiveFloor' ? 'Commercial' : CATEGORY_LABEL[cat])}</h2>${meta.filter((m) => m.category === cat && !m.priority).map(card).join('\n')}`).join('\n')}
</main></body></html>`;
await writeFile(join(dist, 'index.html'), gallery);
console.log(`${meta.length} templates compiled to dist/ (largest HTML: ${Math.max(...meta.map((m) => m.htmlBytes))} bytes)`);

// LF-EMAIL-DESIGN-01 — isolated tests: no network, no sending, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEMPLATES, render, getTemplate, resolveSender, SENDERS, TemplateDataError } from '../src/index.mjs';
import { color } from '../src/tokens.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://cdn.exemple.invalid/livefloor-email';
const R = (id, patch = {}) => render(id, { ...getTemplate(id).sample, ...patch }, { assetBase: BASE });
const all = TEMPLATES.map((t) => [t, R(t.id)]);
const imgs = (html) => [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

test('17 templates grouped in 4 categories, 5 prioritised', () => {
  assert.equal(TEMPLATES.length, 17);
  assert.equal(new Set(TEMPLATES.map((t) => t.id)).size, 17);
  const count = (c) => TEMPLATES.filter((t) => t.category === c).length;
  assert.deepEqual([count('commercial'), count('account'), count('reservation'), count('support')], [5, 5, 4, 3]);
  assert.deepEqual(TEMPLATES.filter((t) => t.priority).sort((a, b) => a.priority - b.priority).map((t) => t.id),
    ['commercial-bienvenue', 'reservation-confirmation', 'compte-activation', 'commercial-invitation-pilote', 'assistance-reponse-signalement']);
});

test('every template compiles to valid, light, script-free HTML', () => {
  for (const [t, r] of all) {
    assert.match(r.html, /<html[^>]*lang="fr"/, t.id);
    assert.match(r.html, /<title>[^<]+<\/title>/, t.id);
    assert.ok(r.html.includes(r.preheader.slice(0, 20).replace(/'/g, '&#39;')) || r.html.includes('display:none'), `${t.id} preheader`);
    assert.ok(Buffer.byteLength(r.html) < 102 * 1024, `${t.id} must stay under Gmail clipping (102 KB)`);
    assert.doesNotMatch(r.html, /<script|<form|<iframe|<object|<embed|javascript:/i, t.id);
    assert.doesNotMatch(r.html, /\son[a-z]+\s*=/i, `${t.id} has an inline event handler`);
    assert.doesNotMatch(r.html, /fonts\.googleapis|@import|url\(http/i, `${t.id} loads a remote resource`);
    assert.match(r.html, /prefers-color-scheme:\s*dark/, `${t.id} dark mode`);
    assert.match(r.html, /name="color-scheme" content="light dark"/, t.id);
    assert.match(r.html, /max-width:480px/, `${t.id} mobile rules`);
  }
});

test('no tracking pixel: every image is a known asset, sized and with alt', () => {
  for (const [t, r] of all) {
    for (const tag of imgs(r.html)) {
      assert.match(tag, /\salt="[^"]*"/, `${t.id} img without alt`);
      const src = tag.match(/src="([^"]+)"/)[1];
      assert.ok(src.startsWith(BASE + '/'), `${t.id} unexpected image source ${src}`);
      const w = +tag.match(/width="(\d+)"/)[1], h = +tag.match(/height="(\d+)"/)[1];
      assert.ok(w >= 16 && h >= 16, `${t.id} image too small to be visible (pixel?)`);
    }
    for (const h of hrefs(r.html)) assert.ok(/^(https:|tel:)/.test(h), `${t.id} link ${h}`);
    assert.doesNotMatch(r.html, /utm_|[?&](uid|track|open)=/i, `${t.id} tracking parameter`);
  }
});

test('restaurant logo is optional, has the restaurant name as alt, and must be https', () => {
  const r = R('reservation-confirmation', { restaurantLogoUrl: `${BASE}/demo-logo.png` });
  assert.match(r.html, /<img[^>]+alt="La Table des Halles"/);
  assert.throws(() => R('reservation-confirmation', { restaurantLogoUrl: 'http://exemple.invalid/l.png' }), TemplateDataError);
});

test('brand and establishment stay readable with images blocked (text, not image)', () => {
  assert.match(R('commercial-bienvenue').html, />LiveFloor<\/td>/);
  const res = R('reservation-confirmation').html;
  assert.match(res, />La Table des Halles<\/p>/);
  assert.match(res, />TH<\/td>/, 'initials monogram rendered as text');
  assert.match(res, /Propulsé par LiveFloor/);
});

test('plain-text alternative carries the essential content and every action link', () => {
  for (const [t, r] of all) {
    assert.ok(r.text.length > 200, t.id);
    assert.doesNotMatch(r.text, /<[a-z][^>]*>/i, `${t.id} text contains HTML`);
    for (const h of hrefs(r.html)) {
      const v = h.startsWith('tel:') ? h.slice(4) : h;
      assert.ok(r.text.includes(v) || h.startsWith('tel:'), `${t.id} text misses ${h}`);
    }
    assert.ok(r.text.includes('Mentions légales'), t.id);
  }
});

test('commercial vs transactional: unsubscribe only and always on commercial', () => {
  for (const [t, r] of all) {
    if (t.category === 'commercial') {
      assert.equal(r.kind, 'commercial');
      assert.match(r.html, /Se désabonner/);
      assert.match(r.text, /Se désabonner : https:/);
      assert.equal(r.headers['List-Unsubscribe'], `<${t.sample.unsubscribeUrl}>`);
      assert.equal(r.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
      const { unsubscribeUrl, ...rest } = t.sample;
      assert.throws(() => render(t.id, rest, { assetBase: BASE }), /unsubscribeUrl is required/);
    } else {
      assert.equal(r.kind, 'transactional', t.id);
      assert.doesNotMatch(r.html, /désabonner/i, t.id);
      assert.deepEqual(r.headers, {}, t.id);
      assert.match(r.html, /aucune publicité/, t.id);
    }
    for (const k of ['legalNoticeUrl', 'privacyUrl', 'termsUrl']) assert.ok(hrefs(r.html).includes(t.sample[k]), `${t.id} ${k}`);
  }
});

test('dynamic values are escaped everywhere (HTML, attributes, subject)', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const r = R('reservation-confirmation', { restaurantName: evil, guestFirstName: '<b>Al</b>' });
  assert.ok(!r.html.includes('<img src=x'), 'raw tag leaked');
  assert.ok(r.html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'));
  assert.ok(r.html.includes('&lt;b&gt;Al&lt;/b&gt;'));
  const s = R('commercial-invitation-pilote', { restaurantName: 'A\r\nBcc: x' });
  assert.doesNotMatch(s.subject, /[\r\n]/);
});

test('typed variables reject bad data', () => {
  const bad = (id, patch, re) => assert.throws(() => R(id, patch), (e) => e instanceof TemplateDataError && re.test(e.message));
  bad('reservation-confirmation', { covers: 0 }, /covers must be >= 1/);
  bad('reservation-confirmation', { covers: '4' }, /covers must be an integer/);
  bad('reservation-confirmation', { date: '2027-02-30' }, /date is not a real date/);
  bad('reservation-confirmation', { time: '25:00' }, /time must be HH:MM/);
  bad('reservation-confirmation', { actions: [{ type: 'pay', url: `${BASE}/x` }] }, /type must be one of/);
  bad('reservation-confirmation', { actions: [{ type: 'view', url: 'javascript:alert(1)' }] }, /must use https/);
  bad('reservation-confirmation', { unknownField: 1 }, /unknownField is not a declared variable/);
  bad('compte-activation', { activationUrl: 'http://exemple.invalid/a' }, /must use https/);
  bad('compte-activation', { activationUrl: 'https://user:pw@exemple.invalid/a' }, /credentials/);
  bad('compte-invitation-collaborateur', { roleLabel: 'Propriétaire' }, /must be one of/);
  bad('commercial-bienvenue', { firstName: 'camille@exemple.invalid' }, /must not contain an email address/);
  bad('reservation-confirmation', { restaurantPhone: 'appelez-nous' }, /phone/);
  assert.throws(() => render('reservation-confirmation', getTemplate('reservation-confirmation').sample, {}), /assetBase/);
});

test('senders are configuration variables only, never a default address', () => {
  for (const s of Object.values(SENDERS)) assert.ok(!JSON.stringify(s).includes('@'));
  assert.throws(() => resolveSender('reservation', {}), /LF_EMAIL_FROM_RESERVATION is missing/);
  const s = resolveSender('reservation', { LF_EMAIL_FROM_RESERVATION: 'reservations@exemple.invalid' }, { restaurant: 'Chez "Lou"\r\n' });
  assert.equal(s.from, '"Chez Lou via LiveFloor" <reservations@exemple.invalid>');
  assert.equal(resolveSender('commercial', { LF_EMAIL_FROM_COMMERCIAL: 'a@exemple.invalid' }).kind, 'commercial');
});

test('samples are fictional: only exemple.invalid links, no email address in sources or build', async () => {
  for (const t of TEMPLATES) for (const h of hrefs(R(t.id).html)) if (h.startsWith('https:')) assert.match(h, /^https:\/\/(cdn\.)?exemple\.invalid\//, `${t.id} ${h}`);
  const files = [];
  const walk = async (d) => { for (const e of await readdir(d, { withFileTypes: true })) { if (['node_modules', 'test', 'package-lock.json'].includes(e.name)) continue; const p = join(d, e.name); if (e.isDirectory()) await walk(p); else if (/\.(mjs|html|txt|mjml|json|md)$/.test(e.name)) files.push(p); } };
  await walk(root);
  for (const f of files) assert.doesNotMatch(await readFile(f, 'utf8'), /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/, `${f} contains an email address`);
});

// WCAG 2.1 relative luminance contrast.
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('colour pairs meet WCAG AA contrast (4.5:1) in light and dark modes', () => {
  const pairs = [
    ['ink/white', color.ink, color.white], ['forest/white', color.forest, color.white], ['muted/white', color.muted, color.white],
    ['muted/cloth', color.muted, color.cloth], ['ink/cloth', color.ink, color.cloth], ['emerald link/white', color.emerald, color.white],
    ['white/emerald button', color.white, color.emerald], ['white/deep header', color.white, color.deep], ['mint/deep header', color.mint, color.deep],
    ['info text', color.infoText, color.infoBg], ['warning text', color.warnText, color.warnBg], ['danger text', color.dangerText, color.dangerBg],
    ['dark text', color.nightText, color.nightCard], ['dark muted', color.nightMuted, color.nightCard], ['dark link', color.mint, color.nightCard],
    ['dark panel text', color.nightText, color.nightPanel], ['dark panel muted', color.nightMuted, color.nightPanel], ['dark footer', color.nightMuted, color.night],
    ['dark secondary button', color.mint, color.nightCard], ['dark warn', '#ffe1a3', '#3a2c0b'], ['dark danger', '#ffd0d0', '#3d1717'],
  ];
  for (const [name, fg, bg] of pairs) assert.ok(ratio(fg, bg) >= 4.5, `${name}: ${ratio(fg, bg).toFixed(2)}`);
});

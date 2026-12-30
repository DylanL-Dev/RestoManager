/* LF-EMAIL-02 — compile la coquille des e-mails de réservation à partir de la bibliothèque #403 (LF-EMAIL-DESIGN-01).
 * MJML ne tourne qu'ici : la fonction Edge ne reçoit que du HTML figé, avec des champs {{x}} et des parties facultatives.
 * Usage : node scripts/email/build-reservation-shell.mjs <dossier emails/livefloor> [--check] */
import {readFile, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), out = path.join(root, 'supabase/functions/_shared/lf-reservation-shell.mjs');
const library = path.resolve(process.argv[2] || path.join(root, 'emails/livefloor')), check = process.argv.includes('--check');
const from = file => import(pathToFileURL(path.join(library, 'src', file)).href), require = createRequire(path.join(library, 'package.json'));
const {toMjml} = await from('layout.mjs'), {RESERVATION_ACTIONS} = await from('common.mjs'), mjml2html = (m => m.default || m)(require('mjml'));

const f = name => `{{${name}}}`, ASSETS = 'https://lf-assets.invalid', act = name => ({...RESERVATION_ACTIONS[name], url: f(name === 'call' ? 'tel' : name + 'Url')});
const source = toMjml({
  kind: 'transactional', headerLabel: 'Réservation', establishment: {name: f('restaurant')}, reason: f('reason'), subject: f('subject'), preheader: f('preheader'),
  common: {legalNoticeUrl: f('legalUrl'), privacyUrl: f('privacyUrl'), termsUrl: f('termsUrl')},
  hero: {icon: 'bell', eyebrow: f('eyebrow'), title: f('title'), intro: f('intro')},
  blocks: [
    {type: 'details', title: f('detailsTitle'), rows: [{icon: 'calendar-days', label: 'Date', value: f('date')}, {icon: 'clock-3', label: 'Heure', value: f('time')}, {icon: 'users', label: 'Couverts', value: f('covers')}, {icon: 'file-text', label: 'Référence', value: f('reference')}]},
    {type: 'notice', tone: 'info', title: f('noticeTitle'), text: f('notice')},
    {type: 'actions', title: 'Vos actions', items: ['view', 'modify', 'cancel', 'call'].map(act)},
    {type: 'contact', title: 'L’établissement', address: f('address'), phone: {text: f('phone'), tel: f('tel')}},
    {type: 'p', muted: true, text: 'Ces liens sont personnels : ne les partagez pas. Aucun compte n’est nécessaire.'}
  ]
}, {assetBase: ASSETS});
const compiled = mjml2html(source, {validationLevel: 'strict', keepComments: false, minify: false});
if (compiled.errors?.length) throw Error(compiled.errors.map(e => e.formattedMessage).join('\n'));
let html = compiled.html.replace(/\s*\n\s*/g, '\n');

const once = (text, needle) => { const at = text.indexOf(needle); if (at < 0 || text.indexOf(needle, at + 1) >= 0) throw Error('Repère absent ou multiple : ' + needle); return at; };
const swap = (needle, value) => { once(html, needle); html = html.replace(needle, () => value); };
/** Entoure la balise `tag` qui contient `needle` et commence par `open` : la partie devient facultative. */
function optional(name, needle, open, tag) {
  const start = html.lastIndexOf(open, once(html, needle)); if (start < 0) throw Error('Début introuvable : ' + name);
  const re = new RegExp(`<${tag}\\b|</${tag}>`, 'g'); re.lastIndex = start; let depth = 0, end = -1;
  for (let m; (m = re.exec(html));) { depth += m[0][1] === '/' ? -1 : 1; if (!depth) { end = re.lastIndex; break; } }
  if (end < once(html, needle)) throw Error('Fin incohérente : ' + name);
  html = html.slice(0, start) + `<!--lf:${name}-->` + html.slice(start, end) + `<!--/lf:${name}-->` + html.slice(end);
}
swap('>{</td>', '>{{initials}}</td>'); swap(ASSETS + '/icons/bell.png', '{{asset}}/icons/{{heroIcon}}.png'); html = html.replaceAll(ASSETS, '{{asset}}');
optional('detailsTitle', '{{detailsTitle}}', '<p class="lf-h"', 'p');
optional('modify', '{{modifyUrl}}', '<tr><td class="lf-line"', 'tr'); optional('cancel', '{{cancelUrl}}', '<tr><td class="lf-line"', 'tr');
optional('call', 'Appeler l’établissement', '<tr><td class="lf-line"', 'tr');
optional('address', '{{address}}', '<tr><td width="30" valign="top"', 'tr'); optional('phone', '{{phone}}', '<tr><td width="30" valign="top"', 'tr');
// Lignes entières (une ligne MJML = un <tr> qui porte un <td align="left">).
const row = '<tr>\n<td\nalign="left"';
optional('notice', '{{notice}}', row, 'tr'); optional('contact', '>L’établissement</p>', row, 'tr');

const body = `/* Fichier généré par scripts/email/build-reservation-shell.mjs — ne pas modifier à la main.\n * Source : bibliothèque LF-EMAIL-DESIGN-01 (#403), modèles approuvés le 28/12/2026. */\nexport const SHELL = ${JSON.stringify(html)};\n`;
if (check) { if (await readFile(out, 'utf8') !== body) throw Error('Coquille différente de la bibliothèque : relancer la génération.'); console.log('Coquille à jour'); }
else { await writeFile(out, body); console.log(Buffer.byteLength(body) + ' octets, champs : ' + [...new Set(html.match(/\{\{\w+\}\}/g))].join(' ')); }

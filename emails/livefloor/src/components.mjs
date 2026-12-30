// Reusable email components. Each block type has two renderers that share the same content:
// mjml(block, ctx) for the HTML version and text(block) for the plain-text alternative.
// Blocks carry plain text only; every value is escaped here, so templates never write HTML.
import { color as c, font, layout } from './tokens.mjs';
import { esc, attr } from './escape.mjs';

export const ICONS = Object.freeze([
  'calendar-days', 'clock-3', 'users', 'map-pin', 'phone', 'circle-check', 'circle-x', 'pencil',
  'bell', 'key-round', 'lock-keyhole', 'shield-check', 'shield', 'mail', 'user-plus', 'sparkles',
  'life-buoy', 'inbox', 'bug', 'monitor', 'layout-dashboard', 'zap', 'star', 'store', 'flag',
  'clipboard-check', 'send', 'log-in', 'info', 'triangle-exclamation-point', 'chef-hat', 'utensils',
  'link-2', 'external-link', 'refresh-cw', 'file-text', 'table-2', 'alarm-clock', 'check-check',
]);

// Inline rich text: a string, or an array of strings and { b: 'bold part' } segments.
export const inline = (t) => (Array.isArray(t) ? t.map((s) => (typeof s === 'string' ? esc(s) : `<strong>${esc(s.b)}</strong>`)).join('') : esc(t));
export const plain = (t) => (Array.isArray(t) ? t.map((s) => (typeof s === 'string' ? s : s.b)).join('') : String(t ?? ''));

export const iconUrl = (ctx, name) => {
  if (!ICONS.includes(name)) throw new Error(`Unknown email icon "${name}"`);
  return `${ctx.assetBase}/icons/${name}.png`;
};
// Decorative icon: empty alt so a blocked image leaves no noise; the tile colour keeps the layout.
export const icon = (ctx, name, size = 20) =>
  `<img src="${attr(iconUrl(ctx, name))}" width="${size}" height="${size}" alt="" style="display:block;width:${size}px;height:${size}px;border:0;outline:none" />`;

const P = `margin:0;font-family:${font.body};font-size:16px;line-height:1.6;color:${c.ink}`;
const text = (inner, pad = '0 0 18px') => `<mj-text padding="${pad}">${inner}</mj-text>`;

const tones = {
  info: { bg: c.infoBg, fg: c.infoText, line: c.emerald, icon: 'info', cls: 'lf-tone-info' },
  success: { bg: c.infoBg, fg: c.infoText, line: c.emerald, icon: 'circle-check', cls: 'lf-tone-info' },
  warning: { bg: c.warnBg, fg: c.warnText, line: c.warnLine, icon: 'triangle-exclamation-point', cls: 'lf-tone-warn' },
  danger: { bg: c.dangerBg, fg: c.dangerText, line: c.dangerLine, icon: 'shield', cls: 'lf-tone-danger' },
};

const panel = (inner, cls = 'lf-panel', bg = c.cloth, border = c.line) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${cls}" style="width:100%;border-collapse:separate;background:${bg};border:1px solid ${border};border-radius:${layout.panelRadius}px"><tr><td style="padding:18px 20px">${inner}</td></tr></table>`;

export const blocks = {
  heading: {
    mjml: (b) => text(`<h2 class="lf-h" style="margin:6px 0 0;font-family:${font.heading};font-size:19px;line-height:1.35;font-weight:800;color:${c.forest}">${inline(b.text)}</h2>`, '0 0 12px'),
    text: (b) => `${plain(b.text).toUpperCase()}`,
  },
  p: {
    mjml: (b) => text(`<p class="${b.muted ? 'lf-mute' : 'lf-p'}" style="${P};${b.muted ? `font-size:14px;color:${c.muted}` : ''}">${inline(b.text)}</p>`),
    text: (b) => plain(b.text),
  },
  button: {
    mjml: (b) => {
      const primary = b.variant !== 'secondary';
      return `<mj-button href="${attr(b.url)}" css-class="${primary ? 'lf-btn' : 'lf-btn lf-btn2'}" align="left" padding="4px 0 22px" inner-padding="14px 26px" border-radius="${layout.buttonRadius}px" font-size="16px" font-weight="700" line-height="20px" font-family="${attr(font.body)}" background-color="${primary ? c.emerald : c.white}" color="${primary ? c.white : c.emerald}" border="${primary ? `1px solid ${c.emerald}` : `2px solid ${c.emerald}`}">${esc(b.label)}</mj-button>`;
    },
    text: (b) => `${b.label} : ${b.url}`,
  },
  fallback: {
    mjml: (b) => text(`<p class="lf-mute" style="${P};font-size:13px;color:${c.muted}">Le bouton ne s’affiche pas ? Copiez ce lien dans votre navigateur :<br /><a class="lf-link" href="${attr(b.url)}" style="color:${c.emerald};word-break:break-all">${esc(b.url)}</a></p>`),
    text: () => null,
  },
  details: {
    mjml: (b, ctx) => {
      const rows = b.rows.map((r, i) => `<tr><td width="34" valign="top" style="padding:${i ? '12px' : '0'} 0 0;width:34px">${icon(ctx, r.icon)}</td><td valign="top" style="padding:${i ? '12px' : '0'} 0 0"><p class="lf-mute" style="margin:0;font-family:${font.body};font-size:13px;line-height:1.4;color:${c.muted}">${esc(r.label)}</p><p class="lf-v" style="margin:2px 0 0;font-family:${font.body};font-size:16px;line-height:1.45;font-weight:700;color:${c.ink}">${esc(r.value)}</p></td></tr>`).join('');
      const title = b.title ? `<p class="lf-h" style="margin:0 0 14px;font-family:${font.heading};font-size:15px;font-weight:800;color:${c.forest}">${esc(b.title)}</p>` : '';
      return text(panel(`${title}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`), '0 0 22px');
    },
    text: (b) => [b.title, ...b.rows.map((r) => `- ${r.label} : ${r.value}`)].filter(Boolean).join('\n'),
  },
  features: {
    mjml: (b, ctx) => text(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${b.items.map((it) => `<tr><td width="52" valign="top" style="padding:0 0 16px;width:52px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" class="lf-tile" style="background:${c.mintSoft};border-radius:12px"><tr><td width="40" height="40" align="center" valign="middle" style="width:40px;height:40px">${icon(ctx, it.icon, 22)}</td></tr></table></td><td valign="top" style="padding:0 0 16px"><p class="lf-h" style="margin:0;font-family:${font.heading};font-size:16px;line-height:1.4;font-weight:800;color:${c.forest}">${esc(it.title)}</p><p class="lf-p" style="${P};font-size:15px;margin-top:2px">${inline(it.text)}</p></td></tr>`).join('')}</table>`, '0 0 6px'),
    text: (b) => b.items.map((it) => `* ${it.title} — ${plain(it.text)}`).join('\n'),
  },
  steps: {
    mjml: (b) => text(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${b.items.map((s, i) => `<tr><td width="40" valign="top" style="padding:0 0 12px;width:40px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="background:${c.emerald};border-radius:14px"><tr><td width="28" height="28" align="center" valign="middle" style="width:28px;height:28px;font-family:${font.body};font-size:14px;font-weight:800;color:${c.white}">${i + 1}</td></tr></table></td><td valign="top" style="padding:3px 0 12px"><p class="lf-p" style="${P};font-size:15px">${inline(s)}</p></td></tr>`).join('')}</table>`, '0 0 10px'),
    text: (b) => b.items.map((s, i) => `${i + 1}. ${plain(s)}`).join('\n'),
  },
  notice: {
    mjml: (b, ctx) => {
      const tn = tones[b.tone] || tones.info;
      return text(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${tn.cls}" style="width:100%;border-collapse:separate;background:${tn.bg};border-left:4px solid ${tn.line};border-radius:12px"><tr><td width="38" valign="top" style="padding:16px 0 16px 16px;width:22px">${icon(ctx, b.icon || tn.icon)}</td><td valign="top" style="padding:16px 18px 16px 10px"><p class="lf-tone-t" style="margin:0;font-family:${font.body};font-size:15px;line-height:1.55;color:${tn.fg}">${b.title ? `<strong>${esc(b.title)}</strong><br />` : ''}${inline(b.text)}</p></td></tr></table>`, '0 0 22px');
    },
    text: (b) => `[${b.title || 'À noter'}] ${plain(b.text)}`,
  },
  quote: {
    mjml: (b) => text(panel(`<p class="lf-mute" style="margin:0 0 6px;font-family:${font.body};font-size:13px;color:${c.muted}">${esc(b.label)}</p><p class="lf-p" style="${P};font-size:15px;font-style:italic">« ${esc(b.text)} »</p>`), '0 0 22px'),
    text: (b) => `${b.label} : « ${b.text} »`,
  },
  actions: {
    mjml: (b, ctx) => text(`<p class="lf-h" style="margin:0 0 10px;font-family:${font.heading};font-size:15px;font-weight:800;color:${c.forest}">${esc(b.title)}</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${b.items.map((a) => `<tr><td class="lf-line" style="padding:11px 0;border-top:1px solid ${c.line}"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="30" valign="middle" style="width:30px">${icon(ctx, a.icon)}</td><td valign="middle"><a class="lf-link" href="${attr(a.url)}" style="font-family:${font.body};font-size:16px;font-weight:700;color:${c.emerald};text-decoration:none">${esc(a.label)}</a></td></tr></table></td></tr>`).join('')}</table>`, '0 0 22px'),
    text: (b) => [b.title, ...b.items.map((a) => `- ${a.label} : ${a.url.replace(/^tel:/, '')}`)].join('\n'),
  },
  contact: {
    mjml: (b, ctx) => {
      const rows = [];
      if (b.address) rows.push(`<tr><td width="30" valign="top" style="padding:0 0 8px;width:30px">${icon(ctx, 'map-pin', 18)}</td><td class="lf-p" style="padding:0 0 8px;font-family:${font.body};font-size:15px;line-height:1.5;color:${c.ink}">${esc(b.address)}</td></tr>`);
      if (b.phone) rows.push(`<tr><td width="30" valign="top" style="padding:0 0 8px;width:30px">${icon(ctx, 'phone', 18)}</td><td style="padding:0 0 8px;font-family:${font.body};font-size:15px"><a class="lf-link" href="${attr(b.phone.tel)}" style="color:${c.emerald};font-weight:700;text-decoration:none">${esc(b.phone.text)}</a></td></tr>`);
      if (b.website) rows.push(`<tr><td width="30" valign="top" style="width:30px">${icon(ctx, 'external-link', 18)}</td><td style="font-family:${font.body};font-size:15px"><a class="lf-link" href="${attr(b.website)}" style="color:${c.emerald};font-weight:700;text-decoration:none">Site de l’établissement</a></td></tr>`);
      return text(`<p class="lf-h" style="margin:0 0 10px;font-family:${font.heading};font-size:15px;font-weight:800;color:${c.forest}">${esc(b.title)}</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.join('')}</table>`, '6px 0 18px');
    },
    text: (b) => [b.title, b.address, b.phone && `Téléphone : ${b.phone.text}`, b.website && `Site : ${b.website}`].filter(Boolean).join('\n'),
  },
  divider: {
    mjml: () => `<mj-divider css-class="lf-divider" border-width="1px" border-color="${c.line}" padding="6px 0 22px" />`,
    text: () => '—',
  },
};

export function renderBlock(block, ctx, mode) {
  const def = blocks[block.type];
  if (!def) throw new Error(`Unknown email block "${block.type}"`);
  return def[mode](block, ctx);
}

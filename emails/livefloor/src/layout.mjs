// Document layout: header (LiveFloor or establishment), hero, blocks, signature, footer.
import { color as c, font, layout as L, brand } from './tokens.mjs';
import { esc, attr, oneLine } from './escape.mjs';
import { renderBlock, icon, plain } from './components.mjs';
import { KIND } from './senders.mjs';

export const CATEGORY_LABEL = Object.freeze({
  commercial: 'LiveFloor', account: 'Compte et sécurité', reservation: 'Réservation', support: 'Assistance',
});

const DARK_CSS = `
:root{color-scheme:light dark;supported-color-schemes:light dark}
a{text-decoration-thickness:1px}
.lf-btn a{display:block}
@media (prefers-color-scheme: dark){
 body,.lf-body,.lf-bodybg{background:${c.night}!important}
 .lf-card,.lf-card>table{background:${c.nightCard}!important}
 .lf-panel{background:${c.nightPanel}!important;border-color:${c.nightLine}!important}
 .lf-h{color:${c.white}!important}
 .lf-p,.lf-v,.lf-p strong{color:${c.nightText}!important}
 .lf-mute{color:${c.nightMuted}!important}
 .lf-link{color:${c.mint}!important}
 .lf-line{border-color:${c.nightLine}!important}
 .lf-divider p{border-color:${c.nightLine}!important}
 .lf-btn2 td,.lf-btn2 a{background:${c.nightCard}!important;color:${c.mint}!important;border-color:${c.mint}!important}
 .lf-tone-info{background:#0f3a2f!important}
 .lf-tone-warn{background:#3a2c0b!important}
 .lf-tone-danger{background:#3d1717!important}
 .lf-tone-info .lf-tone-t{color:${c.nightText}!important}
 .lf-tone-warn .lf-tone-t{color:#ffe1a3!important}
 .lf-tone-danger .lf-tone-t{color:#ffd0d0!important}
 .lf-foot,.lf-foot p,.lf-foot a{color:${c.nightMuted}!important}
}
[data-ogsc] .lf-h{color:${c.white}!important}
[data-ogsc] .lf-p,[data-ogsc] .lf-v{color:${c.nightText}!important}
[data-ogsc] .lf-mute,[data-ogsc] .lf-foot p,[data-ogsc] .lf-foot a{color:${c.nightMuted}!important}
[data-ogsc] .lf-link{color:${c.mint}!important}
@media only screen and (max-width:480px){
 .lf-card>table>tbody>tr>td{padding-left:${L.padMobile}px!important;padding-right:${L.padMobile}px!important}
 .lf-head>table>tbody>tr>td{padding-left:${L.padMobile}px!important;padding-right:${L.padMobile}px!important}
 .lf-btn table{width:100%!important}
 .lf-h1{font-size:24px!important;line-height:1.25!important}
 .lf-hide-sm{display:none!important}
}`;

function brandHeader(ctx, label) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="34" valign="middle" style="width:34px"><img src="${attr(ctx.assetBase + '/logo-livefloor.png')}" width="30" height="30" alt="" style="display:block;width:30px;height:30px;border:0" /></td>
<td valign="middle" style="padding-left:8px;font-family:${font.heading};font-size:21px;line-height:1;font-weight:800;letter-spacing:-0.4px;color:${c.white}">${esc(brand.name)}</td>
</tr></table></td>
<td align="right" valign="middle" class="lf-hide-sm" style="font-family:${font.body};font-size:13px;font-weight:600;color:${c.mint}">${esc(label)}</td>
</tr></table>`;
}

function establishmentHeader(ctx, est, label) {
  const words = est.name.split(/[\s'’-]+/).filter((w) => w && !/^(l|la|le|les|de|des|du|d|et|au|aux|chez)$/i.test(w));
  const initials = (words.length ? words : [est.name]).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const mark = est.logoUrl
    ? `<img src="${attr(est.logoUrl)}" width="44" height="44" alt="${attr(est.name)}" style="display:block;width:44px;height:44px;border:0;border-radius:12px;background:${c.mint};font-family:${font.body};font-size:12px;color:${c.deep}" />`
    : `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="background:${c.mint};border-radius:12px"><tr><td width="44" height="44" align="center" valign="middle" style="width:44px;height:44px;font-family:${font.heading};font-size:17px;font-weight:800;color:${c.deep}">${esc(initials)}</td></tr></table>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="56" valign="middle" style="width:56px">${mark}</td>
<td valign="middle"><p style="margin:0;font-family:${font.heading};font-size:19px;line-height:1.25;font-weight:800;color:${c.white}">${esc(est.name)}</p><p style="margin:3px 0 0;font-family:${font.body};font-size:13px;font-weight:600;color:${c.mint}">${esc(label)}</p></td>
</tr></table>`;
}

function hero(ctx, h) {
  const tile = h.icon ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="lf-tile" style="background:${c.mintSoft};border-radius:16px;margin:0 0 18px"><tr><td width="52" height="52" align="center" valign="middle" style="width:52px;height:52px">${icon(ctx, h.icon, 28)}</td></tr></table>` : '';
  const eyebrow = h.eyebrow ? `<p class="lf-link" style="margin:0 0 8px;font-family:${font.body};font-size:13px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;color:${c.emerald}">${esc(h.eyebrow)}</p>` : '';
  return `<mj-text padding="0 0 14px">${tile}${eyebrow}<h1 class="lf-h lf-h1" style="margin:0;font-family:${font.heading};font-size:28px;line-height:1.2;font-weight:800;letter-spacing:-0.5px;color:${c.forest}">${esc(h.title)}</h1></mj-text>`
    + (h.intro ? `<mj-text padding="0 0 22px"><p class="lf-p" style="margin:0;font-family:${font.body};font-size:17px;line-height:1.6;color:${c.ink}">${esc(h.intro)}</p></mj-text>` : '');
}

function signature(model) {
  const est = model.establishment;
  const sign = est ? `À bientôt,<br /><strong>L’équipe de ${esc(est.name)}</strong>` : `À très vite,<br /><strong>${esc(model.signedBy || 'L’équipe LiveFloor')}</strong>`;
  const tag = est ? `${esc(brand.poweredBy)} · une solution ${esc(brand.maker)}` : esc(brand.signature);
  return `<mj-text padding="4px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="lf-line" style="border-top:1px solid ${c.line};padding-top:20px"><p class="lf-p" style="margin:0;font-family:${font.body};font-size:15px;line-height:1.6;color:${c.ink}">${sign}</p><p class="lf-mute" style="margin:10px 0 0;font-family:${font.body};font-size:13px;color:${c.muted}">${tag}</p></td></tr></table></mj-text>`;
}

function footer(model) {
  const v = model.common;
  const link = (href, label) => `<a href="${attr(href)}" style="color:${c.muted};text-decoration:underline">${esc(label)}</a>`;
  const legal = [link(v.legalNoticeUrl, 'Mentions légales'), link(v.privacyUrl, 'Confidentialité'), link(v.termsUrl, 'Conditions d’utilisation')].join(' &nbsp;·&nbsp; ');
  const lines = [`<p style="margin:0 0 10px">${esc(model.reason)}</p>`];
  if (model.kind === KIND.commercial) {
    lines.push(`<p style="margin:0 0 10px">${link(v.unsubscribeUrl, 'Se désabonner')}${v.preferencesUrl ? ' &nbsp;·&nbsp; ' + link(v.preferencesUrl, 'Gérer mes préférences') : ''}</p>`);
    lines.push(`<p style="margin:0 0 10px">${esc(brand.maker)} · ${esc(v.companyPostalAddress)}</p>`);
  } else {
    lines.push(`<p style="margin:0 0 10px">Message de service : il ne contient aucune publicité.</p>`);
  }
  lines.push(`<p style="margin:0">${legal}</p>`);
  return `<mj-section css-class="lf-foot" padding="22px ${L.pad}px 30px"><mj-column><mj-text align="center" padding="0" font-size="12px" line-height="1.6" color="${c.muted}">${lines.join('')}</mj-text></mj-column></mj-section>`;
}

export function toMjml(model, ctx) {
  const header = model.establishment ? establishmentHeader(ctx, model.establishment, model.headerLabel) : brandHeader(ctx, model.headerLabel);
  const body = model.blocks.map((b) => renderBlock(b, ctx, 'mjml')).join('\n');
  return `<mjml lang="fr" dir="ltr">
<mj-head>
<mj-title>${esc(oneLine(model.subject))}</mj-title>
<mj-preview>${esc(oneLine(model.preheader))}</mj-preview>
<mj-breakpoint width="480px" />
<mj-attributes>
<mj-all font-family="${attr(font.body)}" />
<mj-text padding="0" font-size="16px" line-height="1.6" color="${c.ink}" />
<mj-section padding="0" />
<mj-column padding="0" />
</mj-attributes>
<mj-raw><meta name="color-scheme" content="light dark" /><meta name="supported-color-schemes" content="light dark" /><meta name="format-detection" content="telephone=no,date=no,address=no,email=no" /></mj-raw>
<mj-style>${DARK_CSS}</mj-style>
</mj-head>
<mj-body width="${L.width}px" background-color="${c.cloth}" css-class="lf-bodybg">
<mj-section padding="24px 0 0"><mj-column><mj-spacer height="1px" /></mj-column></mj-section>
<mj-section css-class="lf-head" background-color="${c.deep}" border-radius="${L.radius}px ${L.radius}px 0 0" padding="20px ${L.pad}px"><mj-column><mj-text padding="0">${header}</mj-text></mj-column></mj-section>
<mj-section css-class="lf-card" background-color="${c.white}" border-radius="0 0 ${L.radius}px ${L.radius}px" padding="${L.pad}px ${L.pad}px 28px"><mj-column>
${hero(ctx, model.hero)}
${body}
${signature(model)}
</mj-column></mj-section>
${footer(model)}
</mj-body>
</mjml>`;
}

export function toText(model) {
  const parts = [];
  parts.push(model.establishment ? `${model.establishment.name} — ${model.headerLabel}` : `${brand.name} — ${model.headerLabel}`);
  parts.push(model.hero.title.toUpperCase());
  if (model.hero.intro) parts.push(model.hero.intro);
  for (const b of model.blocks) { const t = renderBlock(b, null, 'text'); if (t) parts.push(t); }
  const est = model.establishment;
  parts.push(est ? `À bientôt,\nL’équipe de ${est.name}\n${brand.poweredBy} · une solution ${brand.maker}` : `À très vite,\n${model.signedBy || 'L’équipe LiveFloor'}\n${brand.signature}`);
  const v = model.common;
  const foot = ['—', model.reason];
  if (model.kind === KIND.commercial) {
    foot.push(`Se désabonner : ${v.unsubscribeUrl}`);
    if (v.preferencesUrl) foot.push(`Gérer mes préférences : ${v.preferencesUrl}`);
    foot.push(`${brand.maker} · ${v.companyPostalAddress}`);
  } else foot.push('Message de service : il ne contient aucune publicité.');
  foot.push(`Mentions légales : ${v.legalNoticeUrl}`, `Confidentialité : ${v.privacyUrl}`, `Conditions d’utilisation : ${v.termsUrl}`);
  parts.push(foot.join('\n'));
  return parts.map((p) => plain(p)).join('\n\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

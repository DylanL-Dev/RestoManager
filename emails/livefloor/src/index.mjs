// Public API of the LiveFloor email library (LF-EMAIL-DESIGN-01). No sending happens here.
import mjml2html from 'mjml';
import commercial from './templates/commercial.mjs';
import account from './templates/account.mjs';
import reservation from './templates/reservation.mjs';
import support from './templates/support.mjs';
import { validate } from './schema.mjs';
import { toMjml, toText, CATEGORY_LABEL } from './layout.mjs';
import { SENDERS, KIND, resolveSender, senderPreview } from './senders.mjs';
import { oneLine } from './escape.mjs';
import { LEGAL_STATUS } from './common.mjs';

export { validate, TemplateDataError } from './schema.mjs';
export { SENDERS, KIND, resolveSender, senderPreview, LEGAL_STATUS, CATEGORY_LABEL };

export const CATEGORIES = Object.freeze(['commercial', 'account', 'reservation', 'support']);
export const TEMPLATES = Object.freeze([...commercial, ...account, ...reservation, ...support]);
const byId = new Map(TEMPLATES.map((tpl) => [tpl.id, tpl]));
export const getTemplate = (id) => {
  const tpl = byId.get(id);
  if (!tpl) throw new Error(`Unknown email template "${id}"`);
  return tpl;
};

/**
 * Renders a template. `assetBase` is the public https folder holding logo and icons
 * (a relative path is accepted for the local gallery only).
 * Returns { subject, preheader, html, text, mjml, kind, category, headers, sender }.
 */
export function render(id, data, { assetBase } = {}) {
  const tpl = getTemplate(id);
  if (typeof assetBase !== 'string' || !assetBase || /["'<>\s]/.test(assetBase)) throw new Error('assetBase is required');
  const v = validate(id, tpl.vars, data);
  const kind = SENDERS[tpl.category].kind;
  const built = tpl.build(v);
  const model = {
    ...built, kind, common: v,
    subject: oneLine(built.subject).slice(0, 150),
    preheader: oneLine(built.preheader).slice(0, 140),
    headerLabel: CATEGORY_LABEL[tpl.category],
  };
  const source = toMjml(model, { assetBase: assetBase.replace(/\/$/, '') });
  const out = mjml2html(source, { validationLevel: 'strict', keepComments: false, minify: false });
  if (out.errors?.length) throw new Error(`MJML errors in ${id}: ${out.errors.map((e) => e.formattedMessage).join('; ')}`);
  const headers = {};
  if (kind === KIND.commercial) {
    headers['List-Unsubscribe'] = `<${v.unsubscribeUrl}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }
  return {
    id, category: tpl.category, kind, subject: model.subject, preheader: model.preheader,
    html: out.html, text: toText(model), mjml: source, headers,
    sender: senderPreview(tpl.category, { restaurant: v.restaurantName }),
  };
}

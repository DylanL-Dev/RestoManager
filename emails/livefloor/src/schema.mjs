// Typed template variables. Values are validated before rendering; the renderer escapes them.
// A template declares `vars: { name: t.string({ max: 80 }), ... }`; validate() returns clean values
// or throws a TemplateDataError listing every problem (never the raw value, to keep logs clean).
export class TemplateDataError extends Error {
  constructor(template, problems) {
    super(`Invalid data for email template "${template}": ${problems.join('; ')}`);
    this.name = 'TemplateDataError';
    this.problems = problems;
  }
}

const LOCAL_HTTP = new Set(['localhost', '127.0.0.1']);
const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

function checkUrl(value, { allowTel = false } = {}) {
  if (typeof value !== 'string' || value.length > 2000) return 'must be a URL string';
  if (allowTel && /^tel:\+?[0-9]{6,15}$/.test(value)) return null;
  let url;
  try { url = new URL(value); } catch { return 'must be an absolute URL'; }
  if (url.username || url.password) return 'must not embed credentials';
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && LOCAL_HTTP.has(url.hostname)) return null;
  return 'must use https';
}

const base = (kind, opts, check) => ({ kind, optional: !!opts.optional, check });

export const t = {
  string: (opts = {}) => base('string', opts, (v) => {
    if (typeof v !== 'string') return 'must be a string';
    const s = v.trim();
    if (!s) return 'must not be empty';
    if (s.length > (opts.max ?? 120)) return `must be at most ${opts.max ?? 120} characters`;
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)) return 'contains control characters';
    if (!opts.allowEmail && EMAIL_LIKE.test(s)) return 'must not contain an email address';
    return { value: s };
  }),
  url: (opts = {}) => base('url', opts, (v) => checkUrl(v, opts) ?? { value: v }),
  date: (opts = {}) => base('date', opts, (v) => {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'must be YYYY-MM-DD';
    const d = new Date(v + 'T12:00:00Z');
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v) return 'is not a real date';
    return { value: v };
  }),
  time: (opts = {}) => base('time', opts, (v) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? { value: v } : 'must be HH:MM')),
  int: (opts = {}) => base('int', opts, (v) => {
    if (!Number.isInteger(v)) return 'must be an integer';
    if (opts.min != null && v < opts.min) return `must be >= ${opts.min}`;
    if (opts.max != null && v > opts.max) return `must be <= ${opts.max}`;
    return { value: v };
  }),
  oneOf: (values, opts = {}) => base('enum', opts, (v) => (values.includes(v) ? { value: v } : `must be one of ${values.join(', ')}`)),
  phone: (opts = {}) => base('phone', opts, (v) => {
    if (typeof v !== 'string' || !/^\+?[0-9 ().-]{6,25}$/.test(v)) return 'must be a phone number';
    const digits = v.replace(/\(0\)/g, '').replace(/[^0-9]/g, '');
    if (digits.length < 6 || digits.length > 15) return 'must have 6 to 15 digits';
    return { value: v.trim(), tel: 'tel:' + (v.trim().startsWith('+') ? '+' : '') + digits };
  }),
  list: (item, opts = {}) => base('list', opts, (v) => {
    if (!Array.isArray(v)) return 'must be a list';
    if (v.length > (opts.max ?? 8)) return `must have at most ${opts.max ?? 8} items`;
    if (opts.min && v.length < opts.min) return `must have at least ${opts.min} items`;
    const out = [];
    for (const [i, entry] of v.entries()) {
      const r = item.check(entry);
      if (typeof r === 'string') return `item ${i} ${r}`;
      out.push(r.value);
    }
    return { value: out };
  }),
  object: (shape, opts = {}) => base('object', opts, (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return 'must be an object';
    const problems = []; const value = {};
    for (const [k, spec] of Object.entries(shape)) {
      if (v[k] == null || v[k] === '') { if (!spec.optional) problems.push(`${k} is required`); continue; }
      const r = spec.check(v[k]);
      if (typeof r === 'string') problems.push(`${k} ${r}`); else value[k] = r.tel ? { text: r.value, tel: r.tel } : r.value;
    }
    for (const k of Object.keys(v)) if (!(k in shape)) problems.push(`${k} is not allowed`);
    return problems.length ? problems.join(', ') : { value };
  }),
};

export function validate(templateId, vars, data) {
  if (!data || typeof data !== 'object') throw new TemplateDataError(templateId, ['data must be an object']);
  const problems = []; const clean = {};
  for (const [name, spec] of Object.entries(vars)) {
    const raw = data[name];
    if (raw == null || raw === '') { if (!spec.optional) problems.push(`${name} is required`); continue; }
    const r = spec.check(raw);
    if (typeof r === 'string') problems.push(`${name} ${r}`);
    else clean[name] = r.tel ? { text: r.value, tel: r.tel } : r.value;
  }
  for (const name of Object.keys(data)) if (!(name in vars)) problems.push(`${name} is not a declared variable`);
  if (problems.length) throw new TemplateDataError(templateId, problems);
  return clean;
}

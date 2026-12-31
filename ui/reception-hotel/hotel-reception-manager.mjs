// LF366 — Gestion → Mon établissement → Réception de l'hôtel (compte Responsable uniquement).
// Ce module n'accorde rien : chaque opération est décidée par rm-hotel-reception avec la session Supabase du
// Responsable. Sans réponse favorable à `list`, rien ne s'affiche. Aucun PIN ni code n'est gardé ou journalisé.
import { distinctLabels, nameKey } from './hotel-post-names.mjs?v=lf366resp1';
const endpoint = 'https://lykoybacslvmhtzftqsf.supabase.co/functions/v1/rm-hotel-reception';
const origins = new Set(['https://dev.livefloor.fr','https://restomanager-v3-supabase-integration.onrender.com']);
const code64 = /^[a-f0-9]{64}$/, PAIR_MS = 10 * 60000;
const RIGHTS = [['create','Créer'],['edit','Modifier'],['cancel','Annuler']];
const esc = value => String(value ?? '').replace(/[&<>"']/g,c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[c]);
const initials = name => String(name || '?').trim().split(/\s+/).slice(0,2).map(w => [...w][0] ?? '').join('').toUpperCase() || '?';
export const rightsText = rights => !Array.isArray(rights) ? 'Droits non vérifiés'
  : rights.length ? RIGHTS.filter(([id]) => rights.includes(id)).map(([,label]) => label).join(', ') : 'Consultation seule';
/** Page du poste annoncée par le serveur : HTTPS, sans paramètre ni fragment. */
export function pairLink(station, code) {
  try {
    const url = new URL(station);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !code64.test(code)) return null;
    return url.href + '#pair=' + code;
  } catch { return null; }
}

export function hotelReceptionRequest(supabase, userId, { fetcher = (...a) => globalThis.fetch(...a), origin = globalThis.location?.origin } = {}) {
  return async (operation, values = {}) => {
    if (!origins.has(origin)) return { ok:false, state:'absent' };
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session?.user.id !== userId || !data.session.access_token) return { ok:false, state:'expired' };
      const response = await fetcher(endpoint,{ method:'POST', credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
        headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + data.session.access_token },
        body:JSON.stringify({ operation, ...values }), signal:AbortSignal.timeout(6500) });
      if ([400,404].includes(response.status)) return { ok:false, state:'absent' };
      if (response.status === 403) return { ok:false, state:'refused' };
      const body = response.ok ? await response.json() : null;
      return body?.ok === true ? body : { ok:false, state:'unknown' };
    } catch { return { ok:false, state:'unknown' }; }
  };
}
const failure = { expired:'Session expirée. Reconnectez-vous.', refused:'Opération refusée. Vérifiez la liste, puis réessayez.',
  absent:'Cette fonction n’est pas encore ouverte sur le serveur.', unknown:'Pas de réponse du service. Vérifiez la liste avant de recommencer.' };

function qr(doc, value) {
  const make = doc.defaultView?.qrcode;
  if (typeof make !== 'function') return '';
  try {
    const code = make(0,'M'); code.addData(value); code.make();
    const size = code.getModuleCount(); let path = '';
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (code.isDark(r,c)) path += `M${c+4} ${r+4}h1v1h-1z`;
    return `<span class="hrm-qr"><svg viewBox="0 0 ${size+8} ${size+8}" role="img" aria-label="Code QR d’association"><path d="${path}"/></svg></span>`;
  } catch { return ''; }
}

// `listed` : même drapeau que le poste (`restomanager-hotel-post`). Allumé, un serveur sans les deux contrats ferme
// l'association et le dit ; la référence à recopier n'existe que drapeau éteint.
const CLOSED = 'Choix du nom demandé, mais indisponible sur le serveur : aucun poste ne peut être associé ni ouvert. Prévenez le support.';
const NOBODY = '00000000-0000-0000-0000-000000000000';
const sameSet = (a, b) => Array.isArray(a) && a.length === b.length && b.every(x => a.includes(x));
export async function mountHotelReceptionManagement(host, supabase, userId, { listed = false, request = hotelReceptionRequest(supabase,userId), now = Date.now } = {}) {
  let first = await request('list');
  if (!first.ok && first.state === 'unknown' && host.isConnected) { // seule la première lecture est rejouée
    await new Promise(done => setTimeout(done,300));
    first = await request('list');
  }
  if (!first.ok || !host.isConnected) return null;
  const doc = host.ownerDocument, win = doc.defaultView;
  for (const style of ['ui/tokens.css','ui/employee/rm-employee-ui.css','ui/reception-hotel/hotel-reception-manager.css?v=lf366resp1']) {
    const href = new URL(style,win.location.href).href;
    if ([...doc.querySelectorAll('link[rel="stylesheet"]')].some(link => link.href.split('?')[0] === href.split('?')[0])) continue;
    doc.head.append(Object.assign(doc.createElement('link'),{ rel:'stylesheet', href }));
  }
  let state = { profiles:first.profiles, posts:first.posts }, busy = false, ticker = null, panel = null, opener = null, alive = true;
  const rights = new Map(), grants = new Map();
  let listing = null; // null : non lu ; false : contrat absent ; true : disponible

  const group = doc.createElement('details');
  group.className = 'managementGroup'; group.id = 'manageHotelReception';
  group.innerHTML = `<summary class="managementGroupHead"><span class="managementGroupWords"><strong>Réception de l’hôtel</strong><small>Profils personnels, droits, codes PIN et postes</small></span></summary>
    <div class="managementGroupBody rmemp hrm"><p class="hrm-msg" role="status" aria-live="polite"></p><div class="hrm-zones"></div></div>`;
  const dialog = doc.createElement('dialog');
  dialog.className = 'rmemp hrm-panel'; dialog.setAttribute('aria-labelledby','hrm-title');
  const message = group.querySelector('.hrm-msg'), zones = group.querySelector('.hrm-zones');
  group.append(dialog); host.append(group);
  let names = distinctLabels(state.profiles);
  const nameOf = p => names.get(p.id) ?? p.label;
  const say = text => { message.textContent = text ?? ''; };

  const profileRow = p => `<li class="hrm-row"><span class="rmemp-avatar" aria-hidden="true">${esc(initials(p.label))}</span>
    <span class="hrm-id"><b>${esc(nameOf(p))}</b><small>${esc(rights.get(p.id) === undefined ? 'Lecture des droits…' : rights.get(p.id) === false ? 'Droits de réservation non ouverts' : rightsText(rights.get(p.id)))}</small></span>
    <button type="button" class="rmemp-btn" data-open="profile" data-id="${esc(p.id)}">Gérer<span class="hrm-sr"> ${esc(nameOf(p))}</span></button></li>`;
  const postText = p => (p.paired ? 'Associé' : 'En attente d’association') + (listing && grants.has(p.id)
    ? ' · ' + (grants.get(p.id).length ? grants.get(p.id).length + (grants.get(p.id).length > 1 ? ' profils autorisés' : ' profil autorisé') : 'Aucun profil autorisé') : '');
  const postRow = p => `<li class="hrm-row"><span class="rmemp-avatar hrm-post" aria-hidden="true">${p.paired ? '✓' : '…'}</span>
    <span class="hrm-id"><b>${esc(p.label)}</b><small>${esc(postText(p))}</small></span>
    <button type="button" class="rmemp-btn" data-open="post" data-id="${esc(p.id)}">Gérer<span class="hrm-sr"> ${esc(p.label)}</span></button></li>`;
  function draw() {
    const focused = zones.contains(doc.activeElement) ? doc.activeElement.dataset : null;
    zones.innerHTML = `<section aria-labelledby="hrm-people"><header><h3 id="hrm-people">Profils</h3><button type="button" class="rmemp-btn p" data-open="new-profile">Ajouter un salarié</button></header>
        ${state.profiles.length ? `<ul>${state.profiles.map(profileRow).join('')}</ul>` : '<p class="hrm-empty">Ajoutez le premier salarié de la Réception.</p>'}</section>
      <section aria-labelledby="hrm-posts"><header><h3 id="hrm-posts">Postes</h3><button type="button" class="rmemp-btn" data-open="new-post" ${listed && !listing ? 'disabled' : ''}>Associer un poste</button></header>
        ${listed && listing === false ? `<p class="hrm-msg" role="alert">${CLOSED}</p>` : ''}
        ${state.posts.length ? `<ul>${state.posts.map(postRow).join('')}</ul>` : '<p class="hrm-empty">Aucun poste. Associez l’ordinateur ou la tablette de la Réception.</p>'}
        ${!listed && listing === false ? '<p class="hrm-note">Le choix du nom sur le poste n’est pas encore ouvert sur le serveur. Chaque salarié saisit la référence visible dans « Gérer ».</p>' : ''}</section>`;
    if (focused) focusRow(focused.open,focused.id);
  }
  const focusRow = (open, id) => [...zones.querySelectorAll('[data-open]')].find(b => b.dataset.open === open && (b.dataset.id ?? '') === (id ?? ''))?.focus();

  /** Droits et autorisations, quatre lectures à la fois au plus. */
  async function details() {
    const jobs = [...state.profiles.map(p => async () => {
      if (rights.get(p.id) === false) return;
      const reply = await request('booking-rights',{ id:p.id, rights:'read' });
      rights.set(p.id,reply.ok && Array.isArray(reply.rights) ? reply.rights : reply.state === 'absent' ? false : null);
    }),...state.posts.map(p => async () => {
      if (listing === false) return;
      const reply = await request('post-profiles',{ id:p.id, profiles:'read' });
      if (reply.ok && Array.isArray(reply.profiles)) { listing = true; grants.set(p.id,reply.profiles); }
      else if (reply.state === 'absent') listing = false;
    })];
    if (listed && !state.posts.length) jobs.push(async () => { // sans poste, un identifiant nul suffit : refusé si le contrat existe
      const reply = await request('post-profiles',{ id:NOBODY, profiles:'read' });
      if (reply.ok || reply.state === 'refused') listing = true; else if (reply.state === 'absent') listing = false;
    });
    await Promise.all(Array.from({ length:4 },async () => { while (jobs.length && alive) await jobs.shift()(); }));
    if (alive) draw();
  }
  async function reload() {
    const reply = await request('list');
    if (!alive) return false;
    if (reply.ok) { take(reply); rights.clear(); grants.clear(); draw(); await details(); }
    return reply.ok;
  }
  function take(reply) { state = { profiles:reply.profiles, posts:reply.posts }; names = distinctLabels(state.profiles); }

  /* ---------- Panneau : un seul à la fois ---------- */
  const pins = `<div class="hrm-pins"><label>Code PIN à 4 chiffres<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password" required></label>
    <label>Répéter le PIN<input name="again" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password" required></label></div>`;
  const checks = (name, items, chosen) => `<div class="hrm-checks">${items.map(([id, label]) => `<label><input type="checkbox" name="${name}" value="${esc(id)}" ${chosen?.includes(id) ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('')}</div>`;
  const removal = (kind, text) => `<section class="hrm-danger"><button type="button" class="rmemp-btn" data-ask>${kind === 'profile' ? 'Retirer ce profil' : 'Retirer ce poste'}</button>
    <div hidden><p>${text}</p><button type="button" class="rmemp-btn" data-keep>Annuler</button><button type="button" class="rmemp-btn hrm-red" data-remove>Confirmer le retrait</button></div></section>`;
  function frame(title, body) {
    dialog.innerHTML = `<header><h2 id="hrm-title" tabindex="-1">${esc(title)}</h2><button type="button" class="rmemp-btn" data-close>Fermer</button></header>
      <p class="hrm-msg" role="alert" data-error></p><div class="hrm-body">${body}</div>`;
  }
  function paint(kind, id, note = '', wanted = null) { // wanted : droits demandés mais non enregistrés
    clearInterval(ticker);
    panel = { kind, id };
    if (kind === 'new-profile') frame('Ajouter un salarié',`<form data-form="create"><label>Prénom et nom<input name="label" maxlength="40" autocomplete="off" required></label>
      <fieldset><legend>Réservations</legend>${checks('right',RIGHTS,[])}<p class="hrm-note">Sans case cochée : consultation seule.</p></fieldset>${pins}
      <button class="rmemp-btn p big" type="submit">Créer le profil</button></form>`);
    else if (kind === 'new-post') frame('Associer un poste',`<form data-form="issue"><label>Nom du poste<input name="label" maxlength="40" autocomplete="off" placeholder="Comptoir principal" required></label>
      <p class="hrm-note">Le code obtenu sert une seule fois, pendant 10 minutes.</p><button class="rmemp-btn p big" type="submit">Obtenir le code</button></form>`);
    else if (kind === 'profile') {
      const person = state.profiles.find(p => p.id === id), own = rights.get(id);
      if (!person) return close();
      frame(nameOf(person),`${Array.isArray(own) ? `<form data-form="rights"><fieldset><legend>Réservations</legend>${checks('right',RIGHTS,wanted ?? own)}</fieldset><button class="rmemp-btn p" type="submit">Enregistrer les droits</button></form>`
        : `<p class="hrm-note">${own === false ? 'Les droits de réservation ne sont pas encore ouverts sur le serveur.' : 'Droits non vérifiés.'}</p>${own === false ? '' : '<button type="button" class="rmemp-btn" data-reread>Relire les droits</button>'}`}
        <form data-form="pin"><h3>Nouveau PIN</h3>${pins}<p class="hrm-note">Le salarié devra rouvrir sa session.</p><button class="rmemp-btn" type="submit">Changer le PIN</button></form>
        ${listed || listing ? '' : `<label>Référence à saisir sur le poste<input readonly value="${esc(id)}"></label>`}
        ${removal('profile','Sa session se ferme aussitôt. Ses réservations sont conservées. Ce retrait est définitif.')}`);
    } else {
      const post = state.posts.find(p => p.id === id);
      if (!post) return close();
      const allowed = grants.get(id);
      frame(post.label,`${listing && allowed ? `<form data-form="grants"><fieldset><legend>Qui peut utiliser ce poste ?</legend>${state.profiles.length
          ? checks('profile',state.profiles.map(p => [p.id,nameOf(p)]),allowed) : '<p class="hrm-note">Ajoutez d’abord un salarié.</p>'}</fieldset>
          <p class="hrm-note">Seuls ces noms s’affichent sur le poste. Retirer un nom ferme sa session sur ce poste.</p>
          ${state.profiles.length ? '<button class="rmemp-btn p" type="submit">Enregistrer</button>' : ''}</form>`
        : `<p class="hrm-note">${listing === false ? (listed ? CLOSED : 'Le choix du nom sur le poste n’est pas encore ouvert sur le serveur.') : 'Autorisations non vérifiées.'}</p>${listing === false ? '' : '<button type="button" class="rmemp-btn" data-reread>Relire les autorisations</button>'}`}
        ${removal('post','L’appareil perd l’accès aussitôt. Il faudra un nouveau code pour l’associer de nouveau.')}`);
    }
    error(note);
  }
  const error = text => { const node = dialog.querySelector('[data-error]'); if (node) node.textContent = text; };
  function open(kind, id, from) {
    opener = from ?? opener; say('');
    paint(kind,id);
    if (!dialog.open && panel) dialog.showModal();
    (dialog.querySelector('input:not([type=checkbox]):not([readonly])') && kind.startsWith('new') ? dialog.querySelector('input') : dialog.querySelector('h2'))?.focus();
  }
  function close() { if (dialog.open) dialog.close(); cleared(); }
  function cleared() { // PIN et code quittent la page avec le panneau
    if (!panel) return;
    clearInterval(ticker); panel = null; dialog.replaceChildren();
    if (opener) focusRow(opener.open,opener.id);
  }
  function showCode(label, reply) {
    const until = now() + PAIR_MS, link = pairLink(reply.station,reply.pairCode);
    panel = { kind:'code' };
    frame('Associer « ' + label + ' »',`<div class="hrm-code">${link ? qr(doc,link) : ''}<div>
      <p>${link ? 'Sur l’appareil de la Réception, scannez ce QR ou ouvrez le lien, puis validez.' : 'Sur l’appareil de la Réception, collez ce code, puis validez.'}</p>
      <label>${link ? 'Lien du poste' : 'Code d’association'}<input readonly data-code value="${esc(link ?? reply.pairCode)}"></label>
      <button type="button" class="rmemp-btn p" data-copy>Copier</button><p class="hrm-note" data-left role="timer"></p></div></div>
      ${listing ? '<p class="hrm-note">Choisissez ensuite les noms autorisés dans « Gérer ».</p>' : ''}`);
    const tick = () => {
      const left = Math.max(0,Math.ceil((until - now())/1000));
      if (!left) { clearInterval(ticker); dialog.querySelector('.hrm-body').innerHTML = '<p>Ce code a expiré. Demandez-en un nouveau.</p><button type="button" class="rmemp-btn p" data-open="new-post">Nouveau code</button>'; return; }
      dialog.querySelector('[data-left]').textContent = `Valable encore ${Math.floor(left/60)} min ${String(left%60).padStart(2,'0')} s.`;
    };
    ticker = setInterval(tick,1000); tick(); dialog.querySelector('h2').focus();
  }

  /* ---------- Opérations : une à la fois, liste relue ensuite ---------- */
  async function perform(work) {
    if (busy) return;
    busy = true; dialog.setAttribute('aria-busy','true');
    for (const node of dialog.querySelectorAll('button[type=submit],[data-remove]')) node.disabled = true;
    const at = panel;
    try { await work(() => alive && panel === at); } finally {
      busy = false; dialog.removeAttribute('aria-busy');
      for (const node of dialog.querySelectorAll('button[type=submit],[data-remove]')) node.disabled = false;
    }
  }
  const pinOf = form => {
    const pin = form.elements.pin.value, again = form.elements.again.value;
    form.elements.pin.value = form.elements.again.value = '';
    if (!/^\d{4}$/.test(pin)) { error('Le PIN comporte exactement 4 chiffres.'); form.elements.pin.focus(); return null; }
    if (pin !== again) { error('Les deux PIN sont différents. Saisissez-les de nouveau.'); form.elements.pin.focus(); return null; }
    return pin;
  };
  const chosen = (form, name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map(i => i.value).join(',') || 'none';
  const forms = {
    create(form) {
      const label = form.elements.label.value.trim(), wanted = chosen(form,'right');
      if (!label) return error('Indiquez le nom du salarié.');
      const twin = () => state.profiles.find(p => nameKey(p.label) === nameKey(label)), taken = 'Ce nom existe déjà. Ajoutez une initiale pour les distinguer.';
      if (twin()) return error(taken);
      const pin = pinOf(form);
      if (!pin) return;
      return perform(async still => {
        // Liste relue juste avant : une création sans réponse ou faite ailleurs ne donne jamais deux profils.
        const latest = await request('list');
        if (!latest.ok) { if (still()) error(latest.state === 'unknown' ? 'Liste non relue : aucun profil n’a été créé. Réessayez.' : failure[latest.state]); return; }
        take(latest);
        if (twin()) { draw(); void details(); if (still()) error(taken); return; }
        const asked = wanted === 'none' ? [] : wanted.split(','), made = await request('create-profile',{ label, pin });
        if (!made.ok) {
          const read = await reload(), found = made.state === 'unknown' && read && twin();
          if (!still()) return;
          if (found) paint('profile',found.id,'Profil créé, mais la réponse s’est perdue. ' + (asked.length ? 'Enregistrez ses droits.' : 'Aucun droit de réservation.'),asked);
          else error(failure[made.state]);
          return;
        }
        const granted = asked.length ? await request('booking-rights',{ id:made.id, rights:wanted }) : made;
        await reload();
        if (!still()) return;
        if (!granted.ok && !sameSet(rights.get(made.id),asked)) { paint('profile',made.id,'Profil créé, mais ses droits ne sont pas enregistrés. Enregistrez-les ici, sans recréer le profil.',asked); return; }
        close(); say(label + ' est ajouté.' + (listing && state.posts.length ? ' Autorisez ce nom sur un poste.' : ''));
      });
    },
    rights:form => perform(async still => {
      const id = panel.id, asked = chosen(form,'right'), reply = await request('booking-rights',{ id, rights:asked });
      await reload();
      if (still()) { if (reply.ok || reply.state === 'unknown' && sameSet(rights.get(id),asked === 'none' ? [] : asked.split(','))) { close(); say('Droits enregistrés.'); } else error(failure[reply.state]); }
    }),
    pin(form) {
      const pin = pinOf(form);
      return pin && perform(async still => {
        const reply = await request('rotate-pin',{ id:panel.id, pin });
        if (still()) { if (reply.ok) { close(); say('PIN changé. Le salarié rouvre sa session avec le nouveau code.'); }
          else error(reply.state === 'unknown' ? 'Pas de réponse du service : changez de nouveau le PIN pour être certain du code.' : failure[reply.state]); }
      });
    },
    issue(form) {
      const label = form.elements.label.value.trim();
      if (!label) return error('Indiquez le nom du poste.');
      return perform(async still => {
        const reply = await request('issue-post',{ label });
        await reload();
        if (!still()) return;
        if (listed && reply.ok && !pairLink(reply.station,reply.pairCode)) error('Le serveur n’annonce pas la page du poste : ce code est inutilisable. Retirez ce poste.');
        else if (reply.ok && code64.test(reply.pairCode)) showCode(label,reply); else error(failure[reply.state] ?? failure.unknown);
      });
    },
    grants:form => perform(async still => {
      const id = panel.id, asked = chosen(form,'profile'), reply = await request('post-profiles',{ id, profiles:asked });
      await reload();
      if (still()) { if (reply.ok || reply.state === 'unknown' && sameSet(grants.get(id),asked === 'none' ? [] : asked.split(','))) { close(); say('Noms autorisés enregistrés.'); } else error(failure[reply.state]); }
    }),
  };
  const remove = () => perform(async still => {
    const kind = panel.kind, reply = await request(kind === 'profile' ? 'revoke-profile' : 'revoke-post',{ id:panel.id });
    await reload();
    if (still()) { if (reply.ok) { close(); say(kind === 'profile' ? 'Profil retiré.' : 'Poste retiré.'); } else error(failure[reply.state]); }
  });
  group.addEventListener('submit',event => { event.preventDefault(); error(''); void forms[event.target.dataset.form]?.(event.target); });
  group.addEventListener('click',event => {
    const button = event.target.closest('button');
    if (!button || !group.contains(button)) return;
    const data = button.dataset;
    if (data.open) open(data.open,data.id,dialog.contains(button) ? null : { open:data.open, id:data.id });
    else if ('close' in data) close();
    else if ('ask' in data) { button.hidden = true; button.nextElementSibling.hidden = false; button.nextElementSibling.querySelector('[data-keep]').focus(); }
    else if ('keep' in data) { button.parentElement.hidden = true; button.parentElement.previousElementSibling.hidden = false; button.parentElement.previousElementSibling.focus(); }
    else if ('remove' in data) void remove();
    else if ('reread' in data) { const at = panel; button.disabled = true; void reload().then(() => { if (alive && panel === at) { paint(at.kind,at.id); dialog.querySelector('h2')?.focus(); } }); }
    else if ('copy' in data) {
      const field = dialog.querySelector('[data-code]');
      const manual = () => { field.focus(); field.select(); error('Copie automatique refusée. Copiez le texte sélectionné.'); };
      win.navigator.clipboard?.writeText ? win.navigator.clipboard.writeText(field.value).then(() => { button.textContent = 'Copié'; },manual) : manual();
    }
  });
  dialog.addEventListener('close',() => { if (!dialog.open) cleared(); }); // Échap
  group.addEventListener('toggle',event => { if (event.target === group && !group.open) { say(''); close(); } });
  draw();
  const ready = details();
  return { ready, reload, destroy() { alive = false; clearInterval(ticker); group.remove(); } };
}

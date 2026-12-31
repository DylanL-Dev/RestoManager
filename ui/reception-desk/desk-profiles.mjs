// LF366 / LF391 — futur accès de la Réception par profil et code personnel. PRÉPARÉ, NON OPÉRATIONNEL.
//
// Aujourd'hui, la Réception utilise un compte partagé ; aucun serveur ne délivre de session par profil Réception.
// Ce module ne s'affiche que si l'hôte fournit un port dont `capability` vaut 1, ce qu'aucun code ne fait encore.
// Il ne protège rien lui-même : c'est la session rendue par le serveur qui donne accès aux données.
//   port.capability   1 seulement si le serveur annonce ce droit
//   port.profiles()   → [{ id, displayName, locked }]
//   port.open(id,pin) → { ok:true, profile, session } | { ok:false }   `session` : { gateway, typed, mentions, capacity } de CE profil
//   port.close()      → ferme la session côté serveur (verrouillage, changement de personne)
// Ces profils ne sont jamais ceux d'Accueil Restaurant (« host ») : autre périmètre, autres droits.
import { mountPinPad } from '../employee/rm-employee-ui.mjs?v=sess2-lf405-claim1-lf366-policy1';
import { esc } from '../live-floor/lf-icons.mjs?v=rm05b-lf382';

export const profilesReady = port => port?.capability === 1 && ['profiles', 'open', 'close'].every(name => typeof port[name] === 'function');
export const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(word => word[0] ?? '').join('').toUpperCase() || '?';

export function mountReceptionProfiles(root, { port, icon = () => '', onOpen }) {
  if (!profilesReady(port)) throw new Error('Accès par profil indisponible.');
  let list = [], alive = true, pad = null;
  const paint = (body, message = '') => { root.innerHTML = `<section class="rmrd-gate" aria-labelledby="rmrd-gate-t"><h1 id="rmrd-gate-t" tabindex="-1">Qui est à la Réception ?</h1>${message ? `<p class="rmrd-alert" role="alert">${esc(message)}</p>` : ''}${body}</section>`; };
  async function choose(message = '') {
    pad = null; paint('<p class="rmrd-note" role="status">Chargement des profils…</p>', message);
    try { list = await port.profiles(); } catch {
      if (alive) paint(`<button type="button" class="rmrd-btn" data-gate="retry">${icon('refresh-cw')}<span>Réessayer</span></button>`, 'Profils indisponibles. Vérifiez la connexion.');
      return;
    }
    if (!alive) return;
    paint(list.length ? `<ul class="rmrd-people">${list.map(p => `<li><button type="button" data-gate="pick" data-id="${esc(p.id)}"${p.locked ? ' disabled' : ''}><i aria-hidden="true">${esc(initials(p.displayName))}</i><span><b>${esc(p.displayName)}</b><small>${p.locked ? 'Code verrouillé, voir le responsable' : 'Réception'}</small></span></button></li>`).join('')}</ul>`
      : '<p class="rmrd-note">Aucun profil Réception. Le responsable les crée dans Gestion.</p>', message);
    root.querySelector('h1').focus({ preventScroll: true });
  }
  function ask(profile) {
    root.innerHTML = '<section class="rmrd-gate"><div class="rmrd-pin"></div></section>';
    pad = mountPinPad(root.querySelector('.rmrd-pin'), {
      profile: { displayName: profile.displayName, roleLabel: 'Réception' },
      verify: pin => port.open(profile.id, pin), onCancel: () => { if (alive) void choose(); },
      onSuccess: result => { pad = null; if (!alive) return; if (result.session?.gateway) onOpen(result); else void choose('Accès refusé par le service.'); },
    });
  }
  const onClick = event => {
    const t = event.target.closest('[data-gate]'); if (!t) return;
    if (t.dataset.gate === 'retry') void choose(); else { const p = list.find(x => String(x.id) === t.dataset.id); if (p) ask(p); }
  };
  root.addEventListener('click', onClick); void choose();
  return { destroy() { alive = false; pad?.destroy?.(); pad = null; root.removeEventListener('click', onClick); root.replaceChildren(); } };
}

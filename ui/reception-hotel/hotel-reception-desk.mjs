import { mountReceptionDesk } from '../reception-desk/reception-desk.mjs';
import { decodeBookingDetails, encodeBookingDetails } from '../../reservation-details.js';
import { createHotelPinStation } from './hotel-pin-station.mjs';
import { createIdleLock, idleSeconds } from '../employee/rm-employee-session.mjs';
import { distinctLabels } from './hotel-post-names.mjs';
import { hasPendingOperations, openHotelBooking } from './hotel-reception-booking.mjs';

const reference = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const paris = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
});
const dayName = new Intl.DateTimeFormat('fr-FR',{ timeZone:'UTC',weekday:'long',day:'numeric',month:'long' });
const NAMES = { create:'la réservation envoyée', edit:'la modification envoyée', cancel:'l’annulation envoyée' };
const CLOSED = 'Les réservations ont été fermées pour ce profil. Rouvrez-le : le suivi reste consultable.';
// Issue vérifiée d'une opération restée sans réponse. Ni nom ni chambre.
function settledText({ state, operation, reservation }) {
  if (state !== 'recorded') return 'Vérifié : l’opération restée sans réponse n’a pas été enregistrée. Contrôlez le suivi avant de la refaire.';
  const when = reservation ? ' (' + dayName.format(new Date(reservation.date + 'T12:00:00Z')) + ' à ' + reservation.time + ')' : '';
  return 'Vérifié : ' + (NAMES[operation] ?? 'l’opération envoyée') + ' avant la coupure est bien enregistrée' + when + '.';
}
const UNVERIFIED = 'Une opération restée sans réponse n’a pas pu être vérifiée. Voyez avec le restaurant avant de la refaire.';
const BLOCKED = 'Une opération envoyée plus tôt n’a plus de preuve : elle a peut-être été enregistrée. Contrôlez le suivi avec le restaurant. Vos réservations sont bloquées jusque-là.';
const ELSEWHERE = 'Une opération d’un autre profil est restée sans réponse : seul ce profil peut la vérifier. Contrôlez le suivi avant de la refaire.';
// Association par clé d'appareil demandée : chaque refus est nommé, aucun repli vers l'ancienne association.
const PAIRING = {
  absent:'Association impossible : le serveur ne propose pas ce type de poste. Le code n’a pas été utilisé. Prévenez le responsable.',
  unsupported:'Ce navigateur ne peut pas garder l’association. Le code n’a pas été utilisé. Essayez hors navigation privée ou sur un autre appareil.',
  unavailable:'Pas de réponse du service. Le code a peut-être servi : en cas de refus, demandez-en un nouveau.',
};
const PAIRED = 'Poste associé. Si les données de ce navigateur sont effacées, il faudra un nouveau code.';
const VOLATILE = 'Poste associé jusqu’à la fermeture de cette page seulement : ce navigateur n’a pas gardé l’association.';
const LOST = 'La saisie non enregistrée a été effacée.';
const UNCERTAIN = 'Une opération est restée sans réponse : seul son auteur pourra la vérifier, en rouvrant son profil.';
const forbidden = () => Object.assign(new Error('Accès Réception Hôtel indisponible.'), { code:'42501' });

// `listed` : choix du nom parmi les profils autorisés sur ce poste et reprise de l'association (drapeau séparé).
export function mountHotelReceptionDesk(root, { station = createHotelPinStation(), mountDesk = mountReceptionDesk, listed = false, pairCode = null } = {}) {
  const doc = root.ownerDocument, win = doc.defaultView;
  let alive = true, stage = 0, desk = null, closing = null, expiry = null, booking = null;
  let suspended = false, notice = '';
  const idle = listed ? createIdleLock({ win, seconds:idleSeconds(doc), onIdle:() => { if (alive && desk) void chooseAgain('Poste verrouillé après inactivité.' + left()); } }) : null;
  const dirty = () => Boolean(desk?.isDirty?.());
  const left = () => hasPendingOperations() ? ' ' + UNCERTAIN : dirty() ? ' ' + LOST : '';
  const add = (tag, title) => Object.assign(doc.createElement(tag), { textContent:title });
  function header(message) {
    const title = add('h1','Réception de l’hôtel');
    const alert = add('p',message ?? '');
    alert.setAttribute('role','status');
    root.replaceChildren(title,alert);
  }
  function closeSession() {
    win.clearTimeout(expiry); idle?.disarm();
    booking = null; suspended = false; notice = '';
    closing ??= (async () => {
      try { return await station.close(); } finally { closing = null; }
    })();
    return closing;
  }
  async function chooseAgain(message) {
    if (!alive) return;
    const current = ++stage;
    desk?.destroy(); desk = null;
    header('Verrouillage…');
    const closed = await closeSession();
    if (!alive || stage !== current) return;
    if (closed) void selector(typeof message === 'string' ? message : undefined);
    else {
      header('Session masquée. Confirmez la fermeture du poste.');
      const retry = add('button','Confirmer la fermeture');
      retry.type = 'button';
      retry.addEventListener('click',() => void chooseAgain(message));
      root.append(retry);
    }
  }
  function showDesk(employee, people = null, message = '') {
    const current = ++stage;
    header(people ? message : 'Consultation personnelle. La lecture des notifications est commune à la Réception.');
    const switchButton = add('button','Changer de profil');
    switchButton.type = 'button';
    switchButton.hidden = people !== null;
    // Saisie non envoyée : un second geste explicite, jamais une perte silencieuse.
    const leave = doc.createElement('div');
    leave.className = 'hotel-leave'; leave.hidden = true; leave.setAttribute('role','alert');
    const quit = add('button','Changer sans enregistrer'), stay = add('button','Continuer la saisie');
    quit.type = stay.type = 'button';
    const why = add('p','');
    leave.append(why,stay,quit);
    quit.addEventListener('click',() => void chooseAgain());
    stay.addEventListener('click',() => { leave.hidden = true; switchButton.focus(); });
    switchButton.addEventListener('click',() => {
      if (people && leave.hidden && dirty()) { why.textContent = hasPendingOperations() ? UNCERTAIN : 'La saisie en cours n’est pas enregistrée.'; leave.hidden = false; stay.focus(); }
      else void chooseAgain();
    });
    const surface = doc.createElement('div');
    surface.dataset.hotelConsultation = '';
    // Droits confirmés par le serveur, repris par la feuille de style. Le serveur les revérifie à chaque écriture.
    const showRights = () => {
      for (const right of ['create','edit','cancel']) surface.toggleAttribute('data-can-' + right,!suspended && booking?.can(right) === true);
      root.querySelector(':scope > [role="status"]').textContent = (people && station.identity ? (people.names?.get(station.identity.id) ?? station.identity.displayName) + '. ' : '') + (suspended === 'unproven' ? BLOCKED : suspended ? 'Réservations momentanément indisponibles : consultation seule.'
        : booking ? 'Vos réservations sont enregistrées à votre nom.' : 'Consultation personnelle.') +
        ' La lecture des notifications est commune à la Réception.' + (notice ? ' ' + notice : '');
    };
    // Seul ce geste, après contrôle, permet de réserver de nouveau. Il ne vaut que pour ce qui est affiché.
    const checked = add('button','Contrôle fait avec le restaurant : reprendre');
    checked.type = 'button'; checked.hidden = true;
    let shown = [];
    checked.addEventListener('click',() => {
      if (!alive || stage !== current || !booking) return;
      try { booking.acknowledge(shown); } catch { /* journal illisible : reste bloqué */ }
      review(booking,false);
      void desk?.refresh();
    });
    if (people) { surface.dataset.hotelPost = ''; root.append(switchButton,leave,checked,surface); }
    else root.append(switchButton,checked,surface);
    async function read(action) {
      const reply = await station.deskRead(action);
      if (!alive || stage !== current || !station.identity || !reply.ok) throw forbidden();
      if (action !== 'context' && !Array.isArray(reply.data)) throw forbidden();
      return reply.data;
    }
    const deniedOperation = async () => { throw forbidden(); };
    const suspend = value => {
      if (suspended === value) return;
      suspended = value; showRights();
      if (value) desk?.show('follow');
    };
    /** État d'écriture : opération sans preuve d'abord, puis panne. */
    const review = (armed, down) => {
      try { shown = armed.unproven(); } catch { shown = []; down = true; } // journal illisible : consultation seule
      checked.hidden = !shown.length;
      suspend(shown.length ? 'unproven' : down ? 'down' : false);
    };
    // Écriture fermée en cours de session : écran effacé, session close, puis réouverture en consultation.
    // Service en panne : le suivi continue sans aucune action, et revient de lui-même.
    function guarded(armed) {
      const denied = error => { if (error?.code === '42501' && alive && stage === current) void chooseAgain(CLOSED); throw error; };
      const act = work => async (...values) => {
        if (suspended) throw Object.assign(new Error('Réservations indisponibles.'), { code:'UNAVAILABLE' });
        try { return await work(...values); } catch (error) {
          let blocked = true;
          try { blocked = armed.unproven().length > 0; } catch { /* illisible : consultation seule */ }
          if (blocked && alive && stage === current) review(armed,false);
          return denied(error);
        }
      };
      const write = work => act(async (...values) => {
        const result = await work(...values);
        if (notice && stage === current) { notice = ''; showRights(); } // le résultat affiché remplace l'avis
        return result;
      });
      return { ...armed.gateway,
        evaluateSlots:act(armed.gateway.evaluateSlots), confirm:write(armed.gateway.confirm), manage:write(armed.gateway.manage),
        async reservations(...values) {
          let rows;
          try {
            const settled = await armed.verify();
            rows = await armed.gateway.reservations(...values);
            if (!settled) throw Object.assign(new Error('Vérification en attente.'), { code:'UNAVAILABLE' });
          } catch (error) {
            if (error?.code === '42501') return denied(error);
            rows ??= await read('reservations');
            if (stage === current) review(armed,true);
            return rows.map(({ editVersion, ...row }) => row);
          }
          if (stage === current) review(armed,false);
          if (suspended) return rows.map(({ editVersion, ...row }) => row);
          if (stage === current && !notice) {
            try { if (armed.elsewhere()) { notice = ELSEWHERE; showRights(); } } catch { /* relu à la prochaine actualisation */ }
          }
          return rows;
        },
        notifications:() => read('notifications'),
      };
    }
    const profilePort = {
      capability:1,
      async profiles() {
        if (closing && !await closing) throw forbidden();
        if (!alive || stage !== current) throw forbidden();
        if (!people) return [{ id:employee, displayName:'Profil Réception', locked:false }];
        switchButton.hidden = true; leave.hidden = true;
        let list = people.first; people.first = null;
        if (!list) { // relue à chaque retour : un retrait du Responsable est visible au choix suivant
          root.querySelector(':scope > [role="status"]').textContent = '';
          const reply = await station.roster();
          if (!alive || stage !== current) throw forbidden();
          if (reply.state === 'refused') { void chooseAgain(); throw forbidden(); }
          if (!reply.ok) throw forbidden();
          list = reply.profiles;
        }
        people.ids = new Set(list.map(p => p.id));
        people.names = distinctLabels(list);
        return list.map(({ id }) => ({ id, displayName:people.names.get(id), locked:false }));
      },
      async open(id,pin) {
        if (!alive || stage !== current || !(people ? people.ids?.has(id) : id === employee) || closing) return { ok:false };
        const opened = await station.open(id,pin);
        if (!opened.ok || stage !== current) return { ok:false };
        try {
          const ctx = await read('context');
          if (ctx?.version !== 1 || ctx.scope !== 'hotel_reception' || ctx.booking !== false ||
              ctx.placement !== false || ctx.tables !== false || ctx.notificationsRead !== true ||
              ctx.notificationsWrite !== false) throw forbidden();
          // Module d'écriture absent, désarmé ou sans droit personnel : la consultation reste inchangée.
          const armed = await openHotelBooking(station,{ encode:encodeBookingDetails,
            onSettled(issue) {
              if (!alive || stage !== current) return;
              if (issue.state === 'unknown') { if (booking) review(booking,false); }
              else { notice = settledText(issue); showRights(); }
            } });
          if (!alive || stage !== current || closing || !station.identity) throw forbidden();
          booking = armed; suspended = false;
          if (!armed && hasPendingOperations()) notice = UNVERIFIED;
          showRights();
          const until = Date.parse(opened.profile.expiresAt);
          win.clearTimeout(expiry);
          expiry = win.setTimeout(() => void chooseAgain(people ? 'Session expirée.' + left() : undefined), Math.max(0,until-Date.now()));
          if (people) { switchButton.hidden = false; idle.arm(); }
          if (armed) return { ok:true, profile:opened.profile, session:{ gateway:guarded(armed) } };
          return { ok:true, profile:opened.profile, session:{ gateway:{
            reservations:() => read('reservations'),
            notifications:() => read('notifications'),
            evaluateSlots:deniedOperation, confirm:deniedOperation, manage:deniedOperation, markRead:deniedOperation,
          } } };
        } catch {
          await closeSession();
          return { ok:false };
        }
      },
      close:closeSession,
    };
    desk = mountDesk(surface,{
      profiles:profilePort, gateway:null, canWrite:() => booking !== null && !suspended, engine:{
        getShiftsForDate:date => booking?.engine.getShiftsForDate(date) ?? {},
        isServiceOpen:(date,time) => booking?.engine.isServiceOpen(date,time) === true,
      }, availability:{ allowedAlternative:(...slot) => booking?.availability.allowedAlternative(...slot) === true },
      today:() => paris.format().slice(0,10), now:() => paris.format().slice(-5),
      details:{ decode:decodeBookingDetails, encode:encodeBookingDetails, validate:(...values) => globalThis.ReservationEdit.detail(...values) },
      onRefresh(error) { if (error?.code === '42501' && alive && stage === current) void chooseAgain(); },
    });
  }
  // Parcours avec liste : reprise de l'association, puis noms autorisés. Rend faux seulement si l'appareil n'est pas associé.
  async function chooseName(message) {
    const current = ++stage, still = () => alive && stage === current;
    const stop = (text, actions) => {
      header(text);
      for (const [label, action] of actions) {
        const button = add('button',label);
        button.type = 'button'; button.addEventListener('click',action); root.append(button);
      }
    };
    const retry = () => void selector(message);
    if (!station.paired) {
      header('Ouverture du poste…');
      const resumed = await station.restore();
      if (!still()) return true;
      if (!resumed.ok) {
        if (resumed.state === 'none') return false;
        stop(resumed.state === 'refused' ? 'Ce poste n’est plus associé. Demandez un nouveau code au responsable.'
          : resumed.state === 'unsupported' ? 'Ce navigateur bloque son stockage : l’association ne peut être ni lue ni gardée.'
          : resumed.state === 'absent' ? 'Poste fermé : le serveur ne propose plus la reprise de l’association. Prévenez le responsable.'
          : 'Service indisponible. L’association de ce poste est conservée.',
          [['Réessayer',retry],['Saisir un nouveau code',() => { ++stage; codeForm(); }]]);
        return true;
      }
    }
    const names = await station.roster();
    if (!still()) return true;
    if (names.ok) { showDesk(null,{ first:names.profiles, ids:null },message ?? ''); return true; }
    if (names.state === 'absent') { stop('Poste fermé : le serveur ne propose pas le choix du nom. Prévenez le responsable.',[['Réessayer',retry]]); return true; }
    stop(names.state === 'refused' ? 'Ce poste a été repris dans un autre onglet ou retiré par le responsable.'
      : 'Service indisponible. Réessayez dans un instant.',
      [[names.state === 'refused' ? 'Reprendre ce poste ici' : 'Réessayer',() => { if (names.state === 'refused') station.release(); retry(); }]]);
    return true;
  }
  async function selector(message) {
    if (!alive) return;
    if (listed && await chooseName(message)) return;
    if (alive) codeForm(message);
  }
  function codeForm(message) {
    header(message);
    const paired = !listed && station.paired; // la référence n'existe que sans liste
    const form = doc.createElement('form');
    const label = add('label',paired ? 'Référence fournie par le responsable' : 'Code d’association');
    const input = doc.createElement('input');
    input.required = true; input.autocomplete = 'off'; input.spellcheck = false; input.maxLength = paired ? 36 : 64;
    if (!paired && pairCode) { input.value = pairCode; pairCode = null; }
    label.append(input);
    const button = add('button',paired ? 'Ouvrir le choix du PIN' : 'Associer le poste');
    button.type = 'submit';
    form.append(label,button); root.append(form);
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      const value = input.value.trim(); input.value = '';
      if (paired) {
        if (reference.test(value)) showDesk(value);
        else selector('La référence du profil est invalide.');
        return;
      }
      const result = await station.pair(value);
      if (!alive) return;
      const text = !result.ok ? (listed && PAIRING[result.state]) || 'L’association a été refusée.'
        : listed ? (result.durable ? PAIRED : VOLATILE) : undefined;
      if (listed && !result.ok) codeForm(text); else void selector(text);
    });
  }
  const onPageHide = () => { if (alive && desk) void chooseAgain(); };
  const onShortcut = event => {
    if (desk && (suspended || !booking?.can('create')) && event.altKey && event.key.toLowerCase() === 'n') {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  };
  const onLeave = event => { if (listed && dirty()) event.preventDefault(); }; // rechargement ou fermeture : le navigateur demande
  win.addEventListener('beforeunload',onLeave);
  win.addEventListener('pagehide',onPageHide);
  doc.addEventListener('keydown',onShortcut,true);
  void selector();
  return { destroy() {
    alive = false; ++stage; idle?.destroy(); desk?.destroy(); desk = null; void closeSession();
    win.removeEventListener('beforeunload',onLeave);
    win.removeEventListener('pagehide',onPageHide);
    doc.removeEventListener('keydown',onShortcut,true);
    root.replaceChildren();
  } };
}

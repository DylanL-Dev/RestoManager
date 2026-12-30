import { mountReceptionDesk } from '../reception-desk/reception-desk.mjs';
import { decodeBookingDetails, encodeBookingDetails } from '../../reservation-details.js';
import { createHotelPinStation } from './hotel-pin-station.mjs';
import { openHotelBooking } from './hotel-reception-booking.mjs';

const reference = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const paris = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
});
const forbidden = () => Object.assign(new Error('Accès Réception Hôtel indisponible.'), { code:'42501' });

export function mountHotelReceptionDesk(root, { station = createHotelPinStation(), mountDesk = mountReceptionDesk } = {}) {
  const doc = root.ownerDocument, win = doc.defaultView;
  let alive = true, stage = 0, desk = null, closing = null, expiry = null, booking = null;
  const add = (tag, title) => Object.assign(doc.createElement(tag), { textContent:title });
  function header(message) {
    const title = add('h1','Réception de l’hôtel');
    const alert = add('p',message ?? '');
    alert.setAttribute('role','status');
    root.replaceChildren(title,alert);
  }
  function closeSession() {
    win.clearTimeout(expiry);
    booking = null;
    closing ??= (async () => {
      try { return await station.close(); } finally { closing = null; }
    })();
    return closing;
  }
  async function chooseAgain() {
    if (!alive) return;
    const current = ++stage;
    desk?.destroy(); desk = null;
    header('Verrouillage…');
    const closed = await closeSession();
    if (!alive || stage !== current) return;
    if (closed) selector();
    else {
      header('Session masquée. Confirmez la fermeture du poste.');
      const retry = add('button','Confirmer la fermeture');
      retry.type = 'button';
      retry.addEventListener('click',chooseAgain);
      root.append(retry);
    }
  }
  function showDesk(employee) {
    const current = ++stage;
    header('Consultation personnelle. La lecture des notifications est commune à la Réception.');
    const switchButton = add('button','Changer de profil');
    switchButton.type = 'button';
    switchButton.addEventListener('click',chooseAgain);
    const surface = doc.createElement('div');
    surface.dataset.hotelConsultation = '';
    // Droits confirmés par le serveur, repris par la feuille de style. Le serveur les revérifie à chaque écriture.
    const showRights = () => {
      for (const right of ['create','edit','cancel']) surface.toggleAttribute('data-can-' + right,booking?.can(right) === true);
      root.querySelector(':scope > [role="status"]').textContent = (booking ? 'Vos réservations sont enregistrées à votre nom.' : 'Consultation personnelle.') +
        ' La lecture des notifications est commune à la Réception.';
    };
    root.append(switchButton,surface);
    async function read(action) {
      const reply = await station.deskRead(action);
      if (!alive || stage !== current || !station.identity || !reply.ok) throw forbidden();
      if (action !== 'context' && !Array.isArray(reply.data)) throw forbidden();
      return reply.data;
    }
    const deniedOperation = async () => { throw forbidden(); };
    const profilePort = {
      capability:1,
      async profiles() {
        if (closing && !await closing) throw forbidden();
        if (!alive || stage !== current) throw forbidden();
        return [{ id:employee, displayName:'Profil Réception', locked:false }];
      },
      async open(id,pin) {
        if (!alive || stage !== current || id !== employee || closing) return { ok:false };
        const opened = await station.open(id,pin);
        if (!opened.ok || stage !== current) return { ok:false };
        try {
          const ctx = await read('context');
          if (ctx?.version !== 1 || ctx.scope !== 'hotel_reception' || ctx.booking !== false ||
              ctx.placement !== false || ctx.tables !== false || ctx.notificationsRead !== true ||
              ctx.notificationsWrite !== false) throw forbidden();
          // Module d'écriture absent, désarmé ou sans droit personnel : la consultation reste inchangée.
          const armed = await openHotelBooking(station,{ encode:encodeBookingDetails });
          if (!alive || stage !== current || closing || !station.identity) throw forbidden();
          booking = armed; showRights();
          const until = Date.parse(opened.profile.expiresAt);
          win.clearTimeout(expiry);
          expiry = win.setTimeout(() => void chooseAgain(), Math.max(0,until-Date.now()));
          if (armed) return { ok:true, profile:opened.profile, session:{ gateway:{
            ...armed.gateway, notifications:() => read('notifications'),
          } } };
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
      profiles:profilePort, gateway:null, canWrite:() => booking !== null, engine:{
        getShiftsForDate:date => booking?.engine.getShiftsForDate(date) ?? {},
        isServiceOpen:(date,time) => booking?.engine.isServiceOpen(date,time) === true,
      }, availability:{ allowedAlternative:(...slot) => booking?.availability.allowedAlternative(...slot) === true },
      today:() => paris.format().slice(0,10), now:() => paris.format().slice(-5),
      details:{ decode:decodeBookingDetails, encode:encodeBookingDetails, validate:(...values) => globalThis.ReservationEdit.detail(...values) },
      onRefresh(error) { if (error?.code === '42501' && alive && stage === current) void chooseAgain(); },
    });
  }
  function selector(message) {
    if (!alive) return;
    header(message);
    const paired = station.paired;
    const form = doc.createElement('form');
    const label = add('label',paired ? 'Référence fournie par le responsable' : 'Code d’association');
    const input = doc.createElement('input');
    input.required = true; input.autocomplete = 'off'; input.spellcheck = false; input.maxLength = paired ? 36 : 64;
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
      selector(result.ok ? undefined : 'L’association a été refusée.');
    });
  }
  const onPageHide = () => { if (alive && desk) void chooseAgain(); };
  const onShortcut = event => {
    if (desk && !booking?.can('create') && event.altKey && event.key.toLowerCase() === 'n') {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  };
  win.addEventListener('pagehide',onPageHide);
  doc.addEventListener('keydown',onShortcut,true);
  selector();
  return { destroy() {
    alive = false; ++stage; desk?.destroy(); desk = null; void closeSession();
    win.removeEventListener('pagehide',onPageHide);
    doc.removeEventListener('keydown',onShortcut,true);
    root.replaceChildren();
  } };
}

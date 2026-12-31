import { RM384_ROOM_STATE_RACCORD, RM393_MENTIONS_RACCORD } from '../../service-rooms/placement-scope.mjs?v=rm384-placement2';
import { createReceptionServerGateway } from './server-gateway.mjs';
import { mountReceptionSpace } from './reception-space.mjs?v=rm395-refresh1-lfrecfix1-lfrecmentions1';
import { createMentionsGateway } from './mentions-gateway.mjs?v=lfrecmentions1';
import { createCapacityGateway } from './capacity-gateway.mjs';
import { publishReceptionArrival, clearReceptionArrival } from '../service-rooms/arrival-basis-host.mjs?v=rm-design-01-raccord2-rec1';

// Jauges « Places libres sur tables ouvertes » : consommation prête et testée, mais le raccord du
// contrat #384 (rm384_reception_slot_capacity_v1) appartient à Alfred. Tant qu'il n'est pas validé
// et autorisé sur DEV, aucune jauge n'est montrée dans le produit (décision Dylan, #360, 22/12).
// Même activé, l'absence de la RPC ou un refus laisse la Réception sans jauge (fail-closed).
export const RM384_CAPACITY_RACCORD = RM384_ROOM_STATE_RACCORD;
import { decodeBookingDetails, encodeBookingDetails } from '../../reservation-details.js?v=20261108-tables-display';

const parisClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export async function connectReception({ supabase, profile, readServiceState, canWrite, onRefresh }) {
  if (profile.role !== 'reception' || document.querySelector('meta[name="restomanager-channel"]')?.content !== 'dev') return null;

  const identity = {role:'reception',restaurantId:profile.restaurant_id,userId:window.RestoNotificationContext?.userId};
  const ownContext = () => !!identity.userId && window.RestoReception === true &&
    window.RestoNotificationContext?.role === identity.role &&
    window.RestoNotificationContext.restaurantId === identity.restaurantId &&
    window.RestoNotificationContext.userId === identity.userId;
  if (!ownContext()) return null;

  const contract = {
    rpc: (name, args) => supabase.rpc(name, args),
    parisInstant: window.ReservationEngine.parisInstant,
    duration: () => window.ReservationEngine.getDefaultDuration(),
    // Allergies : contrat existant des consignes (ligne « ALLERGIES À VÉRIFIER »), marqueur Hôtel ajouté par le serveur.
    encodeNotes: request => encodeBookingDetails({ notes: request.notes, allergies: request.allergies }),
  };
  const gateway = createReceptionServerGateway(contract);
  // Mentions client : stockage privé proposé (#360) ; inactif tant que les RPC n'existent pas.
  const mentions = RM393_MENTIONS_RACCORD
    ? createMentionsGateway({ rpc: (name, args) => supabase.rpc(name, args) })
    : null;
  const capacity = RM384_CAPACITY_RACCORD
    ? createCapacityGateway({ rpc: (name, args) => supabase.rpc(name, args), parisInstant: window.ReservationEngine.parisInstant, online: () => live && navigator.onLine !== false })
    : null;
  let first;
  try { first = { rows: await gateway.reservations() }; }
  catch (error) {
    // Keep the installed DEV path usable until Alfred applies the additive SQL.
    if (error.code === 'RECEPTION_SERVER_MISSING') return null;
    first = { error };
  }
  if (!ownContext()) return null;

  const screen = document.querySelector('[data-screen="tables"]');
  for (const element of screen.children) {
    element.dataset.receptionLegacy = '';
    element.hidden = true;
    element.inert = true;
  }
  const root = document.createElement('div');
  root.id = 'rmConnectedReception';
  screen.append(root);
  screen.setAttribute('aria-label', 'Espace Réception');
  document.documentElement.classList.add('rmReceptionConnected');
  // Identité LiveFloor uniquement dans l'espace Réception connecté (pas de changement global).
  const brandTitle = document.querySelector('body > header.top > .brand strong');
  const brandSubtitle = document.querySelector('body > header.top > .brand small');
  const originalBrand = [brandTitle?.textContent, brandSubtitle?.textContent, document.title];
  if (brandTitle) brandTitle.textContent = 'LiveFloor';
  if (brandSubtitle) brandSubtitle.textContent = 'Espace Réception';
  document.title = 'LiveFloor · Réception';

  // Live Floor et Coup de feu ne sont pas des espaces Réception : lanceurs masqués par reception.css,
  // l'accès reste refusé par RestoScreens et par le serveur (aucun droit modifié).
  for (const file of ['availability-panel.css', 'reception.css?v=lfrecfix1']) {
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = new URL(file, import.meta.url);
    document.head.append(sheet);
  }
  for (const a of document.querySelectorAll('.sidebar a[href="#tables"], .mobileNavItem[data-nav="tables"]')) {
    const label = a.querySelector('span:last-child');
    if (label) label.textContent = 'Réception';
    const icon = window.lucide?.createIcon?.('calendar-days', { className: 'navSvgIcon' });
    if (icon) a.querySelector('svg, i')?.replaceWith(icon);
    a.setAttribute('aria-label', 'Espace Réception');
  }

  let live = true;
  const online = () => live && navigator.onLine !== false;
  const readReservations = gateway.reservations;
  gateway.reservations = async () => {
    const pending = first;
    first = null;
    clearReceptionArrival(window,identity); // never display a stale threshold during a new verified refresh
    if (pending?.error) throw pending.error;
    const [rows, state, hours] = await Promise.all([
      pending?.rows ?? readReservations(), readServiceState(supabase),
      supabase.from('restaurant_hours')
        .select('duration,weekly_schedule,lunch_enabled,lunch_start,lunch_end,dinner_enabled,dinner_start,dinner_end,arrival_limit_percent')
        .eq('restaurant_id', profile.restaurant_id).single(),
    ]);
    if (hours.error) throw hours.error;
    if (live && ownContext()) {
      window.RestoServiceCapabilities = state.capabilities;
      const { data } = hours;
      const shifts = Object.fromEntries(['lunch', 'dinner'].map(key => [key, {
        enabled: data[key + '_enabled'], start: data[key + '_start'], end: data[key + '_end'],
      }]));
      window.RestoSharedHours = { duration: data.duration, weeklySchedule: data.weekly_schedule, shifts, arrivalLimitPercent: data.arrival_limit_percent };
      publishReceptionArrival(window,identity,state.revision);
      window.dispatchEvent(new Event('restomanager:hours'));
    }
    return rows;
  };
  const options = {
    gateway, availability: window.RestoAvailability, engine: window.ReservationEngine, mentions, capacity,
    today: () => parisClock.format(new Date()).slice(0, 10),
    now: () => parisClock.format(new Date()).slice(-5),
    online, canWrite: () => canWrite(window.RestoServiceCapabilities), onRefresh: error => {
      if (error) clearReceptionArrival(window,identity);
      onRefresh?.(error);
    },
    details: {
      decode: decodeBookingDetails, encode: encodeBookingDetails, validate: window.ReservationEdit.detail,
    },
  };
  // Nouvelle présentation, sur décision explicite. Tout échec laisse l'espace actuel en place, avec les mêmes options.
  let space = null;
  if (document.querySelector('meta[name="restomanager-reception-desk"]')?.content === 'on') try {
    const desk = await import('../reception-desk/desk-host.mjs?v=lf391desk3-lfrecmentions1');
    if (desk.receptionDeskRequested(window)) space = await desk.openReceptionDesk(window, root, options, contract);
  } catch (error) { window.RestoErrors?.diagnostic('reception-desk', error); }
  if (!ownContext()) { space?.destroy(); return null; }
  space ??= mountReceptionSpace(root, options);
  const listeners = new AbortController();
  const { signal } = listeners;
  const sync = () => space.setOnline();
  window.addEventListener('offline', sync, { signal });
  window.addEventListener('online', sync, { signal });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void space.refresh(); }, { signal });
  window.addEventListener('restomanager:notification-context', () => {
    if (ownContext()) return;
    live = false;
    clearReceptionArrival(window,identity);
    window.RestoSupabaseReady = false;
    window.RestoServiceCapabilities = null;
    window.RestoSharedHours = null;
    window.dispatchEvent(new Event('restomanager:hours'));
    listeners.abort();
    space.destroy();
    if (brandTitle) brandTitle.textContent = originalBrand[0];
    if (brandSubtitle) brandSubtitle.textContent = originalBrand[1];
    document.title = originalBrand[2];
  }, { signal });
  return space;
}

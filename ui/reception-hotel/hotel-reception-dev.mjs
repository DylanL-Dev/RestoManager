import { mountHotelReceptionDesk } from './hotel-reception-desk.mjs';
import { createHotelPinStation } from './hotel-pin-station.mjs';
import { createHotelPostDevice } from './hotel-post-device.mjs';

const on = name => document.querySelector(`meta[name="${name}"]`)?.content === 'on';
if (on('restomanager-hotel-reception') && location.protocol === 'https:') {
  // Second drapeau : noms autorisés et association durable. Éteint, le parcours de #455 est inchangé.
  const listed = on('restomanager-hotel-post');
  if (listed) { // la feuille Réception lit data-theme, pas le réglage de l'appareil
    const dark = matchMedia('(prefers-color-scheme: dark)'), theme = () => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light'; };
    dark.addEventListener('change',theme); theme();
  }
  let pairCode = null;
  if (location.hash.startsWith('#pair=')) { // lien ou QR du Responsable, effacé de l'adresse avant tout appel
    pairCode = location.hash.match(/^#pair=([a-f0-9]{64})$/)?.[1] ?? null;
    history.replaceState(null,'',location.pathname + location.search);
  }
  const reception = mountHotelReceptionDesk(document.getElementById('hotel-reception'),listed
    ? { listed, pairCode, station:createHotelPinStation({ device:createHotelPostDevice() }) } : undefined);
  // Nouveau lien ouvert dans l'onglet déjà présent : relu depuis le début, sinon le code resterait dans l'adresse.
  if (listed) window.addEventListener('hashchange', () => { if (location.hash.startsWith('#pair=')) location.reload(); });
  window.addEventListener('pagehide', event => {
    if (!event.persisted) reception.destroy();
  });
}

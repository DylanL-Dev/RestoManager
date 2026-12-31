import { mountHotelReceptionDesk } from './hotel-reception-desk.mjs';

const enabled = document.querySelector('meta[name="restomanager-hotel-reception"]')?.content === 'on';
if (enabled && location.protocol === 'https:') {
  const reception = mountHotelReceptionDesk(document.getElementById('hotel-reception'));
  window.addEventListener('pagehide', event => {
    if (!event.persisted) reception.destroy();
  });
}

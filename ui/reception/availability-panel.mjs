const messages = Object.freeze({
  available: 'Créneau disponible.',
  fully_booked: 'Créneau complet.',
  incompatible_capacity: 'Pas assez de places pour ce groupe.',
  temporary_hold: 'Créneau momentanément bloqué.',
  room_conflict: 'Cette chambre a déjà une réservation qui chevauche ce créneau.',
  out_of_service: 'Ce créneau est hors service.',
  offline: 'Hors connexion. Disponibilités à revérifier.',
  error: 'Disponibilités non confirmées. Réessayez.',
  syncing: 'Actualisation des disponibilités…',
  checking: 'Vérification du créneau…',
  invalid: 'Renseignez le jour, l’heure et le nombre de couverts.',
});

const withAlternatives = new Set([
  'fully_booked', 'incompatible_capacity', 'temporary_hold', 'room_conflict', 'out_of_service',
]);

function validDate(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + 'T12:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

// Presentation only: the trusted booking adapter supplies the verdict and already checked
// alternatives for the current form. This module never selects tables or computes capacity.
export function receptionAvailabilityView(verdict, verifiedAlternatives = []) {
  const state = Object.hasOwn(messages, verdict?.state) ? verdict.state : 'error';
  const alternatives = [];
  if (withAlternatives.has(state) && Array.isArray(verifiedAlternatives)) {
    const seen = new Set();
    for (const slot of verifiedAlternatives) {
      const { date, time } = slot ?? {};
      if (!validDate(date) || typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) continue;
      const key = date + 'T' + time;
      if (seen.has(key)) continue;
      seen.add(key);
      alternatives.push({ date, time });
    }
  }
  return { state, message: messages[state], alternatives };
}

const dayLabel = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
});

export function createReceptionAvailabilityPanel(root, onChoose) {
  const doc = root.ownerDocument;
  const message = doc.createElement('p');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-atomic', 'true');
  const group = doc.createElement('fieldset');
  group.className = 'rmReceptionAlternatives';
  const title = doc.createElement('legend');
  title.textContent = 'Autres créneaux proposés';
  const options = doc.createElement('div');
  options.className = 'rmReceptionAlternativeOptions';
  group.append(title, options);
  group.hidden = true;
  root.replaceChildren(message, group);
  let current = null;
  let revision = 0;

  return {
    render(verdict, verifiedAlternatives) {
      const next = receptionAvailabilityView(verdict, verifiedAlternatives);
      const signature = JSON.stringify(next);
      if (signature === current) return;
      current = signature;
      const version = ++revision;
      message.textContent = next.message;
      root.dataset.state = next.state;
      const focused = options.contains(doc.activeElement) ? doc.activeElement.dataset.slot : null;
      const buttons = next.alternatives.map(({ date, time }) => {
        const button = doc.createElement('button');
        button.type = 'button';
        button.dataset.slot = date + 'T' + time;
        // Heure d'abord (repère principal à l'accueil), jour ensuite (maquette #361).
        button.textContent = time + ' · ' + dayLabel.format(new Date(date + 'T12:00:00Z'));
        button.addEventListener('click', () => {
          if (revision === version && root.contains(button) && !group.hidden) onChoose({ date, time });
        });
        return button;
      });
      options.replaceChildren(...buttons);
      group.hidden = buttons.length === 0;
      if (focused) {
        const replacement = buttons.find(button => button.dataset.slot === focused);
        if (replacement) replacement.focus();
        else {
          message.tabIndex = -1;
          message.focus();
        }
      }
    },
  };
}

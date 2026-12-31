import { mountPinPad } from '../employee/rm-employee-ui.mjs?v=sess2-lf405-claim1-lf366-policy1';
import { createHotelPinStation } from './hotel-pin-station.mjs';

// Explicitly mount on a dedicated Hotel origin. This handoff shows identity only.
export function mountHotelPinIdentity(root, { station = createHotelPinStation(), mountPad = mountPinPad } = {}) {
  const doc = root.ownerDocument;
  let active = true, pad = null;
  function text(tag, value) { return Object.assign(doc.createElement(tag), { textContent:value }); }
  function button(value, onClick) {
    const node = text('button', value);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }
  function heading(message) {
    root.replaceChildren(text('h2','Réception de l’hôtel'));
    if (message) { const status = text('p',message); status.setAttribute('role','status'); root.append(status); }
  }
  async function lock() {
    pad?.destroy?.(); pad = null;
    heading('Fermeture de la session…');
    const closed = await station.close();
    if (!active) return;
    if (closed) render();
    else { heading('Session masquée. La fermeture serveur reste à confirmer.'); root.append(button('Confirmer la fermeture',lock)); }
  }
  function render(message) {
    if (!active) return;
    heading(message);
    const profile = station.identity;
    if (profile) {
      root.append(text('p',profile.displayName),button('Verrouiller',lock));
      return;
    }
    const paired = station.paired;
    const form = doc.createElement('form'), label = text('label',paired ? 'Référence du profil' : 'Code d’association');
    const input = doc.createElement('input');
    input.autocomplete = 'off'; input.spellcheck = false; input.required = true;
    input.maxLength = paired ? 36 : 64;
    label.append(input);
    const submit = text('button', paired ? 'Saisir le PIN' : 'Associer le poste');
    form.append(label,submit);
    root.append(form);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      const value = input.value.trim(); input.value = '';
      if (!paired) {
        const result = await station.pair(value);
        render(result.ok ? undefined : 'Association indisponible. Demandez un code valide au responsable.');
        return;
      }
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)) { render('Vérifiez la référence fournie par le responsable.'); return; }
      const destination = doc.createElement('div');
      root.replaceChildren(destination);
      pad = mountPad(destination,{
        profile:{ displayName:'Réception de l’hôtel', roleLabel:'Réception' },
        verify:pin => station.open(value,pin),
        onCancel:() => { pad = null; void lock(); },
        onSuccess:() => { pad = null; render(); },
      });
    });
  }
  render();
  return { destroy() { active = false; pad?.destroy?.(); void station.close(); root.replaceChildren(); } };
}

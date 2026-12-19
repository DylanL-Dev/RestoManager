import {bindEmployeeUI,esc,mountPinPad} from './rm-employee-ui.mjs';
import {employeeRequest} from './rm-employee-api.mjs?v=dev-region1';

export async function mountEmployeeManagement(establishmentBody,supabase,userId) {
  const request = employeeRequest(location,async () => {
    const {data} = await supabase.auth.getSession();
    return data.session?.user.id === userId ? data.session.access_token : null;
  });
  let first = await request('list');
  // A transient gateway failure must not permanently hide this panel.
  // Retry only the initial read, never a write or an explicit denial.
  if (!first?.ok && first?.code === 'unavailable' && establishmentBody.isConnected) {
    await new Promise(resolve => setTimeout(resolve,300));
    if (!establishmentBody.isConnected) return;
    first = await request('list');
  }
  if (!first?.ok || !establishmentBody.isConnected) return;

  const doc = establishmentBody.ownerDocument;
  const details = doc.createElement('details');
  details.className = 'managementGroup';
  details.id = 'manageEmployees';
  const summary = doc.createElement('summary');
  summary.className = 'managementGroupHead';
  summary.textContent = 'Équipe et accès';
  const body = doc.createElement('div');
  body.className = 'managementGroupBody rmemp employee-manager';
  const message = doc.createElement('p');
  message.setAttribute('role','status');
  const data = doc.createElement('div');
  const pin = doc.createElement('div');
  const credential = doc.createElement('div');
  details.append(summary,body);
  body.append(message,credential,data,pin);
  establishmentBody.append(details);
  const establishment = establishmentBody.closest('#manageEstablishment');
  establishment?.addEventListener('toggle',()=>{
    if (!establishment.open) details.open = false;
  });
  for (const style of ['ui/tokens.css','ui/employee/rm-employee-ui.css','ui/employee/rm-employee-station.css']) {
    const href = new URL(style,location.href).href;
    if ([...doc.querySelectorAll('link[rel="stylesheet"]')].some(link=>link.href===href)) continue;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    doc.head.append(link);
  }

  let state = first;
  let pad;
  let busy = false;
  let revision = 0;
  let expiration;
  function clearCredential() {
    clearTimeout(expiration);
    credential.replaceChildren();
  }
  function clearPin() {
    pad?.destroy();
    pad = null;
    pin.replaceChildren();
    data.hidden = false;
  }
  function render() {
    if (!details.open) return;
    const ranks = (state.ranks ?? []);
    const rankOptions = current => '<option value="">Aucun rang</option>' + ranks.map(r =>
      `<option value="${esc(r.id)}" ${r.id === current ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
    data.innerHTML = `
      <section><h3>Serveurs</h3>
      <form data-employee-operation="create-profile">
        <label>Nom du serveur <input name="name" maxlength="40" required></label>
        <button class="rmemp-btn" type="submit">Créer et définir le PIN</button>
      </form>
      ${state.profiles.map(profile=>`<section class="employee-manager-row">
        <form data-employee-operation="rename-profile" data-id="${esc(profile.id)}">
          <label>Nom <input name="name" value="${esc(profile.name)}" maxlength="40" required></label>
          <button class="rmemp-btn" type="submit">Renommer</button>
        </form>
        <form data-employee-operation="assign-rank" data-id="${esc(profile.id)}">
          <label>Rang du service <select name="rank" ${state.service?.key ? '' : 'disabled'}>${rankOptions(profile.rank)}</select></label>
          <button class="rmemp-btn" type="submit" ${state.service?.key ? '' : 'disabled'}>Attribuer</button>
        </form>
        <button class="rmemp-btn" type="button" data-rmemp-action="reset-pin" data-id="${esc(profile.id)}">Réinitialiser le PIN</button>
        <button class="rmemp-btn" type="button" data-rmemp-action="revoke-profile" data-id="${esc(profile.id)}">Révoquer le profil</button>
      </section>`).join('')}
      </section><section><h3>Postes</h3>
      <form data-employee-operation="enroll">
        <label>Nom du poste <input name="name" maxlength="40" required></label>
        <button class="rmemp-btn" type="submit">Enrôler un poste</button>
      </form>
      ${state.posts.map(post=>`<div class="employee-manager-row"><strong>${esc(post.name)}</strong> · ${post.state === 'active' ? 'Associé' : post.state === 'expired' ? 'Code expiré' : 'En attente'}
        <button class="rmemp-btn" type="button" data-rmemp-action="rotate-post" data-id="${esc(post.id)}">Réassocier ce poste</button>
        <button class="rmemp-btn" type="button" data-rmemp-action="revoke-post" data-id="${esc(post.id)}">Révoquer ce poste</button></div>`).join('')}
      </section>`;
  }
  async function reload(expected = revision) {
    const next = await request('list');
    if (expected !== revision) return;
    if (!next?.ok) {
      data.replaceChildren();
      message.textContent = 'Gestion des employés indisponible.';
      return;
    }
    state = next;
    render();
  }
  async function change(operation,fields) {
    if (busy) return {ok:false};
    const expected = revision;
    busy = true;
    message.textContent = '';
    try {
      const result = await request(operation,fields);
      if (revision !== expected) return result;
      if (!result?.ok) {
        message.textContent = result?.code === 'no_station'
          ? 'Aucune identité de poste disponible pour cet établissement.'
          : 'Enregistrement indisponible. Actualisez la gestion puis réessayez.';
        return result;
      }
      if (typeof result.pairCode === 'string') {
        clearCredential();
        const label = doc.createElement('label');
        label.textContent = 'Code d’enrôlement. Saisissez-le sur le poste, puis masquez-le. ';
        const field = doc.createElement('input');
        field.readOnly = true;
        field.autocomplete = 'off';
        field.spellcheck = false;
        field.value = result.pairCode;
        const hide = doc.createElement('button');
        hide.type = 'button';
        hide.className = 'rmemp-btn';
        hide.textContent = 'Masquer le code';
        hide.addEventListener('click',clearCredential);
        label.append(field);
        credential.append(label,hide);
        expiration = setTimeout(clearCredential,60000);
      }
      if (!requiresPad(operation)) await reload(expected);
      if (revision === expected) message.textContent = 'Enregistré.';
      return result;
    } finally { busy = false; }
  }
  function askPin(operation,fields,displayName) {
    clearPin();
    data.hidden = true;
    pad = mountPinPad(pin,{
      profile:{displayName,roleLabel:'Définir le PIN du serveur'},
      verify:pinValue=>change(operation,{...fields,pin:pinValue}),
      onSuccess:()=>{clearPin();void reload();},
      onCancel:clearPin
    });
  }
  function confirmRevoke(operation,id,label) {
    if (window.confirm(label)) void change(operation,{id});
  }
  details.addEventListener('toggle',()=>{
    revision++;
    if (details.open) {
      // Read the current service before exposing any editable fields.
      void reload();
    } else {
      clearCredential();
      clearPin();
      data.replaceChildren();
    }
  });
  doc.addEventListener('visibilitychange',()=>{
    if (doc.visibilityState !== 'visible') clearCredential();
  });
  window.addEventListener('pagehide',()=>{
    revision++;
    clearCredential();
    clearPin();
  });
  body.addEventListener('submit',event=>{
    const form = event.target.closest('form[data-employee-operation]');
    if (!form) return;
    event.preventDefault();
    const operation = form.dataset.employeeOperation;
    const fields = Object.fromEntries(new FormData(form));
    if (form.dataset.id) fields.id = form.dataset.id;
    if (operation === 'assign-rank') fields.address = state.service?.day + ':' + state.service?.key;
    if (requiresPad(operation)) askPin(operation,fields,fields.name);
    else void change(operation,fields);
  });
  bindEmployeeUI(data,{
    'reset-pin':el=>{
      const profile = state.profiles.find(row=>row.id === el.dataset.id);
      if (profile) askPin('reset-pin',{id:profile.id},profile.name);
    },
    'revoke-profile':el=>confirmRevoke('revoke-profile',el.dataset.id,'Révoquer le profil et fermer ses sessions ?'),
    'rotate-post':el=>confirmRevoke('rotate-post',el.dataset.id,'Fermer la session et générer un nouveau code d’enrôlement ?'),
    'revoke-post':el=>confirmRevoke('revoke-post',el.dataset.id,'Révoquer le poste et fermer sa session ?')
  });
}

function requiresPad(operation) {
  return operation === 'create-profile' || operation === 'reset-pin';
}

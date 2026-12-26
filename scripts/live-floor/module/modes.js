function setMode(m) {
  if (m === 'edit' && (!canEdit() || S.role !== 'resp' || planFull && !mayUseFullEditor())) return;
  if (mode === 'edit' && m !== 'edit') captureDraft();
  if (mode !== m) hist.length = fut.length = 0;
  paintW = null;
  stopPlay(); mode = m;
  if (m === 'edit') {
    if (!E) openDraft();
    if (!live()) T0 = NOW; place = null; moveRes = null; sel = null; view = 'plan'; $('#vPlan').setAttribute('aria-pressed', true); $('#vTl').setAttribute('aria-pressed', false);
  }
  if (m === 'edit') { $('#pop').replaceChildren(); $('#arrival').replaceChildren(); }
  selE = null; focusW = W_(S.role) && m === 'serve' ? S.role : null; banner(); $('#pop').hidden = true;
  root.querySelectorAll('.nav').forEach(n => n.removeAttribute('aria-current'));
  $(m === 'edit' ? '#navEdit' : '[data-nav=floor]').setAttribute('aria-current', 'page');
  $('#views').style.display = $('#lAlert').style.display = m === 'edit' ? 'none' : '';
  $('.mode').style.display = m === 'edit' ? 'none' : '';
  $('#srcBtn').style.display = '';
  $('#svcName').textContent = m === 'edit' ? 'Gestion · plan de salle' : SV.key ? `${SV.name} · ${hm(SV.s)} – ${hm(SV.e)}` : SV.name;
  $('#timebar').hidden = true; $('#water').hidden = true;
  after(); requestAnimationFrame(() => fit(false));
}
const canEdit = () => Boolean(bridge.restaurant() && (!REAL || snapshot));
root.querySelector('.rail').addEventListener('click', e => {
  const n = e.target.closest('[data-nav]'); if (!n) return;
  if (n.dataset.nav === 'edit') { if (!canEdit() || S.role !== 'resp') return toast('Réservé au compte Restaurant', null, true); return setMode('edit'); }
  if (n.dataset.nav === 'floor') { if (mode === 'edit' && E) toast('Brouillon conservé dans Gestion', null); return setMode('serve'); }
  if (n.dataset.nav === 'quit') return void bridge.exit(false);
  if (n.dataset.nav === 'rush') return void bridge.exit(true);
});
function menuRender() {
  if (!bridge.restaurant()) {
    $('#menu').innerHTML = bridge.employee ? '<button data-sp="quit">Retour au poste</button>' : '<button data-sp="quit">Mode complet</button>';
    return;
  }
  const me = ['resp', 'Restaurant · vous', canEdit() ? 'Tout le service et la gestion du plan' : 'Tout le service', 'var(--brass)', 'RM'];
  const prof = [me, ...S.waiters.map(w => [w.id, `Voir comme ${w.name}`, `Espace serveur · ${TABLES(S).filter(t => t.wt === w.id).length} tables dans son rang`, w.color, w.name[0]])];
  const rankScope = activeRankScope();
  const rankHint = !REAL ? 'Aucun rang défini : ajoutez vos serveurs dans Gestion pour leur créer un espace.'
    : rankScope ? 'Aucun rang pour ce service. Ouvre « Rangs du service » pour répartir les tables.' : '';
  $('#menu').innerHTML = `<h4>Espace</h4>${prof.map(([id, n, d, c, i]) => `<button role="menuitemradio" aria-checked="${S.role === id}" data-prof="${esc(id)}"><i style="background:${c}">${esc(i)}</i><div>${esc(n)}<span>${esc(d)}</span></div></button>`).join('')}
    ${!S.waiters.length && rankHint ? `<p class="hint" style="margin:4px 8px">${esc(rankHint)}</p>` : ''}
    <button class="phone-source" data-sp="source">${I(REAL ? IC.layers : IC.check)}<div>${REAL ? 'Ouvrir la simulation' : 'Revenir au service réel'}<span>${esc(sourceStatus())}</span></div></button>${!REAL ? '<button class="phone-source" data-sp="demo">'+I(IC.users)+'Démo de synchronisation</button>' : ''}
    ${rankScope ? '<button data-sp="ranks">Rangs du service</button>' : ''}${REAL && S.role === 'resp' && window.RestoRoomsQuickAccess?.available?.() ? `<button data-sp="rooms">${I('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>')}Salles du service</button>` : ''}
    <hr><button data-sp="floor">${I('<circle cx="7" cy="7" r="3"/><circle cx="17" cy="7" r="3"/><rect x="4" y="14" width="16" height="6" rx="2"/>')}Live Floor</button>${canEdit() && S.role === 'resp' ? `<button data-sp="edit">${I('<path d="M3 21h6"/><path d="M14.5 4.5l5 5L9 20H4v-5z"/>')}Gestion · disposition du plan</button>` : ''}<button data-sp="rush">${I(IC.swap)}Coup de feu</button><button data-sp="quit">${I('<path d="m15 18-6-6 6-6"/>')}Mode complet</button>`;
}
function fitMenu() {
  const menu=$('#menu');
  menu.style.removeProperty('--lf-menu-shift');
  menu.style.removeProperty('--lf-menu-height');
  if (menu.hidden) return;
  const box=menu.getBoundingClientRect(), gap=8;
  if (phoneMenuQuery.matches) {
    menu.style.setProperty('--lf-menu-height',Math.max(0,(window.visualViewport?.height ?? window.innerHeight)-box.top-gap)+'px');
    return;
  }
  if (window.innerWidth<=900) return;
  const shift=Math.max(gap-box.left, Math.min(0, window.innerWidth-gap-box.right));
  menu.style.setProperty('--lf-menu-shift',shift+'px');
  menu.style.setProperty('--lf-menu-height',Math.max(0,window.innerHeight-box.top-gap)+'px');
}
function toggleMenu(open) {
  const menu=$('#menu'), show=open ?? menu.hidden;
  if (show) menuRender();
  menu.hidden=!show; $('#meBtn').setAttribute('aria-expanded',show);
  if (show) {
    fitMenu();
    window.addEventListener('resize',fitMenu);
    window.visualViewport?.addEventListener('resize',fitMenu);
  } else {
    window.removeEventListener('resize',fitMenu);
    window.visualViewport?.removeEventListener('resize',fitMenu);
  }
}
$('#meBtn').onclick = e => { e.stopPropagation(); toggleMenu(); };
root.addEventListener('click', e => { if (!e.target.closest('.me')) toggleMenu(false); });
root.addEventListener('keydown', e => {
  if (e.key!=='Escape' || $('#menu').hidden) return;
  e.preventDefault(); e.stopImmediatePropagation();
  toggleMenu(false);
  $('#meBtn').focus();
});
$('#menu').addEventListener('click', e => {
  const p = e.target.closest('[data-prof]'), sp = e.target.closest('[data-sp]');
  if (p) { S.role = p.dataset.prof; roleUI(); toggleMenu(false); if (S.role !== 'resp' && mode === 'edit') setMode('serve'); else after(); const w = W_(S.role); toast(w ? `Espace de ${w.name} : ses tables en premier, gestion masquée` : 'Espace Restaurant : tout le service', null); }
  if (sp) {
    toggleMenu(false);
    if (sp.dataset.sp === 'ranks') return void openRankEditor();
    // RM-DESIGN-01-ROOMS-RACCORD: responsible quick access, dialog kept inside the Live Floor (fullscreen) tree.
    if (sp.dataset.sp === 'rooms') return void (window.RestoRoomsQuickAccess?.open(lfEl, $('#meBtn')) || toast('Salles indisponibles : synchronisation ou droits à vérifier.', null));
    if (sp.dataset.sp === 'source' || sp.dataset.sp === 'demo') {
      if (!bridge.restaurant() || !phoneMenuQuery.matches) return;
      if (sp.dataset.sp === 'ranks') return void openRankEditor();
    if (sp.dataset.sp === 'source') setSource(!REAL);
      else if (!REAL) $('#demo').click();
      $('#meBtn').focus({preventScroll:true});
      return;
    }
    if (sp.dataset.sp === 'quit' || sp.dataset.sp === 'rush') return void bridge.exit(sp.dataset.sp === 'rush'); sp.dataset.sp === 'edit' ? setMode('edit') : setMode('serve'); }
});
function roleUI() {
  const w = W_(S.role);
  $('#meI').textContent = w ? w.name[0] : 'RM'; $('#meI').style.background = w ? w.color : ''; $('#meT').textContent = w ? `${w.name} · serveur` : bridge.restaurant() ? 'Restaurant' : bridge.employee ? 'Serveur' : 'Réception';
  $('[data-nav=rush]').hidden = !bridge.restaurant();
  $('#navEdit').style.display = w || !canEdit() ? 'none' : ''; focusW = w ? w.id : null; side = w ? 'mine' : 'arr';
  ACT.length = 0; const others = S.waiters.filter(x => x.id !== S.role); ACT.push(...(others.length ? others : [{name:'Julie', color:'#a78bfa'}, {name:'Martin', color:'#f472b6'}]).slice(0, 2).map((x, i) => ({n:x.name, d:i ? 'téléphone' : 'tablette', c:x.color})));
}
/* Thème : celui de RestoManager (html[data-theme] + préférence de l'app) */
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
function theme(t) {
  if (t) bridge.theme(t);
  const dark = isDark(); $('#lf').dataset.theme = dark ? 'dark' : 'light';
  $('#themeBtn').innerHTML = dark ? I('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>') + '<span class="thl">Clair</span>' : I('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>') + '<span class="thl">Sombre</span>';
  $('#themeBtn').setAttribute('aria-label', dark ? 'Passer en thème clair' : 'Passer en thème sombre');
}
$('#themeBtn').onclick = () => { theme(isDark() ? 'light' : 'dark'); render(); };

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
  root.querySelectorAll('[data-nav]').forEach(n => n.removeAttribute('aria-current'));
  $(m === 'edit' ? '#navEdit' : '[data-nav=floor]').setAttribute('aria-current', 'page');
  $('#views').style.display = $('#lAlert').style.display = m === 'edit' ? 'none' : '';
  $('.mode').style.display = m === 'edit' ? 'none' : '';
  $('#svcName').textContent = m === 'edit' ? 'Gestion · plan de salle' : SV.key ? `${SV.name} · ${hm(SV.s)} – ${hm(SV.e)}` : SV.name;
  $('#timebar').hidden = true; $('#water').hidden = true;
  after(); requestAnimationFrame(() => fit(false));
}
const canEdit = () => Boolean(bridge.restaurant() && (!REAL || snapshot));
// Une seule écoute pour les modes (Tables, Live Floor, Coup de feu), le menu principal et Gestion.
root.addEventListener('click', e => {
  const go = e.target.closest('[data-page]'), n = e.target.closest('[data-nav]');
  if (go) return leaveTo(GO[go.dataset.page], () => bridge.go?.(go.dataset.page), go);
  if (!n) return;
  if (n.dataset.nav === 'edit') { if (!canEdit() || S.role !== 'resp') return toast('Réservé au compte Restaurant', null, true); return setMode('edit'); }
  if (n.dataset.nav === 'floor') { if (mode === 'edit' && E) toast('Brouillon de disposition conservé', null); return setMode('serve'); }
  if (n.dataset.nav === 'quit') return leaveTo(homeLabel(), () => bridge.exit(false), n);
  if (n.dataset.nav === 'rush') return leaveTo('Coup de feu', () => bridge.exit(true), n);
});
const GO = {tables:'Tables', reservations:'Réservations', reservationForm:'Ajouter un client', passages:'Passages', administration:'Gestion'};
/* Ces écrans travaillent toujours sur le service réel : depuis la simulation, la sortie est annoncée. */
function leaveTo(name, run, from) { if (REAL) run(); else confirmLeave(name, run, from); }
const wideNav = matchMedia('(min-width:1024px)');
const menuItem = (sp, icon, title, note = '', cls = '') => `<button type="button"${cls ? ` class="${cls}"` : ''} data-sp="${sp}">${I(icon)}<div>${title}${note ? `<span>${esc(note)}</span>` : ''}</div></button>`;
const MI = {
  back:'<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>', ranks:IC.team, edit:'<path d="M3 21h6"/><path d="M14.5 4.5l5 5L9 20H4v-5z"/>',
  rooms:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  bell:'<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>',
  gear:'<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>', moon:'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>'
};
const homeLabel = () => bridge.employee ? 'Retour au poste' : bridge.restaurant() ? 'Tables' : 'Retour à l’accueil';
/* Le menu ne répète pas une commande déjà affichée : les modes restent dans la barre horizontale. */
function menuRender() {
  const themeRow = planFull ? menuItem('theme', isDark() ? MI.sun : MI.moon, isDark() ? 'Thème clair' : 'Thème sombre') : '';
  if (!bridge.restaurant()) {
    $('#menu').innerHTML = menuItem('quit', MI.back, homeLabel()) + themeRow;
    return;
  }
  const me = ['resp', 'Restaurant · vous', canEdit() ? 'Tout le service et la gestion du plan' : 'Tout le service', '', LF_MARK];
  const prof = [me, ...S.waiters.map(w => [w.id, `Voir comme ${w.name}`, `Espace serveur · ${TABLES(S).filter(t => t.wt === w.id).length} tables dans son rang`, w.color, esc(w.name[0])])];
  const rankScope = activeRankScope(), resp = S.role === 'resp';
  const rankHint = !REAL ? 'Aucun rang défini : ajoutez vos serveurs dans Disposition pour leur créer un espace.'
    : rankScope ? 'Aucun rang pour ce service. Ouvre « Rangs du service » pour répartir les tables.' : '';
  $('#menu').innerHTML = `<h4>Espace</h4>${prof.map(([id, n, d, c, i]) => `<button type="button" role="menuitemradio" aria-checked="${S.role === id}" data-prof="${esc(id)}"><i${c ? ` style="background:${c}"` : ' class="lfs-mark"'}>${i}</i><div>${esc(n)}<span>${esc(d)}</span></div></button>`).join('')}
    ${!S.waiters.length && rankHint ? `<p class="hint">${esc(rankHint)}</p>` : ''}
    <h4>Source affichée</h4><p class="lfs-now" data-real="${REAL}"><i></i>${esc(sourceStatus())}</p>
    ${menuItem('source', REAL ? IC.layers : IC.check, REAL ? 'Ouvrir la simulation' : 'Revenir au service réel', REAL ? 'Données fictives, séparées du service réel' : 'Réservations et tables du restaurant')}
    ${!REAL ? menuItem('demo', IC.users, 'Démo de synchronisation', 'Deux collègues fictifs', 'phone-source') : ''}
    <h4>Service et gestion</h4>
    ${rankScope ? menuItem('ranks', MI.ranks, 'Rangs du service') : ''}${REAL && resp && window.RestoRoomsQuickAccess?.available?.() ? menuItem('rooms', MI.rooms, 'Salles du service') : ''}
    ${canEdit() && resp && mode === 'serve' && !planFull && !wideNav.matches ? menuItem('edit', MI.edit, 'Disposition du plan') : ''}
    ${bridge.go && resp && (planFull || !wideNav.matches) ? menuItem('manage', MI.gear, 'Gestion du restaurant', 'Vous retrouverez cette vue au retour') : ''}
    ${bridge.notifications && planFull ? menuItem('bell', MI.bell, 'Notifications') : ''}${themeRow}`;
}
function fitMenu() {
  const menu=$('#menu');
  menu.style.removeProperty('--lf-menu-shift');
  menu.style.removeProperty('--lf-menu-height');
  if (menu.hidden) return;
  const box=menu.getBoundingClientRect(), gap=8;
  const shift=Math.max(gap-box.left, Math.min(0, window.innerWidth-gap-box.right));
  menu.style.setProperty('--lf-menu-shift',shift+'px');
  menu.style.setProperty('--lf-menu-height',Math.max(0,(window.visualViewport?.height ?? window.innerHeight)-box.top-gap)+'px');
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
      if (!bridge.restaurant()) return;
      if (sp.dataset.sp === 'source') setSource(!REAL);
      else if (!REAL) $('#demo').click();
      $('#meBtn').focus({preventScroll:true});
      return;
    }
    if (sp.dataset.sp === 'manage') return leaveTo(GO.administration, () => bridge.go?.('administration'), $('#meBtn'));
    if (sp.dataset.sp === 'bell') return void bridge.notifications?.();
    if (sp.dataset.sp === 'theme') { theme(isDark() ? 'light' : 'dark'); render(); return $('#meBtn').focus({preventScroll:true}); }
    if (sp.dataset.sp === 'quit') return void bridge.exit(false);
    if (sp.dataset.sp === 'edit') setMode('edit');
  }
});
function roleUI() {
  const w = W_(S.role);
  const badge = $('#meI');
  if (w) { badge.textContent = w.name[0]; badge.style.background = w.color; } else { badge.innerHTML = LF_MARK; badge.style.background = ''; }
  badge.classList.toggle('lfs-mark', !w);
  $('#meT').textContent = w ? `${w.name} · serveur` : bridge.restaurant() ? 'Restaurant' : bridge.employee ? 'Serveur' : 'Réception';
  $('#meBtn').setAttribute('aria-label', 'Menu Live Floor · ' + $('#meT').textContent);
  $('#navHome').textContent = homeLabel();
  lfEl.toggleAttribute('data-guest', !bridge.restaurant());
  $('[data-nav=rush]').hidden = !bridge.restaurant();
  $('[data-page=administration]').hidden = Boolean(w); // vue d'un serveur : présentation seule, les droits du compte ne changent pas
  $('#navEdit').style.display = w || !canEdit() ? 'none' : ''; focusW = w ? w.id : null; side = w ? 'mine' : 'arr';
  ACT.length = 0; const others = S.waiters.filter(x => x.id !== S.role); ACT.push(...(others.length ? others : [{name:'Julie', color:'#a78bfa'}, {name:'Martin', color:'#f472b6'}]).slice(0, 2).map((x, i) => ({n:x.name, d:i ? 'téléphone' : 'tablette', c:x.color})));
}
/* Thème : celui de l'application (html[data-theme] + préférence de l'app) */
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
function theme(t) {
  if (t) bridge.theme(t);
  const dark = isDark(); $('#lf').dataset.theme = dark ? 'dark' : 'light';
  $('#themeBtn').innerHTML = dark ? I('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>') : I('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>');
  $('#themeBtn').setAttribute('aria-label', dark ? 'Passer en thème clair' : 'Passer en thème sombre');
}
$('#themeBtn').onclick = () => { theme(isDark() ? 'light' : 'dark'); render(); };

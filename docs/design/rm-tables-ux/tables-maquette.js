'use strict';
/* RM-TABLES-UX — maquette V2 autonome. Données fictives, aucun réseau, aucun stockage.
   Ce fichier illustre les écrans et les parcours : ce n'est pas du code à intégrer. */
const NOW = 20 * 60 + 12, DUREE = 90, PRESENCE = 20; // PRESENCE : PRESENCE_MINUTES dans service-v3-express-data.mjs
const mn = h => { const [a, b] = h.split(':'); return a * 60 + +b; };
const dur = m => m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const ic = n => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;
const RANGS = {A: ['Lina', '#e8b86d'], B: ['Noé', '#63c7d8'], C: ['Sam', '#b79bea'], D: ['Inès', '#f09a8a']};
const SEATS = [2, 2, 4, 4, 6, 2, 2, 4, 8, 4, 2, 2];

function seed(vide) {
  const T = SEATS.map((n, i) => ({id: String(i + 1), n, room: 'Grande salle', rang: 'ABC'[Math.floor(i / 4)]}));
  T.push({id: '21', n: 4, room: 'Véranda', rang: 'D'}, {id: '22', n: 4, room: 'Véranda', rang: 'D'}, {id: '23', n: 4, room: 'Véranda', rang: 'D'}, {id: '24', n: 2, room: 'Véranda', rang: 'D'});
  const R = [
    ['Dubois', 2, '19:15', ['1'], 1, {hab: 1}], ['Bernard', 4, '19:45', ['3'], 1, {occ: 'birthday'}],
    ['Martin', 4, '20:15', ['4'], 0, {al: 'Noix', vip: 1}], ['Moreau', 5, '19:30', ['5'], 1, {}],
    ['Petit', 2, '18:35', ['6'], 1, {}], ['Leroy', 2, '20:15', ['7'], 0, {ch: '214', by: 'Noé'}],
    ['Haddad', 8, '20:45', ['9'], 0, {occ: 'other', note: 'Départ en retraite'}], ['Fontaine', 3, '20:00', ['10'], 1, {vip: 1, hab: 1, al: 'Gluten'}],
    ['Garnier', 2, '19:50', ['11'], 0, {ch: '305'}], ['Rossi', 7, '19:45', ['21', '22'], 1, {occ: 'wedding'}],
    ['Nguyen', 2, '20:15', ['24'], 0, {hab: 1}], ['Lambert', 3, '21:00', null, 0, {ch: '118'}]
  ].map(([name, pax, h, tables, seated, x], i) => ({id: 'r' + i, name, pax, time: mn(h), tables, seated: !!seated, dur: DUREE, ...x}));
  return {T, R: vide ? [] : R};
}

const OCC = {birthday: ['cake', 'rose', 'Anniversaire'], wedding: ['heart', 'rose', 'Anniversaire de mariage'], other: ['party-popper', 'violet', 'Autre occasion']};
/** Repères client. Ordre identique à lf-guest-mentions.mjs : allergie, VIP, habitué, occasion. */
function marks(r, full, part = 'tout') {
  const o = [];
  if (r.al && part !== 'icones') o.push(`<li class="mk al1">${ic('triangle-alert')}Allergie : ${esc(r.al)}</li>`);
  const add = (i, c, l) => o.push(`<li class="mk ${c}${full ? '' : ' ico'}" title="${esc(l)}">${ic(i)}<span${full ? '' : ' class="sr"'}>${esc(l)}</span></li>`);
  if (part === 'allergie') return o.length ? `<ul class="marks" aria-label="Allergie">${o.join('')}</ul>` : '';
  if (r.vip) add('crown', 'gold', 'VIP');
  if (r.hab) add('star', 'blue', 'Habitué');
  if (r.occ) add(OCC[r.occ][0], OCC[r.occ][1], r.note || OCC[r.occ][2]);
  return o.length ? `<ul class="marks" aria-label="Informations client">${o.join('')}</ul>` : '';
}

const VUES = {
  responsable: {nom: 'Service partagé', role: 'Responsable', ini: 'RS', c: '#e8b86d', nav: 1, stats: 1},
  accueil: {nom: 'Camille', role: 'Accueil, tout le service', ini: 'CA', c: '#e8b86d', poste: 1},
  serveur: {nom: 'Noé', role: 'Serveur, rang B', ini: 'NO', c: RANGS.B[1], poste: 1, rang: 'B'},
  reception: {nom: 'Louise', role: 'Réception hôtel', ini: 'LO', c: '#a9cbff', poste: 1}
};

class Maquette {
  constructor(el, o = {}) {
    this.el = el; el.classList.add('tx');
    this.o = {vue: 'responsable', theme: 'light', etat: 'normal', fs: false, ...o};
    this.reset();
    el.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) this.act(b.dataset.a, b.dataset.v); else if (e.target.classList.contains('shade')) { this.sel = null; this.draw(); } });
    el.addEventListener('keydown', e => { if (e.key === 'Escape' && this.sel) { this.sel = null; this.draw(); } });
    new ResizeObserver(() => { const w = this.size(); if (w !== this.w) this.draw(); }).observe(el);
  }
  size() { const w = this.el.offsetWidth; return w < 600 ? 0 : w < 1024 ? 1 : w < 1280 ? 2 : 3; }
  set(o) { const vide = this.o.etat; Object.assign(this.o, o); if (o.vue || (o.etat && o.etat !== vide)) this.reset(); this.draw(); }
  reset() { Object.assign(this, seed(this.o.etat === 'vide')); this.room = this.o.vue === 'serveur' ? 'Grande salle' : 'Grande salle'; this.f = 'Toutes'; this.sel = null; this.mine = null; this.pin = ''; this.all = false; this.rush = false; this.rp = 'suivi'; this.choix = null; this.sure = false; this.msg = null; this.draw(); }
  get v() { return VUES[this.o.vue]; }
  get off() { return this.o.etat === 'horsligne'; }

  /** Mêmes règles que state() dans rm-livefloor.js : « À vérifier » seulement après la fin prévue. */
  st(t) {
    const rs = this.R.filter(r => r.tables?.includes(t.id)).sort((a, b) => b.seated - a.seated || a.time - b.time), r = rs[0];
    if (!r) return {k: 'free'};
    if (r.seated) { const fin = r.time + r.dur, d = NOW - fin; return d >= 0 ? {k: 'over', r, d} : {k: 'seated', r, left: -d, p: Math.max(3, (NOW - r.time) / r.dur * 100)}; }
    if (NOW - r.time >= PRESENCE) return {k: 'late', r, d: NOW - r.time};
    return r.time - NOW <= 15 ? {k: 'soon', r} : {k: 'later', r};
  }
  visible() { return this.v.rang ? this.T.filter(t => t.rang === this.v.rang) : this.T; }

  act(a, v) {
    const r = this.R.find(x => x.id === v), say = m => { this.msg = m; clearTimeout(this.tm); this.tm = setTimeout(() => { this.msg = null; this.draw(); }, 2600); };
    if (a === 'open') { this.sel = v; this.choix = null; this.sure = false; }
    else if (a === 'openr') { this.sel = r.tables ? r.tables[0] : v; this.choix = null; this.sure = false; }
    else if (a === 'close') this.sel = null;
    else if (a === 'room') this.room = v;
    else if (a === 'f') this.f = v;
    else if (a === 'all') this.all = !this.all;
    else if (a === 'fs') this.o.fs = !this.o.fs;
    else if (a === 'rush') this.rush = !this.rush;
    else if (a === 'rp') this.rp = v;
    else if (a === 'claim') { r.moi = true; this.sel = null; say('Vous accompagnez ' + r.name); }
    else if (a === 'unclaim') { r.moi = false; this.sel = null; say('Prise en charge annulée'); }
    else if (a === 'choix') this.choix = v;
    else if (a === 'seat') { const t = this.choix || r.tables?.[0]; if (t && t !== r.tables?.[0]) r.tables = [t]; Object.assign(r, {seated: true, time: NOW, moi: false}); this.just = r.tables[0]; this.sel = null; this.choix = null; say(`${r.name} installé, table ${r.tables.join(' + ')}`); }
    else if (a === 'sure') this.sure = true;
    else if (a === 'free') { this.R = this.R.filter(x => x !== r); this.just = r.tables[0]; this.sel = null; say('Table ' + r.tables.join(' + ') + ' libérée'); }
    else if (a === 'plus') { r.dur = NOW - r.time + 15; this.just = r.tables[0]; this.sel = null; say('15 minutes de plus'); }
    else if (a === 'noshow') { this.R = this.R.filter(x => x !== r); this.sel = null; say(r.name + ' marqué absent'); }
    else if (a === 'walk') { const t = this.T.find(x => x.id === v); this.R.push({id: 'p' + Date.now(), name: 'Passage', pax: t.n, time: NOW, tables: [v], seated: true, dur: DUREE}); this.just = v; this.sel = null; say('Passage installé, table ' + v); }
    else if (a === 'pin') { this.pin = v === 'x' ? this.pin.slice(0, -1) : (this.pin + '•').slice(0, 4); if (this.pin.length === 4) { this.o.etat = 'normal'; this.pin = ''; } }
    else if (a === 'lock') { this.o.etat = 'pin'; this.sel = null; }
    else if (a === 'retry') this.o.etat = 'normal';
    else return;
    this.draw();
  }

  draw() {
    this.w = this.size(); const {el, o, v} = this, y = el.querySelector('.main')?.scrollTop || 0;
    const opened = [...el.querySelectorAll('details[open]')].map(d => d.id), foc = document.activeElement?.closest?.('.tx') === el ? [document.activeElement.dataset.a, document.activeElement.dataset.v] : null;
    el.dataset.theme = o.theme; el.classList.toggle('fs', o.fs);
    const pin = o.etat === 'pin';
    el.innerHTML = this.head(pin) + (pin ? this.pinHTML() : `<div class="body">${v.nav ? this.side() : ''}<main class="main">${this.main()}</main></div>${v.nav ? this.tabs() : ''}`)
      + (this.sel && !pin ? '<div class="shade"></div>' + this.sheet() : '') + (this.msg ? `<div class="toast" role="status">${ic('check')}${esc(this.msg)}</div>` : '');
    opened.forEach(i => { const d = el.querySelector('#' + i); if (d) d.open = true; });
    const m = el.querySelector('.main'); if (m) m.scrollTop = y;
    if (this.sel && this.sel !== this.was) el.querySelector('.sheet .x')?.focus({preventScroll: true});
    else if (foc?.[0]) [...el.querySelectorAll(`[data-a="${foc[0]}"]`)].find(b => b.dataset.v === foc[1])?.focus({preventScroll: true});
    this.was = this.sel; this.just = null;
  }

  modes(low) { return `<div class="modes${low ? ' low' : ''}" role="group" aria-label="Affichage du service" data-guide="acces-rapide"><button aria-current="page">${ic('layout-grid')}Tables</button><button>${ic('map')}Live Floor</button><button class="hot" data-a="rush" aria-pressed="${this.rush}">${ic('zap')}Coup de feu</button></div>`; }
  head(pin) {
    const v = this.v, hotel = this.o.vue === 'reception', w = this.w;
    const s = this.off ? ['off', 'Hors ligne'] : this.o.etat === 'chargement' ? ['off', 'Synchronisation'] : ['', 'À jour'];
    const sync = `<span class="sync ${s[0]}" role="status" data-guide="sync"><i></i>${w ? s[1] : `<span class="sr">${s[1]}</span>`}</span>`;
    const who = `<button class="who" aria-label="${esc(v.nom)}, ${esc(v.role)}"><span class="ava" style="background:${v.c}">${v.ini}</span>${w > 2 ? `<span>${esc(v.nom)}<small>${esc(v.role)}</small></span>` : ''}</button>`;
    return `<header class="top"><div class="logo">${ic('chef-hat')}<span${w === 0 ? ' class="sr"' : ''}>LiveFloor</span></div>
      ${v.nav && w > 1 ? `<label class="find">${ic('search')}<input aria-label="Rechercher" placeholder="Client, chambre, table"></label>` : ''}
      ${!hotel && !pin && w > 1 ? this.modes() : ''}<span class="clock">20:12</span>${sync}
      ${v.nav && w < 2 ? `<button class="ib" aria-label="Rechercher">${ic('search')}</button>` : ''}
      ${!hotel && !pin && w ? `<button class="ib" data-a="fs" aria-label="${this.o.fs ? 'Quitter le plein écran' : 'Plein écran'}">${ic(this.o.fs ? 'minimize' : 'maximize')}</button>` : ''}
      ${v.nav && w > 1 ? `<button class="ib" aria-label="Aide">${ic('circle-question-mark')}</button>` : ''}
      ${pin ? '' : `<button class="ib" aria-label="Notifications, 2 non lues">${ic('bell')}<b>2</b></button>`}
      ${v.poste && !pin ? `<button class="ib" data-a="lock" aria-label="Verrouiller">${ic('lock-keyhole')}</button>` : ''}${pin ? '' : who}</header>`;
  }
  nav() { return [['layout-grid', 'Tables'], ['calendar-days', 'Réservations', this.R.filter(r => !r.seated).length], ['user-plus', this.w === 3 ? 'Ajouter un client' : 'Ajouter'], ['utensils-crossed', 'Passages'], ['settings', 'Gestion']]; }
  side() { return `<nav class="side" aria-label="Principale">${this.nav().map(([i, l, n], k) => `<button${k ? '' : ' aria-current="page"'}>${ic(i)}<span>${l}</span>${n ? `<b>${n}</b>` : ''}</button>`).join('')}</nav>`; }
  tabs() { return `<nav class="tabs" aria-label="Principale">${this.nav().map(([i, l, n], k) => `<button${k ? '' : ' aria-current="page"'}>${ic(i)}<span>${l}</span>${n ? `<b>${n}</b>` : ''}</button>`).join('')}</nav>`; }

  main() {
    const {o, v} = this;
    if (o.vue === 'reception') return this.reception();
    const low = this.w < 2 ? this.modes(true) : '';
    if (o.etat === 'chargement') return low + `<p class="sr" role="status">Chargement du service</p><div class="sk" style="height:150px"></div><div class="grid">${'<div class="sk" style="height:142px"></div>'.repeat(8)}</div>`;
    if (o.etat === 'erreur') return low + `<div class="alert bad" role="alert">${ic('triangle-alert')}<div><b>Le service n’a pas pu être chargé</b>Vos réservations ne sont pas perdues. Vérifiez la connexion, puis réessayez.</div><button class="btn s" data-a="retry">${ic('refresh-cw')}Réessayer</button></div>`;
    const off = this.off ? `<div class="alert" role="status">${ic('wifi-off')}<div><b>Hors ligne, consultation seule</b>Dernière mise à jour à 20:08. Les actions reviennent avec la connexion.</div></div>` : '';
    const rest = v.stats && !o.fs ? `<div class="cols">${this.suite()}${this.suivi()}${this.capa()}</div>` : `<div class="cols">${this.suite()}</div>`;
    return low + off + this.arrivees() + `<div class="work${o.fs ? ' fs-g' : ''}">${this.tables()}${rest}</div>` + (v.stats && !o.fs ? this.stats() : '');
  }

  attendus() {
    const mine = this.v.rang; let l = this.R.filter(r => !r.seated).sort((a, b) => a.time - b.time);
    if (mine) l = l.filter(r => r.tables && this.T.find(t => t.id === r.tables[0]).rang === mine);
    return l;
  }
  arrivees() {
    const l = this.attendus().filter(r => NOW - r.time < PRESENCE);
    const busy = this.visible(), sts = busy.map(t => this.st(t)), seated = new Set(sts.filter(s => s.k === 'seated' || s.k === 'over').map(s => s.r)), nb = k => new Set(sts.filter(s => k.includes(s.k)).map(s => s.r)).size;
    const kp = `<div class="kp"><div><b>${[...seated].reduce((a, r) => a + r.pax, 0)}</b>installés</div><div><b>${this.attendus().reduce((a, r) => a + r.pax, 0)}</b>attendus</div><div><b>${nb(['over', 'late'])}</b>à vérifier</div><div><b>${busy.filter((t, i) => !['seated', 'over'].includes(sts[i].k)).reduce((a, t) => a + t.n, 0)}</b>${this.w ? 'places ' : ''}libres</div></div>`;
    if (!l.length) return `<section class="arr" data-guide="arrivees"><header><h2>Aucune arrivée à venir</h2></header>${kp}</section>`;
    const h = l[0].time, g = l.filter(r => r.time === h), show = this.w === 0 && !this.all ? g.slice(0, 2) : g, m = h - NOW;
    return `<section class="arr" aria-label="Prochaines arrivées" data-guide="arrivees"><header><h2>À ${Math.floor(h / 60)}:${String(h % 60).padStart(2, '0')}</h2><span>${g.length} arrivée${g.length > 1 ? 's' : ''}${this.w ? `, ${g.reduce((a, r) => a + r.pax, 0)} couverts` : ''}</span><span class="in">${m > 0 ? 'dans ' + dur(m) : 'maintenant'}</span>${this.w ? kp : g.length > 2 ? `<button class="more" data-a="all" aria-expanded="${this.all}">${this.all ? 'Réduire' : `Voir les ${g.length}`}</button>` : ''}</header>
      <div class="al">${show.map(r => this.arr(r)).join('')}</div>${this.w ? '' : kp}</section>`;
  }
  arr(r) {
    const d = this.off ? ' disabled' : '', t = r.tables?.[0], pris = r.by && !(this.v.rang && this.v.nom === r.by);
    const act = pris ? `<p class="taken">${ic('lock-keyhole')}${esc(r.by)} l’accompagne</p>`
      : r.moi || r.by ? `<div class="acts"><button class="btn s" data-a="openr" data-v="${r.id}"${d}>Installer</button></div>`
      : `<button class="btn s" data-a="claim" data-v="${r.id}"${d}>${ic('walk')}Je l’accompagne</button>`;
    return `<article class="ar${(r.moi || r.by) && !pris ? ' mine' : ''}"><div><strong>${esc(r.name)}, ${r.pax} pers.</strong><small>${t ? `${this.w ? 'Table ' : 'T'}${t} proposée` : 'Table à choisir'}${r.ch ? `, ${this.w ? 'chambre' : 'ch.'} ${r.ch}` : ''}</small></div>${r.al || r.vip || r.hab || r.occ ? marks(r, false) : ''}${act}</article>`;
  }

  tables() {
    const vis = this.visible(), rooms = [...new Set(vis.map(t => t.room))], room = rooms.includes(this.room) ? this.room : rooms[0];
    const inR = vis.filter(t => t.room === room).map(t => ({t, s: this.st(t)})).filter(({t, s}) => !(s.r?.tables?.length > 1 && s.r.tables[0] !== t.id));
    const F = {Toutes: () => 1, Libres: s => ['free', 'later'].includes(s.k), Attendus: s => ['soon', 'later', 'late'].includes(s.k), Présents: s => ['seated', 'over'].includes(s.k), 'À vérifier': s => ['over', 'late'].includes(s.k)};
    const l = inR.filter(x => F[this.f](x.s));
    return `<section class="box" aria-label="Tables" data-guide="tables"><div class="hd">${this.v.rang ? `<h2>Mon rang ${this.v.rang}</h2>` : `<div class="seg" role="group" aria-label="Salle">${rooms.map(n => `<button data-a="room" data-v="${n}" aria-pressed="${n === room}">${n}</button>`).join('')}</div>`}
      <div class="seg f" role="group" aria-label="Filtrer" data-guide="filtres" style="margin-left:auto">${Object.keys(F).filter(n => this.w || n !== 'Présents').map(n => `<button data-a="f" data-v="${n}" aria-pressed="${n === this.f}">${n} <b>${inR.filter(x => F[n](x.s)).length}</b></button>`).join('')}</div></div>
      ${l.length ? `<div class="grid">${l.map(x => this.card(x)).join('')}</div>` : `<div class="empty">${ic('check')}<h3>Aucune table dans ce filtre</h3><button class="btn s" data-a="f" data-v="Toutes">Voir toutes les tables</button></div>`}</section>`;
  }
  card({t, s}) {
    const r = s.r, duo = r?.tables?.length > 1, d = this.off ? ' disabled' : '', [who, col] = RANGS[t.rang], pris = r?.by && !(this.v.rang && this.v.nom === r.by), moi = (r?.moi || r?.by) && !pris;
    const L = {free: 'Libre', later: 'Libre', soon: 'Attendus', late: 'Présence ?', seated: 'Présents', over: 'À vérifier'}[s.k];
    const hh = r && Math.floor(r.time / 60) + ':' + String(r.time % 60).padStart(2, '0');
    const nm = !r ? 'Disponible' : s.k === 'later' ? `Jusqu’à ${hh}` : `${esc(r.name)}, ${r.pax} pers.`;
    const sb = {free: `${t.n} places`, later: r && `Puis ${esc(r.name)}, ${r.pax} pers.`, soon: `Prévus à ${hh}`, late: `Retard de ${dur(s.d || 0)}`, seated: `Reste ${dur(s.left || 0)}`, over: `${this.w ? 'Fin dépassée' : 'Dépassé'} de ${dur(s.d || 0)}`}[s.k];
    const ft = s.k === 'free' ? `<button class="btn" data-a="walk" data-v="${t.id}"${d}>${ic('user-plus')}Passage</button>`
      : s.k === 'soon' ? (pris ? `<p class="sb">${esc(r.by)} l’accompagne</p>` : moi ? `<button class="btn p" data-a="openr" data-v="${r.id}"${d}>Installer</button>` : `<button class="btn p" data-a="claim" data-v="${r.id}"${d}>${this.w === 0 || this.w === 3 ? '' : ic('walk')}Je l’accompagne</button>`)
      : s.k === 'over' || s.k === 'late' ? `<button class="btn w" data-a="open" data-v="${t.id}"${d}>${s.k === 'over' ? 'Vérifier le départ' : 'Vérifier'}</button>`
      : s.k === 'seated' ? `<div class="gg" role="img" aria-label="Repas commencé il y a ${dur(NOW - r.time)} sur ${dur(r.dur)}"><i style="width:${s.p}%"></i></div>` : '';
    return `<article class="tb ${s.k}${duo ? ' duo' : ''}${moi ? ' mine' : ''}${this.sel === t.id ? ' sel' : ''}${this.just === t.id ? ' just' : ''}${this.rush && ['free', 'later', 'seated'].includes(s.k) ? ' dim' : ''}" data-guide="table">
      <div class="r1"><h3>${duo ? `<span>${r.tables[0]}</span>${ic('link-2')}<span>${r.tables[1]}</span><b class="sr">Tables fusionnées</b>` : `Table ${t.id}`}</h3><span class="st">${L}</span></div>
      <button class="open nm" data-a="open" data-v="${t.id}" style="text-align:left" aria-label="Table ${duo ? r.tables.join(' et ') : t.id}, ${L}, ${nm}. Ouvrir la fiche">${nm}</button><p class="sb">${sb}</p>
      ${r && s.k !== 'later' ? marks(r, false, 'allergie') : ''}<div class="ft">${ft}${this.v.rang && !(r && s.k !== 'later' && (r.vip || r.hab || r.occ)) ? '' : `<div class="r1 bas">${this.v.rang ? '<span></span>' : `<p class="rk" style="--rc:${col}"><i></i>${this.w ? `Rang ${t.rang}, ` : ''}${who}</p>`}${r && s.k !== 'later' ? marks(r, false, 'icones') : ''}</div>`}</div></article>`;
  }

  sheet() {
    const lone = this.R.find(r => r.id === this.sel), t = lone ? null : this.T.find(x => x.id === this.sel), s = lone ? {k: 'later', r: lone} : this.st(t), r = s.r, d = this.off ? ' disabled' : '';
    const pris = r?.by && !(this.v.rang && this.v.nom === r.by), moi = (r?.moi || r?.by) && !pris, names = r?.tables ? r.tables.join(' + ') : '';
    const free = this.visible().filter(x => ['free'].includes(this.st(x).k) && r && x.n >= r.pax).slice(0, 2), prop = r?.tables?.[0], cur = this.choix || prop || free[0]?.id;
    const picks = !r || r.seated ? '' : `<div><p class="note" style="margin-bottom:8px">Table proposée, modifiable jusqu’à l’installation</p><div class="pick" role="radiogroup" aria-label="Table d’installation">${[prop, ...free.map(x => x.id)].filter((x, i, a) => x && a.indexOf(x) === i).map(x => { const q = this.T.find(z => z.id === x); return `<button role="radio" aria-checked="${x === cur}" data-a="choix" data-v="${x}"><span><b>Table ${x}</b><small>${q.n} places, ${q.room}</small></span>${x === prop ? '<em>Proposée</em>' : ''}</button>`; }).join('')}</div></div>`;
    const b = (c, a, l, i) => `<button class="btn ${c}" data-a="${a}" data-v="${r ? r.id : t.id}"${d}>${i ? ic(i) : ''}${l}</button>`;
    let body = '', acts = '';
    if (s.k === 'free') { body = `<p class="note">${t.n} places, ${t.room}, rang ${t.rang}. Aucune réservation prévue.</p>`; acts = b('p', 'walk', 'Installer un passage', 'user-plus'); }
    else if (r.seated) {
      const fin = r.time + r.dur; body = `<p>${esc(r.name)}, ${r.pax} personnes. Fin prévue à ${Math.floor(fin / 60)}:${String(fin % 60).padStart(2, '0')}.</p>` + marks(r, true);
      acts = this.sure ? `<div class="alert" role="alert"><div><b>Libérer la table ${names} ?</b>Confirmez que les clients sont partis.</div></div>` + b('p', 'free', `Oui, libérer la table ${names}`, 'check') + `<button class="btn" data-a="close">Ne pas libérer</button>`
        : (s.k === 'over' ? `<div class="alert"><div><b>Fin dépassée de ${dur(s.d)}</b>La table reste occupée tant que vous n’avez pas confirmé le départ.</div></div>` + b('p', 'sure', 'Les clients sont partis', 'check') + b('', 'plus', 'Encore à table, 15 min de plus', 'clock-3') : b('', 'plus', 'Prolonger', 'clock-3') + b('', 'sure', 'Libérer la table', 'check')) + `<button class="btn"${d}>${ic('arrow-left-right')}Changer de table</button>`;
    } else {
      const hh = Math.floor(r.time / 60) + ':' + String(r.time % 60).padStart(2, '0');
      body = `<p>${esc(r.name)}, ${r.pax} personnes, prévus à ${hh}${r.ch ? `, chambre ${r.ch}` : ''}.</p>` + marks(r, true);
      acts = pris ? `<div class="alert"><div><b>${esc(r.by)} accompagne ce client</b>L’installation est réservée à cette personne.</div></div>`
        : moi ? picks + b('p', 'seat', `Installer à la table ${cur}`, 'check') + b('', 'unclaim', 'Annuler la prise en charge')
        : (s.k === 'late' ? `<div class="alert"><div><b>Client non signalé depuis ${dur(s.d)}</b>Vérifiez sa présence avant de changer son statut.</div></div>` : r.tables ? `<p class="note">Table ${names} proposée. Le choix définitif se fait à l’installation.</p>` : '<p class="note">Aucune table proposée pour l’instant.</p>') + b('p', 'claim', 'Il est là, je l’accompagne', 'walk') + (s.k === 'late' ? b('d', 'noshow', 'Marquer absent', 'user-x') : '');
    }
    const T = lone ? esc(r.name) : r?.tables?.length > 1 ? `Tables ${names}` : `Table ${t.id}`;
    return `<section class="sheet" role="dialog" aria-modal="true" aria-label="${T}"><div class="hd"><h2>${T}</h2><button class="x" data-a="close" aria-label="Fermer">${ic('x')}</button></div>${body}<div class="acts">${acts}</div></section>`;
  }

  suite() {
    const l = this.attendus(), h = l.find(r => NOW - r.time < PRESENCE)?.time, n = l.filter(r => r.time > h);
    return `<section class="box"><h2 style="margin-bottom:6px">Ensuite</h2>${n.length ? n.map(r => `<button class="nx" data-a="openr" data-v="${r.id}"><b>${Math.floor(r.time / 60)}:${String(r.time % 60).padStart(2, '0')}</b><span>${esc(r.name)}, ${r.pax} pers.</span><em>${r.tables ? 'T' + r.tables[0] + ' proposée' : 'Table à choisir'}</em></button>`).join('') : '<p class="note">Aucune autre arrivée prévue.</p>'}</section>`;
  }
  places() { const ouvertes = this.T.reduce((a, t) => a + t.n, 0), k = t => this.st(t).k; return {ouvertes, libres: this.T.filter(t => !['seated', 'over'].includes(k(t))).reduce((a, t) => a + t.n, 0), dispo: this.T.filter(t => k(t) === 'free').reduce((a, t) => a + t.n, 0)}; }
  suivi() {
    const max = Math.ceil(this.places().ouvertes * .7), c = h => this.R.filter(r => Math.floor(r.time / 60) === h).reduce((a, r) => a + r.pax, 0);
    return `<section class="box"><div class="hd"><h2>Suivi des arrivées</h2><span class="pill">Sous le seuil</span></div>${[20, 21, 22].map(h => `<div class="ln"><div><span>${h}:00 à ${h + 1}:00</span><b>${c(h)} / ${max} couverts</b></div><div class="gg"><i style="width:${c(h) / max * 100}%"></i></div></div>`).join('')}</section>`;
  }
  capa() {
    const p = this.places();
    return `<section class="box"><h2>Capacité ouverte : ${p.ouvertes} places</h2><div class="rm"><span>Grande salle</span><span>42 places</span></div><div class="rm"><span>Véranda</span><span>14 places</span></div><div class="rm"><span>Prestige</span><span>En réserve, non comptée</span></div>
      <div class="two"><div><b>${p.libres}</b><strong>Places libres</strong>Personne n’y est assis maintenant</div><div><b>${p.dispo}</b><strong>Réservables</strong>Pour 20:15, tables promises déduites</div></div></section>`;
  }
  stats() {
    const H = [48, 52, 61, 70, 104, 126, 83, 51, 49, 66, 74, 112, 131, 88];
    return `<details class="box" id="stats"><summary>${ic('chart-no-axes-column')}Statistiques<small>571 couverts en 7 jours</small>${ic('chevron-down')}</summary><div class="stats"><p class="note">Couverts servis sur 14 jours. Les 7 derniers sont en vert.</p><div class="bars">${H.map((n, i) => `<div class="${i > 6 ? 'n' : ''}"><b>${n}</b><i style="height:${n * .6}px"></i>${'LMMJVSD'[i % 7]}</div>`).join('')}</div></div></details>`;
  }

  pinHTML() {
    const v = this.v, k = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'x'];
    return `<main class="pin"><span class="ava" style="background:${v.c}">${v.ini}</span><div><h1>${esc(v.nom)}</h1><p class="note">${esc(v.role)}. Entrez votre code personnel.</p></div><div class="dots" role="status" aria-label="${this.pin.length} chiffres saisis sur 4">${[0, 1, 2, 3].map(i => `<i class="${i < this.pin.length ? 'on' : ''}"></i>`).join('')}</div>
      <div class="pad">${k.map(n => n === '' ? '<span></span>' : `<button data-a="pin" data-v="${n}"${n === 'x' ? ' aria-label="Effacer"' : ''}>${n === 'x' ? ic('arrow-left') : n}</button>`).join('')}</div><button class="btn">Changer de profil</button><p class="note">Le code n’est jamais enregistré sur cet appareil.</p></main>`;
  }

  /** Espace Réception : reprend les quatre espaces validés (#361, #391). Ni table, ni rang, ni plan. */
  reception() {
    const P = {suivi: ['clipboard-list', 'Suivi'], neuf: ['calendar-plus', this.w ? 'Nouvelle réservation' : 'Nouvelle'], dispo: ['calendar-days', this.w ? 'Disponibilités' : 'Dispo'], notif: ['bell', this.w ? 'Notifications' : 'Alertes']}, d = this.off ? ' disabled' : '';
    const nav = `<div class="modes low" role="group" aria-label="Espace Réception">${Object.entries(P).map(([k, [i, l]]) => `<button data-a="rp" data-v="${k}"${k === this.rp ? ' aria-current="page"' : ''}>${this.w ? ic(i) : ''}${l}</button>`).join('')}</div>`;
    const off = this.off ? `<div class="alert" role="status">${ic('wifi-off')}<div><b>Hors ligne, consultation seule</b>Les disponibilités sont à revérifier.</div></div>` : '';
    if (this.o.etat === 'chargement') return nav + '<div class="sk" style="height:130px"></div>'.repeat(3);
    if (this.o.etat === 'erreur') return nav + `<div class="alert bad" role="alert">${ic('triangle-alert')}<div><b>Les réservations n’ont pas pu être chargées</b>Vérifiez la connexion, puis réessayez.</div><button class="btn s" data-a="retry">Réessayer</button></div>`;
    const l = this.R.filter(r => r.ch).sort((a, b) => a.time - b.time), S = [['19:30', 0], ['19:45', 0], ['20:00', 1], ['20:15', 0], ['20:30', 2], ['20:45', 1], ['21:00', 2], ['21:15', 2], ['21:30', 2]];
    const slots = `<section class="box"><div class="hd"><h2>Ce soir, 2 couverts</h2><span class="pill">Vérifié à 20:12</span></div><div class="slots">${S.filter(([h]) => mn(h) > NOW).map(([h, k]) => this.off ? `<button class="chk" disabled>${h}<small>À revérifier</small></button>` : `<button class="${k === 2 ? '' : k ? 'chk' : 'full'}"${k ? '' : ' disabled'}>${h}<small>${k === 2 ? 'Disponible' : k ? 'À vérifier' : 'Complet'}</small></button>`).join('')}</div><p class="note" style="margin-top:10px">L’état vient du serveur et il est revérifié à la confirmation. Aucun nombre de places n’est affiché.</p></section>`;
    const suivi = l.length ? `<div class="rs">${l.map(r => `<article class="box"><div class="hd"><b>${Math.floor(r.time / 60)}:${String(r.time % 60).padStart(2, '0')}</b><h2>${esc(r.name)}</h2><span class="pill">Confirmée</span></div><p>Chambre ${r.ch}, ${r.pax} couverts</p>${marks(r, true)}<div class="hd"><button class="btn s"${d}>Modifier</button><button class="btn s"${d}>Prévenir${this.w ? ' le restaurant' : ''}</button><button class="btn s d"${d}>Annuler</button></div></article>`).join('')}</div>` : `<section class="box empty">${ic('calendar-days')}<h2>Aucune réservation de l’hôtel ce soir</h2><button class="btn p" data-a="rp" data-v="neuf">Nouvelle réservation</button></section>`;
    return nav + off + (this.rp === 'suivi' ? suivi : this.rp === 'notif' ? `<section class="box"><h2>Notifications</h2><div class="rm"><span>Chambre 118 : réservation confirmée à 21:00</span><span>20:05</span></div><div class="rm"><span>Le service de 20:15 est complet</span><span>19:58</span></div></section>` : slots);
  }
}

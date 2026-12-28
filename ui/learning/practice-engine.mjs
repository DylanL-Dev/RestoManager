// LF-ONBOARDING-01 — exercices et démonstration, entièrement fictifs.
//
// Moteur pur : un état local, des gestes, une vue décrite en données. Aucun accès à la page, au réseau, au
// stockage ni au vrai service : ce fichier ne connaît que ses propres exemples (vérifié par
// tests/lf-onboarding.test.cjs). La démonstration directeur rejoue les mêmes gestes, dans l'ordre de `script`.
//
//   const p = createPractice('service', { allergies: true }); p.act('accompany'); p.view(); p.done
const act = (id, label, extra = {}) => ({ id, label, ...extra });
const GUEST = Object.freeze({ name: 'Exemple Martin', room: '204', covers: 2, time: '19 h 30', allergy: 'Fruits à coque' });
const who = `${GUEST.name}, chambre ${GUEST.room}`;

/** Prise en charge, changement avant installation, installation, départ confirmé. Suit la validation terrain du 28/12. */
const service = {
  title: 'Accompagner et installer un client', icon: 'utensils', minutes: 3, jobs: ['accueil', 'serveur', 'responsable'],
  goal: 'Prenez le client en charge, changez sa table, installez-le, puis libérez la table après son départ.',
  init: ({ allergies = true } = {}) => ({ status: 'expected', table: 1, moves: [1], picking: false, leaving: false, reloaded: false, allergies }),
  reduce(s, id) {
    if (s.reloaded) return id === 'resume' ? { ...s, reloaded: false, say: 'Prise en charge reprise. Le client vous attend toujours.' } : s;
    if (s.status === 'expected' && id === 'accompany') return { ...s, status: 'mine', say: 'Vous accompagnez ce client. Il n’est pas encore installé.' };
    if (s.status === 'mine') {
      if (s.picking) {
        const n = Number(id.replace('table-', ''));
        if (id === 'keep') return { ...s, picking: false, say: 'La table actuelle est conservée.' };
        return [1, 3, 6].includes(n) && n !== s.table ? { ...s, picking: false, table: n, moves: [...s.moves, n], say: `Table ${n} choisie. Le client n’est pas encore installé.` } : s;
      }
      if (id === 'change') return { ...s, picking: true, say: '' };
      if (id === 'reload') return { ...s, reloaded: true, say: '' };
      if (id === 'cancel') return { ...s, status: 'expected', say: 'Prise en charge annulée. Un collègue peut accompagner ce client.' };
      if (id === 'install') return { ...s, status: 'seated', say: `Installation réussie en table ${s.table}. Les autres postes la voient.` };
    }
    if (s.status === 'seated') {
      if (!s.leaving && id === 'release') return { ...s, leaving: true, say: '' };
      if (s.leaving && id === 'stay') return { ...s, leaving: false, say: 'Rien n’a changé : la table reste occupée.' };
      if (s.leaving && id === 'left') return { ...s, status: 'left', leaving: false, say: `Départ enregistré. La table ${s.table} est libre sur tous les postes.` };
    }
    return s;
  },
  done: s => s.status === 'left',
  view(s) {
    const steps = [['Prendre en charge', s.status !== 'expected'], ['Changer de table (facultatif)', s.moves.length > 1], ['Installer', ['seated', 'left'].includes(s.status)], ['Confirmer le départ', s.status === 'left']];
    const others = { expected: 'Client attendu, disponible', mine: 'Un autre poste accompagne ce client', seated: `Installé, table ${s.table}`, left: 'Départ enregistré' }[s.status];
    const base = { post: 'Votre poste', steps, mirrors: [{ name: 'Collègue en salle', text: others }, { name: 'Réception', text: { expected: 'Attendu à 19 h 30', mine: 'Attendu à 19 h 30', seated: 'Client installé', left: 'Repas terminé' }[s.status] }],
      tables: [1, 2, 3, 4, 5, 6].map(n => ({ n, state: n === 2 || n === 5 ? 'busy' : n === s.table && s.status === 'seated' ? 'mine' : n === s.table && s.status !== 'left' ? 'planned' : 'free' })) };
    const facts = [`${GUEST.covers} couverts, ${GUEST.time}`, s.allergies ? `Allergie signalée : ${GUEST.allergy}` : 'Vos accès n’affichent pas les allergies : demandez au responsable'];
    if (s.reloaded) return { ...base, title: 'La page vient d’être rechargée', text: 'Votre prise en charge est conservée. Reprenez-la au lieu d’en créer une nouvelle.', facts, actions: [act('resume', 'Reprendre l’accompagnement', { main: true })] };
    if (s.status === 'expected') return { ...base, title: who, text: 'Le client est devant vous. Prévenez l’équipe avant de bouger.', facts: [...facts, `Table ${s.table} prévue`], actions: [act('accompany', 'Je l’accompagne', { main: true })] };
    if (s.picking) return { ...base, title: 'Choisir une autre table', text: 'Seules les tables compatibles et libres sont proposées.', facts, actions: [1, 3, 6].filter(n => n !== s.table).map(n => act('table-' + n, `Choisir la table ${n}`, { main: true })).concat(act('keep', 'Garder la table actuelle')) };
    if (s.status === 'mine') return { ...base, title: `Vous accompagnez ${GUEST.name}`, text: 'Personne d’autre ne peut l’installer pendant ce temps. Tant que vous n’avez pas validé, la table peut encore changer.', facts: [...facts, `Table ${s.table} choisie`], actions: [act('install', `Installer à la table ${s.table}`, { main: true }), act('change', 'Changer de table'), act('reload', 'Simuler un rechargement'), act('cancel', 'Annuler la prise en charge')] };
    if (s.leaving) return { ...base, title: `Libérer la table ${s.table} ?`, text: 'Confirmez seulement si les clients sont vraiment partis. Une durée dépassée ne prouve pas un départ.', facts, actions: [act('left', 'Confirmer le départ', { main: true }), act('stay', 'Annuler')] };
    if (s.status === 'seated') return { ...base, title: `${GUEST.name} est installé`, text: 'La table reste occupée jusqu’à la confirmation du départ. Rien n’est libéré automatiquement.', facts: [...facts, `Table ${s.table}`], actions: [act('release', 'Libérer la table', { main: true })] };
    return { ...base, title: 'Service terminé pour ce client', text: `Parcours des tables : ${s.moves.map(n => 'T' + n).join(' → ')}. Chaque poste a vu le même résultat.`, facts: [], actions: [] };
  },
  script: [
    { act: 'accompany', say: 'Le client arrive. Un geste suffit pour prévenir l’équipe : un seul poste l’accompagne.' },
    { act: 'change', say: 'La table prévue ne convient plus. On change avant d’installer, sans rien annuler.' },
    { act: 'table-3', say: 'Table 1 vers table 3 : la disponibilité est vérifiée au moment du choix.' },
    { act: 'reload', say: 'La tablette se recharge en plein service. C’est le moment redouté.' },
    { act: 'resume', say: 'La prise en charge est retrouvée, sans doublon.' },
    { act: 'change', say: 'Le client préfère une autre place.' },
    { act: 'table-6', say: 'Table 3 vers table 6. Les collègues voient la dernière décision.' },
    { act: 'install', say: 'L’installation est validée. La Réception la voit aussi.' },
    { act: 'release', say: 'En fin de repas, l’application demande une vérification.' },
    { act: 'left', say: 'La table n’est libérée qu’après confirmation humaine.' },
  ],
};

/** Réservation hôtel sans choix de table. */
const SLOTS = [['19:00', 0], ['19:30', 4], ['20:00', 8], ['20:30', null]];
const slotState = (free, covers) => (free === null ? 'check' : free >= covers ? 'open' : 'full');
const reception = {
  title: 'Réserver pour un client de l’hôtel', icon: 'calendar-plus', minutes: 2, jobs: ['reception', 'responsable'],
  goal: 'Choisissez un créneau disponible et confirmez. Le restaurant s’occupe de la table.',
  init: () => ({ covers: 2, slot: null, saved: false, arrived: false }),
  reduce(s, id) {
    if (s.saved) return id === 'arrive' && !s.arrived ? { ...s, arrived: true, say: 'Notification reçue : client arrivé au restaurant.' } : s;
    if (id === 'more' || id === 'less') {
      const covers = Math.max(1, Math.min(8, s.covers + (id === 'more' ? 1 : -1))), free = SLOTS.find(x => x[0] === s.slot)?.[1];
      const lost = s.slot && slotState(free, covers) !== 'open';
      return { ...s, covers, slot: lost ? null : s.slot, say: lost ? `${s.slot} n’accueille pas ${covers} personnes. Choisissez un autre créneau.` : '' };
    }
    if (id.startsWith('slot-')) { const time = id.slice(5), found = SLOTS.find(x => x[0] === time); return found && slotState(found[1], s.covers) === 'open' ? { ...s, slot: time, say: `${time} choisi. Rien n’est encore réservé.` } : s; }
    if (id === 'confirm' && s.slot) return { ...s, saved: true, say: 'Réservation confirmée dans cet exercice.' };
    return s;
  },
  done: s => s.arrived,
  view(s) {
    const steps = [['Choisir un créneau', Boolean(s.slot)], ['Confirmer', s.saved], ['Suivre l’arrivée', s.arrived]];
    const base = { post: 'Poste Réception', steps, mirrors: [{ name: 'Restaurant', text: s.arrived ? 'Client accueilli' : s.saved ? `Nouvelle réservation : chambre 204, ${s.covers} pers., ${s.slot}` : 'Aucune nouvelle réservation' }], tables: null };
    if (s.arrived) return { ...base, title: 'Le client est arrivé au restaurant', text: 'La Réception est informée sans appeler la salle. Elle ne choisit, n’installe et ne libère aucune table.', facts: [], actions: [] };
    if (s.saved) return { ...base, title: 'Réservation confirmée', text: 'Elle apparaît dans Suivi et côté restaurant. La table sera attribuée par le restaurant.', facts: [`Chambre 204, ${s.covers} pers., ${s.slot}`], actions: [act('arrive', 'Voir l’arrivée du client', { main: true })] };
    return { ...base, title: 'Nouvelle réservation, chambre 204', text: 'Les créneaux tiennent compte du nombre de couverts. « À revérifier » n’est jamais présenté comme libre.', facts: [`${s.covers} couvert${s.covers > 1 ? 's' : ''}`],
      actions: [act('less', 'Retirer un couvert', { disabled: s.covers === 1 }), act('more', 'Ajouter un couvert', { disabled: s.covers === 8 }),
        ...SLOTS.map(([time, free]) => { const st = slotState(free, s.covers); return act('slot-' + time, time, { slot: true, note: { open: 'Disponible', full: 'Complet', check: 'À revérifier' }[st], disabled: st !== 'open', pressed: s.slot === time }); }),
        act('confirm', 'Confirmer la réservation', { main: true, disabled: !s.slot })] };
  },
  script: [
    { act: 'slot-19:30', say: 'La Réception voit les créneaux réellement possibles pour deux personnes.' },
    { act: 'more', say: 'Le client ajoute une personne : la disponibilité est recalculée.' },
    { act: 'confirm', say: 'La réservation est confirmée, sans choisir de table.' },
    { act: 'arrive', say: 'À l’arrivée du client, la Réception est informée. Plus besoin d’appeler la salle.' },
  ],
};

/** Configuration fictive : profil, code, rangs facultatifs, droits explicites, appareil associé une seule fois. */
const setup = {
  title: 'Préparer une équipe', icon: 'key-round', minutes: 3, jobs: ['responsable'],
  goal: 'Créez un profil fictif, choisissez ses accès, puis associez un appareil.',
  init: () => ({ at: 'role', role: null, ranks: null, whole: false, allergies: false, linked: false }),
  reduce(s, id) {
    if (s.at === 'role' && ['host', 'server'].includes(id)) return { ...s, role: id, at: 'pin', say: 'Profil fictif « Léa » créé.' };
    if (s.at === 'pin' && id === 'pin') return { ...s, at: 'ranks', say: 'Code fictif enregistré. Il n’est jamais affiché ensuite.' };
    if (s.at === 'ranks' && ['ranks-on', 'ranks-off'].includes(id)) return { ...s, ranks: id === 'ranks-on', at: 'rights', say: '' };
    if (s.at === 'rights') {
      if (id === 'whole' && !s.ranks) return { ...s, whole: !s.whole, say: '' };
      if (id === 'allergies') return { ...s, allergies: !s.allergies, say: '' };
      if (id === 'rights-ok') return { ...s, at: 'device', say: 'Autorisations enregistrées.' };
    }
    if (s.at === 'device' && ['qr', 'code'].includes(id)) return { ...s, at: 'end', linked: id, say: 'Appareil associé. Cette étape ne se refait pas à chaque service.' };
    return s;
  },
  done: s => s.at === 'end',
  view(s) {
    const n = ['role', 'pin', 'ranks', 'rights', 'device', 'end'].indexOf(s.at);
    const steps = ['Profil', 'Code personnel', 'Rangs', 'Autorisations', 'Appareil'].map((label, i) => [label, n > i]);
    const zone = s.ranks === null ? 'À définir' : s.ranks ? 'Tables de son rang' : s.whole ? 'Tout le service' : 'Aucune table tant que l’accès n’est pas autorisé';
    const base = { post: 'Gestion, compte responsable', steps, tables: null, mirrors: n < 1 ? [] : [{ name: 'Ce que Léa verra', text: zone }, { name: 'Allergies', text: s.allergies ? 'Visibles dans son périmètre' : 'Masquées, avec un avertissement' }] };
    if (s.at === 'role') return { ...base, title: 'Quel est le rôle de Léa ?', text: 'Chaque employé a son propre profil. Personne ne partage un compte responsable.', facts: [], actions: [act('host', 'Accueil', { main: true }), act('server', 'Serveur', { main: true })] };
    if (s.at === 'pin') return { ...base, title: 'Un code personnel à 4 chiffres', text: 'Dans la vraie Gestion, Léa saisit elle-même son code. Ne saisissez jamais un vrai code dans un exercice.', facts: ['Code fictif : ••••'], actions: [act('pin', 'Utiliser un code fictif', { main: true })] };
    if (s.at === 'ranks') return { ...base, title: 'Travaillez-vous par rangs ?', text: 'Les rangs sont facultatifs. Activés, chacun voit les tables de son rang. Désactivés, l’accès dépend uniquement des autorisations.', facts: [], actions: [act('ranks-on', 'Rangs activés', { main: true }), act('ranks-off', 'Rangs désactivés', { main: true })] };
    if (s.at === 'rights') return { ...base, title: 'Que peut faire Léa ?', text: s.ranks ? 'Elle travaille dans le rang A fictif. Un renfort temporaire peut lui en donner un autre.' : 'Sans rang, rien n’est ouvert par défaut : vous autorisez explicitement.', facts: [],
      actions: [...(s.ranks ? [] : [act('whole', 'Autoriser tout le service', { toggle: true, pressed: s.whole })]), act('allergies', 'Autoriser les allergies', { toggle: true, pressed: s.allergies }), act('rights-ok', 'Enregistrer les autorisations', { main: true })] };
    if (s.at === 'device') return { ...base, title: 'Associer la tablette', text: 'Une seule fois par appareil. Le QR code est facultatif : un code à saisir suffit.', facts: [], actions: [act('qr', 'Scanner le QR code', { main: true }), act('code', 'Saisir le code', { main: true })] };
    return { ...base, title: 'L’équipe est prête', text: 'Léa choisit son profil, saisit son code et retrouve son espace. Vous pouvez révoquer un profil ou un appareil à tout moment.', facts: [], actions: [] };
  },
  script: [
    { act: 'server', say: 'Le responsable crée un profil par personne : chaque action a un auteur.' },
    { act: 'pin', say: 'Un code court, personnel, jamais conservé sur la tablette.' },
    { act: 'ranks-off', say: 'Les rangs sont un choix de l’établissement, pas une obligation.' },
    { act: 'whole', say: 'Sans rang, l’accès au service est accordé explicitement.' },
    { act: 'allergies', say: 'L’accès aux allergies est une autorisation à part.' },
    { act: 'rights-ok', say: 'Les droits sont contrôlés par le serveur, pas seulement par l’écran.' },
    { act: 'code', say: 'La tablette est associée une fois. Le QR code reste facultatif.' },
  ],
};

/** Salles et capacité réellement ouverte. */
const ROOMS = [['Grande salle', 40, false], ['Véranda', 20, false], ['Salon', 16, true]];
const LABEL = { open: 'Ouverte', reserve: 'En réserve', closed: 'Fermée' };
const rooms = {
  title: 'Ouvrir les bonnes salles', icon: 'layout-grid', minutes: 2, jobs: ['responsable'],
  goal: 'Mettez la Véranda en réserve et observez la capacité, puis essayez de fermer le Salon.',
  init: () => ({ states: ['open', 'open', 'open'], reserved: false, refused: false }),
  reduce(s, id) {
    const [verb, raw] = id.split('-'), i = Number(raw);
    if (!Object.hasOwn(LABEL, verb) || !ROOMS[i] || s.states[i] === verb) return s;
    if (verb !== 'open' && ROOMS[i][2]) return { ...s, refused: true, say: `${ROOMS[i][0]} : un client y est installé. La salle reste ouverte jusqu’à son départ.` };
    return { ...s, states: s.states.map((x, k) => (k === i ? verb : x)), reserved: s.reserved || (i === 1 && verb === 'reserve'), say: `${ROOMS[i][0]} : ${LABEL[verb].toLowerCase()}.` };
  },
  done: s => s.reserved && s.refused,
  view(s) {
    const total = ROOMS.reduce((n, r) => n + r[1], 0), open = ROOMS.reduce((n, r, i) => n + (s.states[i] === 'open' ? r[1] : 0), 0);
    return { post: 'Salles du service', title: 'Dîner d’aujourd’hui', text: 'L’état d’une salle vaut pour ce jour et ce service. Seules les salles ouvertes comptent dans les réservations.', steps: [['Mettre la Véranda en réserve', s.reserved], ['Essayer de fermer le Salon', s.refused]], tables: null,
      facts: [`${total} places physiques`, `${open} places ouvertes`], mirrors: ROOMS.map((r, i) => ({ name: r[0], text: `${LABEL[s.states[i]]}, ${r[1]} places${r[2] ? ', un client installé' : ''}` })),
      actions: ROOMS.flatMap((r, i) => ['open', 'reserve', 'closed'].filter(x => x !== s.states[i] && (i === 1 || x !== 'reserve')).map(x => act(`${x}-${i}`, `${r[0]} : ${{ open: 'ouvrir', reserve: 'mettre en réserve', closed: 'fermer' }[x]}`, { main: i === 1 && x === 'reserve' && !s.reserved }))) };
  },
  script: [
    { act: 'reserve-1', say: 'Soirée calme : la Véranda passe en réserve, la capacité réservable baisse aussitôt.' },
    { act: 'closed-2', say: 'Un client est encore au Salon : l’application refuse de le fermer.' },
    { act: 'open-1', say: 'Le service se remplit : la Véranda rouvre en un geste.' },
  ],
};

/** Coupure réseau : rien n'est confirmé hors ligne, puis reprise sans doublon. */
const incident = {
  title: 'Garder le cap sans réseau', icon: 'wifi-off', minutes: 2, jobs: ['accueil', 'serveur', 'responsable', 'reception'],
  goal: 'Coupez le réseau fictif, essayez d’installer, puis reprenez quand la connexion revient.',
  init: () => ({ online: true, cut: false, tried: false, mine: true, seated: false }),
  reduce(s, id) {
    if (s.seated) return s;
    if (id === 'cut' && s.online) return { ...s, online: false, cut: true, mine: false, say: 'Connexion perdue. Les actions sont suspendues.' };
    if (id === 'try' && !s.online) return { ...s, tried: true, say: 'Rien n’a été envoyé. Le client n’est pas installé.' };
    if (id === 'back' && !s.online) return { ...s, online: true, say: 'Connexion rétablie. Les données sont relues avant d’agir.' };
    if (id === 'resume' && s.online && !s.mine) return { ...s, mine: true, say: 'Prise en charge retrouvée.' };
    if (id === 'install' && s.online && s.mine) return { ...s, seated: true, say: 'Installation confirmée, une seule fois.' };
    return s;
  },
  done: s => s.seated && s.cut,
  view(s) {
    const steps = [['Couper le réseau', s.cut], ['Essayer sans réseau', s.tried], ['Reprendre et installer', s.seated]];
    const base = { post: s.online ? 'Votre poste, connecté' : 'Votre poste, hors ligne', offline: !s.online, steps, tables: null, facts: [], mirrors: [{ name: 'Collègue en salle', text: s.seated ? 'Installé, table 4' : 'Client attendu' }] };
    if (s.seated) return { ...base, title: 'Service repris', text: s.cut ? 'Une seule installation est enregistrée. Un message d’erreur ne vaut jamais confirmation.' : 'Installation enregistrée. Recommencez en coupant d’abord le réseau.', actions: [] };
    if (!s.online) return { ...base, title: 'Hors ligne', text: 'Sur un poste employé, les données des clients sont masquées. Continuez l’accueil à voix haute, sans supposer qu’une action a réussi.', actions: [act('try', 'Installer à la table 4'), act('back', 'Rétablir le réseau', { main: true })] };
    if (!s.mine) return { ...base, title: 'De retour en ligne', text: 'Vérifiez l’état avant d’agir : votre prise en charge est toujours là.', actions: [act('resume', 'Reprendre l’accompagnement', { main: true })] };
    return { ...base, title: `Vous accompagnez ${GUEST.name}`, text: s.cut ? 'Vous pouvez installer le client.' : 'Que se passe-t-il si le réseau tombe maintenant ?', actions: s.cut ? [act('install', 'Installer à la table 4', { main: true })] : [act('cut', 'Couper le réseau fictif', { main: true }), act('install', 'Installer à la table 4')] };
  },
  script: [
    { act: 'cut', say: 'Le réseau tombe en plein service.' },
    { act: 'try', say: 'L’application n’invente rien : sans confirmation, rien n’est installé.' },
    { act: 'back', say: 'Au retour du réseau, tout est relu avant d’agir.' },
    { act: 'resume', say: 'La prise en charge est retrouvée.' },
    { act: 'install', say: 'Une seule installation, visible par tous.' },
  ],
};

/** Coup de feu : deux propositions, la seconde sert de solution de repli. */
const rush = {
  title: 'Choisir vite en Coup de feu', icon: 'zap', minutes: 1, jobs: ['responsable', 'accueil', 'serveur'],
  goal: 'La première table n’est pas dressée. Gardez la seconde proposition sous la main.',
  init: () => ({ seen: false, choice: null, seated: false }),
  reduce(s, id) {
    if (s.seated) return s;
    if (id === 'dirty') return { ...s, seen: true, choice: null, say: 'Table 4 pas encore dressée. La table 7 reste proposée.' };
    if (id === 'first' && !s.seen) return { ...s, choice: 4, say: 'Table 4 choisie. Vérifiez qu’elle est prête.' };
    if (id === 'second') return { ...s, choice: 7, say: 'Table 7 choisie.' };
    if (id === 'install' && s.choice) return { ...s, seated: true, say: `Client installé en table ${s.choice}.` };
    return s;
  },
  done: s => s.seated,
  view(s) {
    const base = { post: 'Mode Coup de feu', steps: [['Vérifier la première table', s.seen], ['Choisir', Boolean(s.choice)], ['Installer', s.seated]], tables: null, mirrors: [], facts: [`${GUEST.covers} couverts, chambre ${GUEST.room}`] };
    if (s.seated) return { ...base, title: `Installé en table ${s.choice}`, text: 'Deux propositions suffisent dans l’urgence. « Toutes les tables » reste disponible si aucune ne convient.', facts: [], actions: [] };
    return { ...base, title: 'Deux propositions', text: 'Les deux meilleures tables restent visibles ensemble. La seconde est votre solution de repli.',
      actions: [act('first', 'Table 4', { slot: true, note: s.seen ? 'Pas dressée' : 'La plus adaptée', disabled: s.seen, pressed: s.choice === 4 }), act('second', 'Table 7', { slot: true, note: 'Aussi adaptée', pressed: s.choice === 7 }), ...(s.seen ? [] : [act('dirty', 'La table 4 n’est pas dressée')]), act('install', s.choice ? `Installer en table ${s.choice}` : 'Installer', { main: true, disabled: !s.choice })] };
  },
  script: [
    { act: 'dirty', say: 'En salle, la première table n’est pas prête. Pas de nouvelle recherche.' },
    { act: 'second', say: 'La seconde proposition est déjà à l’écran.' },
    { act: 'install', say: 'Le client est installé en quelques secondes.' },
  ],
};

export const SCENARIOS = Object.freeze({ service, reception, setup, rooms, incident, rush });
export const practicesFor = job => Object.keys(SCENARIOS).filter(id => SCENARIOS[id].jobs.includes(job));

export function createPractice(id, options = {}) {
  const scenario = Object.hasOwn(SCENARIOS, id) ? SCENARIOS[id] : null;
  if (!scenario) return null;
  let state = scenario.init(options);
  const view = () => ({ ...scenario.view(state), say: state.say ?? '', done: scenario.done(state) });
  return Object.freeze({
    id, title: scenario.title, goal: scenario.goal, view,
    get done() { return scenario.done(state); },
    /** Seuls les gestes affichés et actifs sont acceptés. */
    act(action) { const offered = view().actions.find(a => a.id === action); if (!offered || offered.disabled) return false; const before = state; state = scenario.reduce(state, action); return state !== before; },
    restart() { state = scenario.init(options); },
  });
}

/** Démonstration directeur : chapitres rejoués avec le même moteur. */
export const DEMO = Object.freeze([
  { id: 'setup', job: 'Responsable', title: 'Une équipe prête en quelques minutes', intro: 'Avant le service, le responsable donne à chacun un espace personnel et des droits précis.' },
  { id: 'rooms', job: 'Responsable', title: 'La capacité suit les salles ouvertes', intro: 'On ne vend que les places réellement ouvertes pour ce service.' },
  { id: 'reception', job: 'Réception', title: 'L’hôtel réserve sans déranger la salle', intro: 'La Réception voit les créneaux possibles et suit l’arrivée du client.' },
  { id: 'service', job: 'Accueil et service', title: 'Un client, un seul accompagnateur, la même information partout', intro: 'De l’arrivée au départ, chaque poste voit la même information.' },
  { id: 'rush', job: 'Coup de feu', title: 'Décider vite, sans se tromper', intro: 'Quand tout le monde arrive en même temps, l’écran va à l’essentiel.' },
  { id: 'incident', job: 'Toute l’équipe', title: 'Et si le réseau tombe ?', intro: 'L’application préfère dire « je ne sais pas » plutôt que confirmer à tort.' },
].map(Object.freeze));

/** Étape `index` d'un chapitre : 0 = situation de départ, puis un geste par étape. Rejouable dans les deux sens. */
export function demoFrame(chapterId, index) {
  const practice = createPractice(chapterId), script = SCENARIOS[chapterId]?.script ?? [];
  if (!practice) return null;
  const at = Math.max(0, Math.min(script.length, index));
  for (let i = 0; i < at; i++) practice.act(script[i].act);
  return Object.freeze({ index: at, total: script.length, say: at ? script[at - 1].say : '', next: script[at]?.act ?? null, view: practice.view() });
}

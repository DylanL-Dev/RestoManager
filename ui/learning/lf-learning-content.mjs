/* LF-ONBOARDING-01 — contenu par métier. Chaque étape décrit un comportement livré ou validé en
 * recette DEV. Ce qui ne l'est pas encore est dans UPCOMING : affiché, jamais actionnable. */

export const ROLES = Object.freeze([
  {id: 'manager', title: 'Responsable', icon: 'crown', text: 'Préparer le service, gérer l’équipe et clôturer la journée.', rm016: 'restaurant'},
  {id: 'host', title: 'Accueil', icon: 'users', text: 'Accueillir, accompagner et installer sur tout le service.', rm016: null},
  {id: 'server', title: 'Serveur', icon: 'user-plus', text: 'Suivre ses tables, installer et confirmer les départs.', rm016: null},
  {id: 'reception', title: 'Réception', icon: 'calendar-clock', text: 'Réserver pour les clients de l’hôtel et suivre leur arrivée.', rm016: 'reception'}
]);

const read = (say, more = '') => ({say, more, on: null});
const todo = (say, on, hint, allow = []) => ({say, on, hint, allow});
const pinKeys = ['key', 'erase'];
const L = (id, roles, chapter, title, goal, start, steps, extra = {}) => Object.freeze({id, version: 1, roles, chapter, title, goal, start, steps, quick: false, calm: false, guide: null, ...extra});
const seated = {id: 'r1', name: 'Exemple Martin', pax: 2, since: '19:30'};
const seatedStart = {tables: [['1', 2, 'A', seated], ['2', 2, 'A'], ['3', 4, 'A'], ['4', 4, 'A'], ['5', 2, 'B'], ['6', 6, 'B'], ['7', 4, 'B'], ['8', 2, 'B']].map(([id, seats, rank, guest = null]) => ({id, seats, rank, guest})),
  arrivals: [{id: 'r1', name: 'Exemple Martin', room: '204', pax: 2, time: '19:30', rank: 'A', table: '1', status: 'seated'}, {id: 'r2', name: 'Exemple Durand', room: '', pax: 4, time: '19:45', rank: 'B', table: '7', status: 'waiting'}]};
const walkCases = ['couple', 'hotel', 'group', 'second'];
const escortSteps = [
  todo('Le client de la chambre 204 est devant vous. Touchez « Je l’accompagne ».', 'accompany', 'Le bouton est sur la carte de l’arrivée, chambre 204.'),
  read('Les autres postes voient maintenant que vous l’accompagnez. Personne ne peut l’installer en même temps que vous.'),
  todo('LiveFloor propose jusqu’à deux tables. La première est déjà choisie : touchez la seconde pour comparer.', 'choose', 'Touchez l’autre proposition de la liste.'),
  todo('Installez le client à la table choisie.', 'install', 'Le bouton vert indique le numéro de la table.', ['choose'])
];

export const LESSONS = Object.freeze([
  // — Poste de service : Accueil et Serveur —
  L('pin', ['host', 'server'], 'Mon poste', 'Ouvrir ma session', 'Choisir son profil et entrer son code personnel.', {screen: 'profiles'}, [
    todo('Choisissez votre profil. Chacun a le sien, même sur une tablette partagée.', 'profile', 'Touchez une carte avec un prénom.'),
    todo('Entrez le code de l’exercice : 2, 5, 8, 0. Votre vrai code reste personnel.', 'pin-ok', 'Utilisez les chiffres à l’écran.', pinKeys),
    read('Votre session est ouverte. Vous ne voyez que ce que votre rôle autorise.', 'Les allergies ne s’affichent que si le responsable vous en a donné l’accès. Après cinq erreurs, le code se verrouille : il peut le débloquer.')
  ], {quick: true}),
  L('escort-server', ['server'], 'Accueillir', 'Accompagner et installer', 'Prendre en charge une arrivée, choisir une table, installer.', {actor: 'lea'}, escortSteps, {quick: true}),
  L('escort-host', ['host'], 'Accueillir', 'Accompagner et installer', 'Prendre en charge une arrivée, choisir une table, installer.', {actor: 'ines'}, escortSteps, {quick: true}),
  L('release', ['host', 'server'], 'Pendant le repas', 'Confirmer un départ', 'Libérer une table seulement quand les clients sont partis.', {actor: 'lea', ...seatedStart}, [
    todo('Les clients de la table 1 viennent de partir. Ouvrez la table 1 sur le plan.', 'table', 'Touchez la table 1, marquée « Occupée ».'),
    todo('Touchez « Libérer ».', 'release', 'Le bouton est sur la fiche de la table.'),
    todo('LiveFloor demande une confirmation. Vérifiez en salle, puis confirmez le départ.', 'release-yes', 'Touchez « Confirmer le départ ».'),
    read('La table redevient libre sur tous les postes.', 'Une durée dépassée ne libère jamais une table toute seule : c’est toujours une personne qui confirme.')
  ], {quick: true, calm: true}),
  L('lock', ['host', 'server'], 'Mon poste', 'Laisser le poste à un collègue', 'Verrouiller la session avant de s’éloigner.', {actor: 'lea'}, [
    todo('Vous quittez la tablette. Touchez « Changer d’utilisateur ».', 'lock', 'Le bouton porte votre prénom, en haut à droite.'),
    read('Le service est masqué. Votre collègue choisit son profil et entre son propre code.', 'Sans activité, le poste se verrouille tout seul au bout de cinq minutes.')
  ], {quick: true}),
  L('rooms-station', ['host', 'server'], 'Pendant le repas', 'Lire l’état des salles', 'Savoir où une nouvelle installation est possible.', {actor: 'lea', ranks: false, rooms: [{id: 'main', name: 'Salle principale', seats: 26, state: 'open'}, {id: 'veranda', name: 'Véranda', seats: 20, state: 'reserve'}]}, [
    todo('Ce soir, la Véranda est en réserve. Ouvrez la table 8, dans cette salle.', 'table', 'La table 8 porte la mention « En réserve ».'),
    read('En réserve ou fermée : aucune nouvelle installation. Seul le responsable ouvre une salle.'),
    todo('Fermez la fiche de la table.', 'back', 'Touchez « Fermer », en haut de la fiche.'),
    todo('Simulez un état des salles non reçu, avec le bouton « État des salles ».', 'stale-on', 'Le bouton est en haut du plan. Il n’existe que dans cet exercice.', ['stale']),
    read('« À vérifier » ne veut pas dire libre. Les réservations restent affichées, mais aucune nouvelle installation n’est acceptée.', 'Attendez le retour de l’état, ou demandez au responsable.'),
    todo('Rétablissez l’état des salles.', 'stale-off', 'Touchez de nouveau « État des salles ».', ['stale'])
  ], {quick: true}),
  L('walkin', ['server'], 'Accueillir', 'Installer un passage', 'S’entraîner avec un client extérieur, sur une seule table.', {actor: 'lea', walkin: ['lea']}, [
    read('Dans cet exercice, Léa est habilitée aux passages pour ce service. Dans votre restaurant, il faut cette habilitation.', 'Elle se donne par profil et par service. Sans elle, le responsable installe les passages.'),
    todo('Deux clients extérieurs arrivent sans réservation. Touchez « Passage ».', 'open-walkin', 'Le bouton est au-dessus du plan.'),
    todo('Choisissez une table, vérifiez les 2 couverts, puis installez le passage.', 'walkin-install', 'Touchez une table de la liste, puis « Installer le passage ».', ['walk-table', 'walk-pax']),
    read('Le passage est installé et la table est occupée sur tous les postes.', 'Si le poste affiche « Installation à vérifier », touchez « Vérifier la demande » avant toute nouvelle installation.')
  ]),
  L('walkin-limits', ['server'], 'Accueillir', 'Quand demander au responsable', 'Reconnaître les passages qui ne se traitent pas au poste.', {actor: 'hugo'}, [
    todo('Hugo n’est pas habilité pour ce service. Touchez « Passage ».', 'open-walkin', 'Le bouton est au-dessus du plan.'),
    read('Aucun formulaire ne s’affiche. Hugo prévient le responsable, qui installe le client depuis son écran.'),
    {...todo('Vous êtes maintenant habilité. Pour chaque client, dites qui l’installe.', 'cases-done', 'Au poste : un client extérieur, une seule table. Le reste revient au responsable.', ['case']), screen: 'cases'},
    read('Chambre d’hôtel, tables réunies et second occupant restent chez le responsable.')
  ]),
  L('change', ['server'], 'Accueillir', 'Changer la table prévue', 'Déplacer une réservation avant l’arrivée à table.', {actor: 'lea'}, [
    todo('Le client préfère une autre table. Touchez « Changer de table » sur son arrivée.', 'change', 'Le bouton est sur la carte de l’arrivée.'),
    todo('Choisissez une table libre et assez grande.', 'change-yes', 'Seules les tables compatibles peuvent être choisies.'),
    read('La table prévue a changé, mais le client n’est pas encore installé.', 'Une fois le client installé, la table ne se change plus depuis le poste de service. Demandez au responsable.')
  ]),
  L('ranks', ['server'], 'Mon poste', 'Avec ou sans rang', 'Comprendre pourquoi on voit une partie ou tout le service.', {actor: 'lea'}, [
    read('Les rangs sont activés : Léa ne voit que son rang, le rang A. Le reste du service n’apparaît pas.'),
    todo('Le responsable peut désactiver les rangs. Essayez avec le bouton « Rangs ».', 'ranks-off', 'Le bouton est en haut du plan. Il n’existe que dans cet exercice.', ['ranks']),
    read('Sans rangs, un serveur autorisé voit tout le service.', 'Sans cette autorisation, sa session s’ouvre mais aucun client ne s’affiche. Le responsable la donne dans « Équipe et accès ».')
  ]),
  L('host-scope', ['host'], 'Mon poste', 'Ce que l’Accueil peut faire', 'Connaître les limites de son rôle.', {actor: 'ines'}, [
    read('L’Accueil voit tout le service, avec ou sans rangs : arrivées, plan et tables.'),
    read('Vous pouvez accompagner, installer et confirmer un départ. Changer la table prévue revient au serveur ou au responsable.', 'Les allergies s’affichent seulement si le responsable vous en a donné l’accès.'),
    read('Un client arrive sans réservation ? Prévenez le responsable, ou un serveur habilité aux passages.')
  ]),
  L('offline', ['host', 'server'], 'En cas de souci', 'Le réseau se coupe', 'Reconnaître une coupure et attendre sans perdre de client.', {actor: 'lea'}, [
    todo('Simulez une coupure avec le bouton « Réseau ».', 'offline-on', 'Le bouton est en haut du plan. Il n’existe que dans cet exercice.', ['offline']),
    read('Hors ligne, les clients sont masqués et les actions suspendues. Rien n’est enregistré par erreur.', 'Notez les arrivées sur papier si la coupure dure.'),
    todo('Rétablissez le réseau.', 'offline-off', 'Touchez de nouveau « Réseau ».', ['offline']),
    read('Le service réapparaît seul. Vérifiez vos arrivées avant de reprendre.')
  ]),
  // — Réception —
  L('book', ['reception'], 'Réserver', 'Réserver pour une chambre', 'Trouver un créneau disponible et confirmer.', {actor: 'reception', screen: 'slots', arrivals: []}, [
    todo('Une famille de quatre veut dîner. Réglez le nombre de couverts sur 4.', 'pax-4', 'Touchez deux fois le bouton +.', ['pax']),
    todo('Choisissez un créneau qui a assez de places.', 'slot', 'Les créneaux complets ne peuvent pas être choisis.'),
    todo('Indiquez la chambre 204, puis touchez « Confirmer la réservation ».', 'book', 'Écrivez 204 dans le champ Chambre.', ['room-number', 'slot']),
    read('La réservation est confirmée et le restaurant la voit. La table est proposée par LiveFloor.', 'La Réception ne place pas, n’installe pas et ne libère pas de table.')
  ], {quick: true, guide: 'new-booking'}),
  L('alternatives', ['reception'], 'Réserver', 'Quand le créneau est complet', 'Proposer une autre heure sans forcer.', {actor: 'reception', screen: 'slots', arrivals: [], booking: {room: '312', pax: 2, slot: null, done: false}}, [
    todo('Le client demande 19:15. Touchez ce créneau.', 'refused:slot', 'Touchez 19:15.', ['slot']),
    read('Ce créneau est complet. LiveFloor tient compte des places réellement ouvertes, pas seulement des tables.'),
    todo('Proposez une heure proche qui a des places.', 'slot', 'Essayez 19:00 ou 19:30.')
  ], {quick: true, guide: 'availability'}),
  L('follow', ['reception'], 'Suivre', 'Suivre l’arrivée d’un client', 'Savoir où en est un client de l’hôtel.', {actor: 'reception', screen: 'follow', ...seatedStart, arrivals: [seatedStart.arrivals[0], {...seatedStart.arrivals[1], room: '118'}]}, [
    read('« Arrivée attendue » : le client n’est pas encore au restaurant. « Arrivée au restaurant » : il est installé.'),
    todo('La chambre 118 annule. Touchez « Annuler la réservation ».', 'ask-cancel', 'Le bouton est sur sa ligne.'),
    todo('Vérifiez la chambre, puis confirmez l’annulation.', 'cancel-booking', 'Touchez « Confirmer l’annulation ».'),
    read('La table est rendue au restaurant. Un client déjà arrivé ne peut plus être annulé ici.')
  ], {calm: true, guide: 'reception-status'}),
  // — Responsable —
  L('team', ['manager'], 'Mon équipe', 'Ajouter un employé', 'Créer un profil et son code personnel.', {screen: 'team'}, [
    todo('Touchez « Ajouter un employé ».', 'open', 'Le bouton est sous la liste.'),
    todo('Indiquez un prénom fictif et un code à 4 chiffres, puis créez le profil.', 'team-save', 'Le prénom et les 4 chiffres sont obligatoires.', ['draft-name', 'draft-role', 'draft-pin']),
    read('Le profil est prêt. Donnez le code à la personne concernée, et à elle seule.', 'Le code ouvre un poste de service. Il ne donne jamais accès à Gestion ni à la Réception.')
  ], {quick: true, setup: true}),
  L('device', ['manager'], 'Mon équipe', 'Associer une tablette', 'Autoriser un appareil une seule fois.', {screen: 'device'}, [
    todo('Touchez « Générer un code d’association ».', 'pair', 'Le bouton est sous le nom de l’appareil.'),
    read('Sur la tablette, scannez le QR code ou tapez le code. Le QR code n’est pas obligatoire : une tablette sans caméra convient.'),
    todo('Simulez l’association sur la tablette.', 'pair-done', 'Touchez « Simuler la saisie sur la tablette ».'),
    read('La tablette reste associée. Plusieurs employés peuvent s’y connecter, chacun avec son code.', 'Tablette perdue ou remplacée : « Révoquer cet appareil » ferme sa session.')
  ], {quick: true, setup: true}),
  L('ranks-manager', ['manager'], 'Mon équipe', 'Travailler avec ou sans rangs', 'Choisir l’organisation qui convient à la salle.', {screen: 'ranks'}, [
    read('Avec les rangs, chaque serveur intervient sur ses tables. Un renfort temporaire peut être donné, de 15 minutes à 2 heures.'),
    todo('Désactivez les rangs.', 'ranks-off', 'Touchez l’interrupteur « Organisation par rangs ».', ['ranks']),
    read('Sans rangs, seuls les serveurs autorisés travaillent sur tout le service. Pensez à donner cette autorisation dans leur profil.', 'Aucun de ces réglages ne donne accès à Gestion.')
  ], {setup: true}),
  L('rooms', ['manager'], 'Préparer le service', 'Ouvrir ou garder une salle en réserve', 'Adapter les places disponibles au service.', {screen: 'rooms'}, [
    todo('Le service sera calme. Touchez la Véranda.', 'room', 'La Véranda est la deuxième salle.'),
    todo('Mettez-la en réserve.', 'room-reserve', 'Touchez « En réserve ».', ['room-apply']),
    read('Ses places ne sont plus proposées aux réservations. Vous pouvez la rouvrir pendant le service.', 'Les postes de service voient l’état de chaque salle. Si des clients y sont déjà attendus, LiveFloor refuse le changement pour les protéger.')
  ], {quick: true, setup: true, guide: 'management'}),
  L('passages', ['manager'], 'Pendant le service', 'Qui installe un passage', 'Savoir ce qui reste sur votre écran.', {screen: 'cases', cases: walkCases}, [
    read('Un serveur habilité peut installer un client extérieur, sur une seule table. L’habilitation vaut pour un profil et un service.'),
    read('Chambre d’hôtel, tables réunies et second occupant restent sur votre écran.', 'Sans habilitation, tous les passages vous reviennent.'),
    read('Si une demande est interrompue, elle apparaît dans « Passages à vérifier », dans Équipe et accès.', 'Relisez-la avant de confirmer : rien n’est installé deux fois.')
  ]),
  L('closeout', ['manager'], 'Finir la journée', 'Régulariser une journée oubliée', 'Vérifier les oublis, puis clôturer.', {screen: 'closeout'}, [
    todo('Essayez de clôturer la journée d’hier.', 'refused:close-day', 'Touchez « Clôturer la journée ».', ['close-day']),
    read('LiveFloor refuse : le départ de la table 3 n’a jamais été confirmé. Rien n’est deviné automatiquement.'),
    todo('Touchez « Vérifier » sur la table 3.', 'forgot', 'Le bouton est sur la ligne de la table 3.'),
    todo('Les clients sont bien partis hier soir. Confirmez.', 'forgot-yes', 'Touchez « Oui, ils sont partis ».'),
    todo('Clôturez maintenant la journée.', 'close-day', 'Touchez « Clôturer la journée ».')
  ], {calm: true, guide: 'closeout'})
]);

/** Fonctions annoncées mais non prouvées ou non activées : lecture seule. */
export const UPCOMING = Object.freeze([
  {id: 'walkin-station', roles: ['server', 'manager'], title: 'Passage depuis le poste, en service réel', text: 'Essayé sur deux postes, mais désactivé par défaut. Sans habilitation du profil pour le service, le responsable installe les passages.'},
  {id: 'space-entry', roles: ['host', 'server', 'manager'], title: 'Entrée « Qui utilise LiveFloor ? »', text: 'En préparation. L’entrée actuelle est « Choisissez votre profil ».'},
  {id: 'close-hour', roles: ['manager'], title: 'Heure de clôture par établissement', text: 'En préparation. La journée se clôture aujourd’hui après vérification de tous les dossiers.'},
  {id: 'direction-report', roles: ['manager'], title: 'Nouveau rapport de direction', text: 'En préparation, avec un export PDF et Excel.'}
]);

/** Astuces : `when` = moment où elles deviennent utiles. */
export const TIPS = Object.freeze([
  {id: 'two-tables', roles: ['host', 'server'], when: 'accompany', text: 'Deux tables sont proposées. La première est déjà choisie, la seconde est à un geste.'},
  {id: 'lock-pin', roles: ['host', 'server'], when: 'pin', text: 'Avant de poser la tablette, touchez votre prénom pour verrouiller.'},
  {id: 'other-escort', roles: ['host', 'server', 'manager'], when: 'install', text: '« Un autre poste » sur une arrivée signifie qu’un collègue s’en occupe déjà.'},
  {id: 'offline-paper', roles: ['host', 'server'], when: 'offline', text: 'En cas de coupure, laissez l’écran ouvert : le service revient tout seul.'},
  {id: 'late-table', roles: ['host', 'server', 'manager'], when: 'release', text: 'Une table qui dépasse sa durée n’est pas forcément partie. Allez voir avant de libérer.'},
  {id: 'room-check', roles: ['host', 'server'], when: 'station-rooms', text: '« À vérifier » sur une table ne veut pas dire qu’elle est libre. Attendez, ou demandez au responsable.'},
  {id: 'capacity', roles: ['manager', 'reception'], when: 'rooms', text: 'Une salle en réserve retire ses places des créneaux proposés à la Réception.'},
  {id: 'full-slot', roles: ['reception'], when: 'slot', text: 'Créneau complet ? Les heures voisines ont souvent encore des places.'},
  {id: 'shortcut', roles: ['manager'], when: 'team', pointer: 'fine', text: 'Au clavier, la touche « / » ouvre la recherche de LiveFloor.'}
]);

/** À cocher soi-même avant un vrai service. */
export const READY = Object.freeze({
  manager: [['staff', 'Chaque employé a son propre code'], ['tablet', 'Les tablettes du service sont associées'], ['rooms', 'Les salles du service sont vérifiées']],
  host: [['code', 'J’ai reçu mon code personnel'], ['who', 'Je sais à qui demander de l’aide'], ['plan', 'J’ai repéré les tables sur le plan']],
  server: [['code', 'J’ai reçu mon code personnel'], ['rank', 'Je connais mes tables pour ce service'], ['who', 'Je sais à qui demander de l’aide']],
  reception: [['access', 'J’ouvre l’espace Réception avec mon compte'], ['hours', 'Je connais les horaires du restaurant'], ['who', 'Je sais joindre le restaurant']]
});

export const DEMO = Object.freeze([
  {say: 'La Réception réserve pour la chambre 204, à 19:30.', side: 'reception', actions: [['pax', '-'], ['pax', '+'], ['slot', '19:30'], ['room-number', '204'], ['book']]},
  {say: 'Le restaurant voit l’arrivée aussitôt, avec une table proposée.', side: 'service', actions: []},
  {say: 'L’accueil prend le client en charge. Tous les postes le voient.', side: 'service', actor: 'ines', actions: [['accompany', 'b1']]},
  {say: 'Il est installé en un geste. La Réception voit qu’il est arrivé.', side: 'both', actions: [['install']]},
  {say: 'Le repas terminé, une personne confirme le départ. La table redevient libre partout.', side: 'service', actions: [['table', '3'], ['release'], ['release-yes']], calm: true}
]);

export const lessonsFor = (role, mode = 'full') => LESSONS.filter(l => l.roles.includes(role) && (mode !== 'quick' || l.quick));
export const upcomingFor = role => UPCOMING.filter(u => u.roles.includes(role));
export const minutes = list => Math.max(1, Math.round(list.reduce((n, l) => n + l.steps.length, 0) * 12 / 60));

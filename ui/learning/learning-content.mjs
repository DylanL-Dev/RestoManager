// LF-ONBOARDING-01 — contenu du didacticiel par métier. Données et fonctions pures, sans page ni réseau.
//
// Chaque leçon annonce son état réel : `needs` nomme une capacité lue dans l'application, `soon` une fonction
// encore en validation. Rien n'est présenté comme disponible sans preuve.

const lesson = (title, icon, text, points = [], extra = {}) => Object.freeze({ title, icon, text, points, ...extra });

export const LESSONS = Object.freeze({
  spaces: lesson('Un espace pour chaque métier', 'users', 'Le responsable, la Réception et les employés n’ont pas les mêmes écrans ni les mêmes droits.', ['Le compte Responsable règle l’établissement et suit tout le service.', 'La Réception réserve et suit les arrivées, sans toucher aux tables.', 'Chaque employé a son espace personnel, ouvert par son code.']),
  team: lesson('Créer les accès de l’équipe', 'key-round', 'Dans Gestion, Mon établissement, ouvrez Équipe et accès.', ['Un profil par personne, avec son code à 4 chiffres.', 'Après plusieurs erreurs, le code se bloque : le responsable le débloque.', 'Un profil ou un appareil peut être révoqué à tout moment.'], { needs: 'employees', practice: 'setup' }),
  device: lesson('Associer une tablette, une seule fois', 'shield-check', 'L’association relie l’appareil à l’établissement. Elle ne se refait pas à chaque service.', ['Le QR code est facultatif : un code ou un lien suffit.', 'Associer l’appareil ferme la session Gestion sur celui-ci : préparez l’équipe avant.', 'La Réception et la Gestion ne s’ouvrent jamais avec un code employé.'], { needs: 'employees', practice: 'setup' }),
  ranks: lesson('Travailler avec ou sans rangs', 'layout-grid', 'Les rangs sont facultatifs. Vous choisissez selon votre organisation.', ['Activés : chacun travaille dans son rang, avec un renfort temporaire possible.', 'Désactivés : le responsable autorise explicitement l’accès à tout le service.', 'Sans rang ni autorisation, l’employé voit « Votre périmètre de service reste à définir ».'], { needs: 'employees', practice: 'setup' }),
  allergies: lesson('Allergies : un accès à part', 'shield-check', 'Un employé voit les allergies seulement si le responsable l’a autorisé, et dans son périmètre.', ['Sans cet accès, demandez toujours au responsable ou en cuisine.', 'L’absence d’information ne veut jamais dire « aucune allergie ».'], { needs: 'employees', practice: 'setup' }),
  rooms: lesson('Ouvrir les bonnes salles', 'layout-grid', 'Pour chaque jour et chaque service, une salle est ouverte, en réserve ou fermée.', ['Places physiques : toutes les places de l’établissement.', 'Places ouvertes : celles des salles ouvertes pour ce service.', 'Une salle occupée reste ouverte jusqu’au départ des clients.'], { needs: 'rooms', practice: 'rooms' }),
  pin: lesson('Ouvrir et verrouiller son espace', 'key-round', 'Choisissez votre profil, saisissez votre code, travaillez. Verrouillez en quittant la tablette.', ['« Verrouiller » cache aussitôt le service.', '« Changer d’utilisateur » laisse la place à un collègue.', 'Après 5 minutes sans activité, l’espace se verrouille seul.', 'Votre code n’est jamais conservé sur l’appareil. Ne le partagez pas.'], { needs: 'employees' }),
  escort: lesson('Prendre un client en charge', 'users', '« Je l’accompagne » prévient l’équipe : un seul poste s’occupe de ce client.', ['Les autres postes voient qu’un collègue l’accompagne.', 'Vous pouvez encore changer de table avant l’installation.', 'Après un rechargement, choisissez « Reprendre l’accompagnement ».', 'La prise en charge se fait depuis une session personnelle, pas depuis le compte Responsable partagé.'], { needs: 'escort', practice: 'service' }),
  seat: lesson('Installer, puis libérer', 'utensils', 'Le client est installé quand vous validez, et la table est libre quand vous confirmez son départ.', ['Attendez le message de réussite avant de passer au client suivant.', 'Une durée dépassée ne libère jamais une table.', 'La libération demande toujours une confirmation.'], { practice: 'service' }),
  plan: lesson('Lire le plan de salle', 'layout-grid', 'Live Floor montre les tables, les clients attendus et la salle choisie.', ['La recherche retrouve un client, une chambre ou une table.', 'Le plein écran laisse toute la place au plan.', 'Planning montre la suite du service.'], { needs: 'liveFloor' }),
  rush: lesson('Aller vite en Coup de feu', 'zap', 'L’écran garde les arrivées et les deux meilleures tables pour chaque groupe.', ['Gardez la seconde proposition comme solution de repli.', '« Toutes les tables » reste disponible si aucune ne convient.'], { needs: 'express', practice: 'rush' }),
  offline: lesson('Garder le cap sans réseau', 'wifi-off', 'Hors ligne, aucune action n’est confirmée. Au retour du réseau, vérifiez avant de recommencer.', ['Une erreur ne vaut jamais confirmation.', 'Sur un poste employé, les données des clients sont masquées hors ligne.', 'Au retour, votre prise en charge peut être reprise.'], { practice: 'incident' }),
  alerts: lesson('Traiter les notifications', 'bell', 'La cloche rassemble ce qui demande votre attention.', ['Lire une alerte ne règle pas la situation.', 'Retirer une alerte ne la résout pas non plus.'], { guide: 'notifications' }),
  book: lesson('Réserver sans choisir de table', 'calendar-plus', 'Indiquez la chambre, les couverts et un créneau. Le restaurant attribue la table.', ['Disponible : le créneau peut être confirmé.', 'Complet ou chambre occupée : choisissez un autre horaire.', 'À revérifier : ne promettez rien au client.'], { practice: 'reception', guide: 'new-booking' }),
  follow: lesson('Suivre l’arrivée du client', 'clipboard-list', 'Confirmée ne veut pas dire arrivée. Le suivi indique quand le client est installé.', ['Les allergies et consignes sont transmises au restaurant.', 'La Réception ne choisit, n’installe et ne libère aucune table.'], { practice: 'reception', guide: 'reception-status' }),
  stationPassage: lesson('Client de passage sur poste employé', 'user-plus', 'Accueillir un client sans réservation depuis l’espace personnel si le poste et les droits l’autorisent.', ['Le passage salarié est livré sur DEV ; vérifiez les droits du poste.', 'Les parcours hors de son périmètre restent au Responsable.'], { needs: 'stationPassage' }),
  stationRooms: lesson('État des salles sur poste employé', 'layout-grid', 'Voir les salles ouvertes, en réserve ou fermées lorsque le poste expose ce périmètre.', ['Le poste salarié affiche les salles selon ses permissions.', 'Une salle non confirmée ne donne aucune disponibilité.'], { needs: 'stationRooms' }),
  newScreens: lesson('Nouveaux écrans Tables et Ajouter un client', 'sparkles', 'Les nouveaux écrans Responsable sont livrés sur DEV. Leur disponibilité dépend de l’activation locale.', ['Tables V2 : consulter les tables, puis Agir sur une table pour les actions historiques.', 'Ajouter un client : confirmer sur les créneaux réellement proposés, avec repli historique.'], { needs: 'newScreens' }),
});

/** `quick` : prise en main. `deep` : suite du parcours. `soon` : ce qui arrive, jamais compté dans la progression. */
export const JOBS = Object.freeze({
  responsable: { title: 'Responsable', icon: 'shield-check', role: 'restaurant', minutes: 5, text: 'Préparer l’équipe, ouvrir les salles, suivre le service.', quick: ['spaces', 'team', 'device', 'rooms'], deep: ['ranks', 'allergies', 'plan', 'rush', 'seat', 'alerts', 'offline', 'stationPassage', 'stationRooms', 'newScreens'], practices: ['setup', 'rooms', 'service', 'rush', 'incident'], soon: [] },
  accueil: { title: 'Accueil', icon: 'users', role: 'restaurant', minutes: 4, text: 'Reconnaître le client, l’accompagner, l’installer.', quick: ['pin', 'escort', 'seat'], deep: ['plan', 'rush', 'allergies', 'offline', 'stationPassage', 'stationRooms'], practices: ['service', 'rush', 'incident'], soon: [] },
  serveur: { title: 'Serveur', icon: 'utensils', role: 'restaurant', minutes: 4, text: 'Suivre ses tables et confirmer les départs.', quick: ['pin', 'ranks', 'seat'], deep: ['escort', 'allergies', 'offline', 'stationPassage', 'stationRooms'], practices: ['service', 'incident'], soon: [] },
  reception: { title: 'Réception', icon: 'bed-double', role: 'reception', minutes: 3, text: 'Réserver pour un client de l’hôtel et suivre son arrivée.', quick: ['book', 'follow', 'alerts'], deep: ['offline'], practices: ['reception', 'incident'], soon: [] },
});

/** Le compte Restaurant voit aussi le métier Réception, pour présenter l'ensemble. La Réception ne voit que le sien. */
export const jobsFor = role => role === 'reception' ? ['reception'] : role === 'restaurant' ? ['responsable', 'accueil', 'serveur', 'reception'] : [];
export const canPresentDemo = role => role === 'restaurant';

export function lessonStatus(id, caps = {}) {
  const l = LESSONS[id];
  return !l || l.soon ? 'soon' : !l.needs || caps[l.needs] === true ? 'ready' : 'activation';
}
export const STATUS_LABEL = Object.freeze({ ready: 'Disponible', activation: 'Selon activation', soon: 'En préparation' });

/** Checklist d'un métier : leçons lues et exercices réussis. `soon` n'y figure jamais. */
export function checklist(jobId, plus = {}) {
  const job = Object.hasOwn(JOBS, jobId) ? JOBS[jobId] : null;
  if (!job) return null;
  const item = (kind, id) => ({ kind, id, done: plus[kind]?.[id] === true });
  const quick = job.quick.map(id => item('seen', id)), deep = job.deep.map(id => item('seen', id)), practices = job.practices.map(id => item('done', id));
  const all = [...quick, ...practices, ...deep], done = all.filter(x => x.done).length;
  return { quick, deep, practices, done, total: all.length, next: all.find(x => !x.done) ?? null, quickDone: quick.every(x => x.done), complete: done === all.length };
}

/** Relit des préférences enregistrées sans rien supposer de leur forme. */
export function readPlus(raw) {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const flags = v => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([k, x]) => x === true && /^[A-Za-z-]{1,40}$/.test(k)));
  const time = v => (Number.isFinite(v) && v > 0 ? v : 0);
  return { seen: flags(o.seen), done: flags(o.done), tips: flags(o.tips), tipsOff: o.tipsOff === true, tipAt: time(o.tipAt), cheers: flags(o.cheers), cheersOff: o.cheersOff === true, cheerAt: time(o.cheerAt), demo: Number.isInteger(o.demo) && o.demo >= 0 ? o.demo : 0 };
}

/**
 * Leçons utiles à un employé selon ses droits réels (contrat proposé pour l'espace personnel, non raccordé).
 * `rights` vient du serveur : { ranksEnabled, hasRank, wholeService, allergies, escort, release }.
 */
export function employeeLessons(rights = {}) {
  const scoped = rights.ranksEnabled === true ? rights.hasRank === true : rights.wholeService === true;
  if (!scoped) return ['pin', 'ranks'];
  return ['pin', ...(rights.ranksEnabled === true ? ['ranks'] : []), ...(rights.escort === true ? ['escort'] : []), ...(rights.release === true ? ['seat'] : []), ...(rights.allergies === true ? ['allergies'] : []), 'offline'];
}

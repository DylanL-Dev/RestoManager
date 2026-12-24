import { t } from '../schema.mjs';
import { commercialVars, sampleCommercial, SAMPLE_BASE, hello, fmtDate, fmtTime } from '../common.mjs';

const REASON = 'Vous recevez ce message car vous avez demandé à être informé(e) de LiveFloor.';

export default [
  {
    id: 'commercial-bienvenue', category: 'commercial', label: 'Bienvenue', priority: 1,
    vars: { ...commercialVars, firstName: t.string({ max: 40, optional: true }), restaurantName: t.string({ max: 80, optional: true }), startUrl: t.url() },
    sample: { ...sampleCommercial, firstName: 'Camille', restaurantName: 'La Table des Halles', startUrl: `${SAMPLE_BASE}/premiers-pas` },
    build: (v) => ({
      subject: 'Bienvenue sur LiveFloor',
      preheader: 'Votre service, vos tables et vos arrivées réunis sur un seul écran.',
      reason: REASON,
      hero: { icon: 'sparkles', eyebrow: 'Bienvenue', title: v.restaurantName ? `Bienvenue, ${v.restaurantName}` : 'Bienvenue sur LiveFloor', intro: `${hello(v.firstName)} merci de nous rejoindre. LiveFloor réunit réservations, arrivées et service en salle sur un seul écran, pour un service plus calme.` },
      blocks: [
        { type: 'heading', text: 'Vos trois premiers pas' },
        { type: 'steps', items: [['Renseignez vos ', { b: 'horaires et vos salles' }, '.'], ['Dessinez votre ', { b: 'plan de tables' }, ' en quelques minutes.'], ['Ouvrez le ', { b: 'service' }, ' et suivez les arrivées en direct.']] },
        { type: 'button', label: 'Commencer la configuration', url: v.startUrl },
        { type: 'features', items: [
          { icon: 'layout-dashboard', title: 'Un seul écran', text: 'Réservations, passages et tables visibles d’un coup d’œil.' },
          { icon: 'zap', title: 'Coup de feu maîtrisé', text: 'Libérez et attribuez une table en deux gestes.' },
        ] },
        { type: 'p', muted: true, text: 'Une question ? Répondez simplement à ce message, notre équipe vous lit.' },
      ],
    }),
  },
  {
    id: 'commercial-demo', category: 'commercial', label: 'Démonstration',
    vars: { ...commercialVars, firstName: t.string({ max: 40, optional: true }), demoDate: t.date(), demoTime: t.time(), durationMinutes: t.int({ min: 10, max: 120 }), joinUrl: t.url(), rescheduleUrl: t.url({ optional: true }) },
    sample: { ...sampleCommercial, firstName: 'Camille', demoDate: '2027-01-14', demoTime: '15:00', durationMinutes: 30, joinUrl: `${SAMPLE_BASE}/demo/rejoindre`, rescheduleUrl: `${SAMPLE_BASE}/demo/deplacer` },
    build: (v) => ({
      subject: 'Votre démonstration LiveFloor est planifiée',
      preheader: `${fmtDate(v.demoDate)} à ${fmtTime(v.demoTime)} · ${v.durationMinutes} minutes`,
      reason: 'Vous recevez ce message car vous avez demandé une démonstration de LiveFloor.',
      hero: { icon: 'monitor', eyebrow: 'Démonstration', title: 'Rendez-vous pris', intro: `${hello(v.firstName)} nous vous présenterons LiveFloor sur un service type, avec vos questions au centre.` },
      blocks: [
        { type: 'details', rows: [
          { icon: 'calendar-days', label: 'Date', value: fmtDate(v.demoDate) },
          { icon: 'clock-3', label: 'Heure (Paris)', value: fmtTime(v.demoTime) },
          { icon: 'alarm-clock', label: 'Durée', value: `${v.durationMinutes} minutes` },
        ] },
        { type: 'button', label: 'Rejoindre la démonstration', url: v.joinUrl },
        ...(v.rescheduleUrl ? [{ type: 'p', muted: true, text: 'Un empêchement ? Choisissez un autre créneau depuis le lien ci-dessous.' }, { type: 'button', variant: 'secondary', label: 'Déplacer le rendez-vous', url: v.rescheduleUrl }] : []),
      ],
    }),
  },
  {
    id: 'commercial-presentation', category: 'commercial', label: 'Présentation',
    vars: { ...commercialVars, firstName: t.string({ max: 40, optional: true }), discoverUrl: t.url(), demoUrl: t.url() },
    sample: { ...sampleCommercial, firstName: 'Camille', discoverUrl: `${SAMPLE_BASE}/decouvrir`, demoUrl: `${SAMPLE_BASE}/demo` },
    build: (v) => ({
      subject: 'LiveFloor : le service en salle, enfin sur un seul écran',
      preheader: 'Réservations, arrivées, tables : tout est synchronisé en direct.',
      reason: REASON,
      hero: { icon: 'chef-hat', eyebrow: 'Présentation', title: 'Simplifiez votre service', intro: `${hello(v.firstName)} LiveFloor accompagne les équipes de salle du premier appel jusqu’au dernier couvert.` },
      blocks: [
        { type: 'features', items: [
          { icon: 'calendar-days', title: 'Réservations centralisées', text: 'En ligne, par téléphone ou sur place : un seul carnet.' },
          { icon: 'table-2', title: 'Plan de salle vivant', text: 'Chaque table affiche son état en temps réel.' },
          { icon: 'users', title: 'Toute l’équipe synchronisée', text: 'Accueil, salle et direction voient la même chose.' },
        ] },
        { type: 'button', label: 'Découvrir LiveFloor', url: v.discoverUrl },
        { type: 'button', variant: 'secondary', label: 'Demander une démonstration', url: v.demoUrl },
      ],
    }),
  },
  {
    id: 'commercial-invitation-pilote', category: 'commercial', label: 'Invitation pilote', priority: 4,
    vars: { ...commercialVars, firstName: t.string({ max: 40, optional: true }), restaurantName: t.string({ max: 80 }), pilotStartDate: t.date(), replyByDate: t.date(), acceptUrl: t.url(), detailsUrl: t.url({ optional: true }) },
    sample: { ...sampleCommercial, firstName: 'Camille', restaurantName: 'La Table des Halles', pilotStartDate: '2027-02-01', replyByDate: '2027-01-20', acceptUrl: `${SAMPLE_BASE}/pilote/accepter`, detailsUrl: `${SAMPLE_BASE}/pilote/programme` },
    build: (v) => ({
      subject: `${v.restaurantName}, rejoignez le programme pilote LiveFloor`,
      preheader: `Places limitées · réponse souhaitée avant le ${fmtDate(v.replyByDate)}`,
      reason: 'Vous recevez cette invitation car votre établissement a été proposé pour le programme pilote LiveFloor.',
      hero: { icon: 'flag', eyebrow: 'Programme pilote', title: 'Vous êtes invité(e) à piloter LiveFloor', intro: `${hello(v.firstName)} nous ouvrons un nombre limité de places pilotes et nous serions ravis d’accueillir ${v.restaurantName}.` },
      blocks: [
        { type: 'details', title: 'Le programme en bref', rows: [
          { icon: 'calendar-days', label: 'Démarrage', value: fmtDate(v.pilotStartDate) },
          { icon: 'life-buoy', label: 'Accompagnement', value: 'Installation guidée et suivi dédié' },
          { icon: 'clipboard-check', label: 'Votre rôle', value: 'Utiliser LiveFloor en service et partager vos retours' },
        ] },
        { type: 'notice', tone: 'info', title: 'Réponse souhaitée', text: `Merci de nous répondre avant le ${fmtDate(v.replyByDate)}. Les conditions détaillées vous seront transmises avant tout engagement.` },
        { type: 'button', label: 'Accepter l’invitation', url: v.acceptUrl },
        ...(v.detailsUrl ? [{ type: 'button', variant: 'secondary', label: 'Lire le programme', url: v.detailsUrl }] : []),
      ],
    }),
  },
  {
    id: 'commercial-nouveautes', category: 'commercial', label: 'Nouveautés',
    vars: { ...commercialVars, firstName: t.string({ max: 40, optional: true }), editionLabel: t.string({ max: 40 }), releaseNotesUrl: t.url() },
    sample: { ...sampleCommercial, firstName: 'Camille', editionLabel: 'Janvier 2027', releaseNotesUrl: `${SAMPLE_BASE}/nouveautes` },
    build: (v) => ({
      subject: `Nouveautés LiveFloor · ${v.editionLabel}`,
      preheader: 'Plan de salle plein écran, rangs et arrivées plus lisibles.',
      reason: 'Vous recevez ce message car vous êtes inscrit(e) aux nouveautés LiveFloor.',
      hero: { icon: 'star', eyebrow: `Nouveautés · ${v.editionLabel}`, title: 'Ce qui change dans LiveFloor', intro: `${hello(v.firstName)} voici les améliorations de ce mois, pensées avec les équipes en salle.` },
      blocks: [
        { type: 'features', items: [
          { icon: 'monitor', title: 'Plan de salle plein écran', text: 'Une vue dédiée pour la tablette de l’accueil.' },
          { icon: 'users', title: 'Rangs de service', text: 'Répartissez les tables entre vos serveurs.' },
          { icon: 'bell', title: 'Arrivées plus claires', text: 'Les clients attendus ressortent au bon moment.' },
        ] },
        { type: 'button', label: 'Voir toutes les nouveautés', url: v.releaseNotesUrl },
      ],
    }),
  },
];

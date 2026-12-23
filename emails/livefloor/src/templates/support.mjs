import { t } from '../schema.mjs';
import { commonVars, sampleCommon, SAMPLE_BASE, hello, fmtDate, fmtTime } from '../common.mjs';

const ticket = { ...commonVars, firstName: t.string({ max: 40, optional: true }), ticketId: t.string({ max: 24 }), subjectLine: t.string({ max: 120 }), ticketUrl: t.url() };
const sample = (extra = {}) => ({ ...sampleCommon, firstName: 'Camille', ticketId: 'AS-1042', subjectLine: 'Le plan de salle ne s’affiche pas en plein écran', ticketUrl: `${SAMPLE_BASE}/assistance/AS-1042`, ...extra });
const reason = 'Vous recevez ce message car vous avez contacté l’assistance LiveFloor.';
const signedBy = 'L’équipe Assistance LiveFloor';

export default [
  {
    id: 'assistance-accuse-reception', category: 'support', label: 'Accusé de réception',
    vars: { ...ticket, responseTimeLabel: t.oneOf(['sous 4 heures ouvrées', 'sous 1 jour ouvré', 'sous 2 jours ouvrés']) },
    sample: sample({ responseTimeLabel: 'sous 1 jour ouvré' }),
    build: (v) => ({
      reason, signedBy,
      subject: `Demande reçue · ${v.ticketId}`,
      preheader: `Nous revenons vers vous ${v.responseTimeLabel}.`,
      hero: { icon: 'inbox', eyebrow: 'Assistance', title: 'Nous avons bien reçu votre demande', intro: `${hello(v.firstName)} merci pour votre message. Un membre de l’équipe le prend en charge.` },
      blocks: [
        { type: 'details', rows: [
          { icon: 'file-text', label: 'Numéro de suivi', value: v.ticketId },
          { icon: 'mail', label: 'Objet', value: v.subjectLine },
          { icon: 'clock-3', label: 'Délai de réponse estimé', value: v.responseTimeLabel },
        ] },
        { type: 'button', variant: 'secondary', label: 'Suivre ma demande', url: v.ticketUrl },
        { type: 'p', muted: true, text: 'Pour compléter votre demande, répondez à ce message en conservant le numéro de suivi dans l’objet. N’y joignez aucun mot de passe ni donnée bancaire.' },
      ],
    }),
  },
  {
    id: 'assistance-reponse-signalement', category: 'support', label: 'Réponse au signalement', priority: 5,
    vars: { ...ticket, agentFirstName: t.string({ max: 40 }), answer: t.string({ max: 900 }), replyUrl: t.url() },
    sample: sample({ agentFirstName: 'Sam', answer: 'Merci pour votre signalement. Le passage en plein écran était bloqué sur certaines tablettes après une mise en veille. Une correction est en cours de validation ; en attendant, fermez puis rouvrez l’onglet du service pour retrouver l’affichage.', replyUrl: `${SAMPLE_BASE}/assistance/AS-1042/repondre` }),
    build: (v) => ({
      reason, signedBy: `${v.agentFirstName}, Assistance LiveFloor`,
      subject: `Réponse à votre signalement · ${v.ticketId}`,
      preheader: `${v.agentFirstName} vous a répondu au sujet de « ${v.subjectLine} »`,
      hero: { icon: 'life-buoy', eyebrow: 'Assistance', title: 'Nous avons une réponse pour vous', intro: `${hello(v.firstName)} ${v.agentFirstName} a étudié votre signalement.` },
      blocks: [
        { type: 'quote', label: `Votre signalement · ${v.ticketId}`, text: v.subjectLine },
        { type: 'p', text: v.answer },
        { type: 'button', label: 'Répondre', url: v.replyUrl },
        { type: 'button', variant: 'secondary', label: 'Voir le suivi', url: v.ticketUrl },
      ],
    }),
  },
  {
    id: 'assistance-resolution-incident', category: 'support', label: 'Résolution d’incident',
    vars: { ...commonVars, firstName: t.string({ max: 40, optional: true }), incidentTitle: t.string({ max: 120 }), startedDate: t.date(), startedTime: t.time(), resolvedDate: t.date(), resolvedTime: t.time(), impact: t.string({ max: 300 }), actionNeeded: t.string({ max: 300, optional: true }), statusUrl: t.url() },
    sample: { ...sampleCommon, firstName: 'Camille', incidentTitle: 'Synchronisation des arrivées ralentie', startedDate: '2027-01-08', startedTime: '19:05', resolvedDate: '2027-01-08', resolvedTime: '19:40', impact: 'Les arrivées pouvaient apparaître avec un léger retard sur les écrans de salle. Aucune réservation n’a été perdue.', statusUrl: `${SAMPLE_BASE}/etat-du-service` },
    build: (v) => ({
      reason: 'Vous recevez ce message car votre établissement utilise LiveFloor et a pu être concerné par cet incident.', signedBy,
      subject: `Incident résolu : ${v.incidentTitle}`,
      preheader: `Résolu le ${fmtDate(v.resolvedDate)} à ${fmtTime(v.resolvedTime)}.`,
      hero: { icon: 'check-check', eyebrow: 'Incident résolu', title: 'Le service fonctionne normalement', intro: `${hello(v.firstName)} l’incident ci-dessous est résolu. Merci pour votre patience.` },
      blocks: [
        { type: 'details', title: v.incidentTitle, rows: [
          { icon: 'triangle-exclamation-point', label: 'Début', value: `${fmtDate(v.startedDate)} à ${fmtTime(v.startedTime)}` },
          { icon: 'circle-check', label: 'Résolution', value: `${fmtDate(v.resolvedDate)} à ${fmtTime(v.resolvedTime)}` },
        ] },
        { type: 'heading', text: 'Ce qui s’est passé' },
        { type: 'p', text: v.impact },
        v.actionNeeded ? { type: 'notice', tone: 'warning', title: 'Action recommandée', text: v.actionNeeded } : { type: 'notice', tone: 'success', title: 'Aucune action de votre part', text: 'Vous n’avez rien à faire.' },
        { type: 'button', variant: 'secondary', label: 'Voir l’état du service', url: v.statusUrl },
      ],
    }),
  },
];

import { t } from '../schema.mjs';
import { commonVars, establishmentVars, actionVar, toActions, establishmentOf, contactBlock, sampleCommon, sampleEstablishment, SAMPLE_BASE, hello, fmtDate, fmtTime, covers } from '../common.mjs';

const booking = { ...commonVars, ...establishmentVars, guestFirstName: t.string({ max: 40, optional: true }), reference: t.string({ max: 24 }), date: t.date(), time: t.time(), covers: t.int({ min: 1, max: 50 }), actions: actionVar };
const rows = (v) => [
  { icon: 'calendar-days', label: 'Date', value: fmtDate(v.date) },
  { icon: 'clock-3', label: 'Heure', value: fmtTime(v.time) },
  { icon: 'users', label: 'Couverts', value: covers(v.covers) },
  { icon: 'file-text', label: 'Référence', value: v.reference },
];
const actions = (v) => (v.actions?.length ? [{ type: 'actions', title: 'Vos actions', items: toActions(v.actions) }] : []);
const personal = { type: 'p', muted: true, text: 'Ces liens sont personnels : ne les partagez pas. Aucun compte n’est nécessaire.' };
const reason = (v) => `Vous recevez ce message car une réservation a été enregistrée à votre nom chez ${v.restaurantName}.`;
const sample = (extra = {}) => ({ ...sampleCommon, ...sampleEstablishment, guestFirstName: 'Alex', reference: 'LF-7K2Q', date: '2027-01-16', time: '20:00', covers: 4, ...extra });
const A = (types) => types.map((type) => ({ type, url: type === 'call' ? 'tel:0123456789' : `${SAMPLE_BASE}/reservation/${type}#jeton=EXEMPLE` }));

export default [
  {
    id: 'reservation-confirmation', category: 'reservation', label: 'Confirmation de réservation', priority: 2,
    vars: booking,
    sample: sample({ actions: A(['view', 'modify', 'cancel', 'directions']) }),
    build: (v) => ({
      establishment: establishmentOf(v), reason: reason(v),
      subject: `Réservation confirmée — ${v.restaurantName}`,
      preheader: `${fmtDate(v.date)} à ${fmtTime(v.time)} · ${covers(v.covers)}`,
      hero: { icon: 'circle-check', eyebrow: 'Réservation confirmée', title: 'Votre table vous attend', intro: `${hello(v.guestFirstName)} votre réservation est confirmée. Nous avons hâte de vous accueillir.` },
      blocks: [{ type: 'details', rows: rows(v) }, ...actions(v), ...contactBlock(v), personal],
    }),
  },
  {
    id: 'reservation-modification', category: 'reservation', label: 'Modification de réservation',
    vars: { ...booking, previousDate: t.date(), previousTime: t.time(), previousCovers: t.int({ min: 1, max: 50 }) },
    sample: sample({ previousDate: '2027-01-16', previousTime: '19:30', previousCovers: 2, actions: A(['view', 'cancel']) }),
    build: (v) => ({
      establishment: establishmentOf(v), reason: reason(v),
      subject: `Réservation modifiée — ${v.restaurantName}`,
      preheader: `Nouveau créneau : ${fmtDate(v.date)} à ${fmtTime(v.time)} · ${covers(v.covers)}`,
      hero: { icon: 'pencil', eyebrow: 'Réservation modifiée', title: 'Votre réservation a été mise à jour', intro: `${hello(v.guestFirstName)} voici le nouveau récapitulatif de votre réservation.` },
      blocks: [
        { type: 'details', title: 'Nouveau créneau', rows: rows(v) },
        { type: 'p', muted: true, text: `Précédemment : ${fmtDate(v.previousDate)} à ${fmtTime(v.previousTime)}, ${covers(v.previousCovers)}.` },
        ...actions(v), ...contactBlock(v), personal,
      ],
    }),
  },
  {
    id: 'reservation-annulation', category: 'reservation', label: 'Annulation de réservation',
    vars: { ...booking, cancelledBy: t.oneOf(['guest', 'restaurant']), rebookUrl: t.url({ optional: true }) },
    sample: sample({ cancelledBy: 'guest', rebookUrl: `${SAMPLE_BASE}/la-table-des-halles/reserver`, actions: A(['call']) }),
    build: (v) => ({
      establishment: establishmentOf(v), reason: reason(v),
      subject: `Réservation annulée — ${v.restaurantName}`,
      preheader: `${fmtDate(v.date)} à ${fmtTime(v.time)} · ${covers(v.covers)} · annulation enregistrée`,
      hero: { icon: 'circle-x', eyebrow: 'Réservation annulée', title: 'L’annulation est enregistrée', intro: v.cancelledBy === 'restaurant' ? `${hello(v.guestFirstName)} l’établissement a dû annuler votre réservation. Nous en sommes désolés.` : `${hello(v.guestFirstName)} votre annulation a bien été prise en compte. Merci de nous avoir prévenus.` },
      blocks: [
        { type: 'details', title: 'Réservation annulée', rows: rows(v) },
        ...(v.rebookUrl ? [{ type: 'button', label: 'Réserver une autre date', url: v.rebookUrl }] : []),
        ...actions(v), ...contactBlock(v),
      ],
    }),
  },
  {
    id: 'reservation-rappel', category: 'reservation', label: 'Rappel de réservation',
    vars: { ...booking, holdMinutes: t.int({ min: 5, max: 60, optional: true }) },
    sample: sample({ holdMinutes: 15, actions: A(['view', 'modify', 'cancel', 'call', 'directions']) }),
    build: (v) => ({
      establishment: establishmentOf(v), reason: reason(v),
      subject: `Rappel : ${v.restaurantName} vous attend à ${fmtTime(v.time)}`,
      preheader: `${fmtDate(v.date)} · ${covers(v.covers)} · pensez à prévenir en cas d’empêchement`,
      hero: { icon: 'bell', eyebrow: 'Rappel', title: 'À très bientôt', intro: `${hello(v.guestFirstName)} petit rappel de votre réservation. Un empêchement ? Prévenez l’établissement, la table pourra profiter à d’autres.` },
      blocks: [
        { type: 'details', rows: rows(v) },
        ...(v.holdMinutes ? [{ type: 'notice', tone: 'info', icon: 'clock-3', title: 'Bon à savoir', text: `La table est gardée ${v.holdMinutes} minutes après l’heure prévue.` }] : []),
        ...actions(v), ...contactBlock(v), personal,
      ],
    }),
  },
];

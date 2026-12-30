import { t } from '../schema.mjs';
import { commonVars, sampleCommon, SAMPLE_BASE, hello, fmtDate, fmtTime } from '../common.mjs';

const expiry = t.int({ min: 1, max: 168 });
const hours = (n) => `${n} heure${n > 1 ? 's' : ''}`;
const notYou = { type: 'p', muted: true, text: 'Vous n’êtes pas à l’origine de cette demande ? Ignorez ce message : aucune modification ne sera faite sans action de votre part.' };
const neverAsk = { type: 'notice', tone: 'info', icon: 'shield-check', title: 'Votre sécurité', text: 'LiveFloor ne vous demandera jamais votre mot de passe ni un code par e-mail ou par téléphone.' };

export default [
  {
    id: 'compte-activation', category: 'account', label: 'Activation du compte', priority: 3,
    vars: { ...commonVars, firstName: t.string({ max: 40, optional: true }), activationUrl: t.url(), expiresInHours: expiry },
    sample: { ...sampleCommon, firstName: 'Camille', activationUrl: `${SAMPLE_BASE}/activer#jeton=EXEMPLE`, expiresInHours: 24 },
    build: (v) => ({
      subject: 'Activez votre compte LiveFloor',
      preheader: `Confirmez votre adresse pour ouvrir votre espace. Lien valable ${hours(v.expiresInHours)}.`,
      reason: 'Vous recevez ce message car un compte LiveFloor vient d’être créé avec cette adresse.',
      hero: { icon: 'mail', eyebrow: 'Activation', title: 'Confirmez votre adresse', intro: `${hello(v.firstName)} il reste une étape : confirmez votre adresse e-mail pour activer votre compte LiveFloor.` },
      blocks: [
        { type: 'button', label: 'Activer mon compte', url: v.activationUrl },
        { type: 'notice', tone: 'warning', icon: 'clock-3', title: 'Lien temporaire', text: `Ce lien est personnel et valable ${hours(v.expiresInHours)}. Ne le transférez pas.` },
        { type: 'fallback', url: v.activationUrl },
        notYou,
      ],
    }),
  },
  {
    id: 'compte-reinitialisation', category: 'account', label: 'Réinitialisation du mot de passe',
    vars: { ...commonVars, firstName: t.string({ max: 40, optional: true }), resetUrl: t.url(), expiresInHours: expiry },
    sample: { ...sampleCommon, firstName: 'Camille', resetUrl: `${SAMPLE_BASE}/nouveau-mot-de-passe#jeton=EXEMPLE`, expiresInHours: 1 },
    build: (v) => ({
      subject: 'Réinitialisez votre mot de passe LiveFloor',
      preheader: `Lien valable ${hours(v.expiresInHours)}. Ignorez ce message si vous n’avez rien demandé.`,
      reason: 'Vous recevez ce message car une réinitialisation du mot de passe a été demandée pour votre compte.',
      hero: { icon: 'key-round', eyebrow: 'Mot de passe', title: 'Choisissez un nouveau mot de passe', intro: `${hello(v.firstName)} nous avons reçu une demande de réinitialisation du mot de passe de votre compte.` },
      blocks: [
        { type: 'button', label: 'Choisir un nouveau mot de passe', url: v.resetUrl },
        { type: 'notice', tone: 'warning', icon: 'clock-3', title: 'Lien temporaire', text: `Ce lien est valable ${hours(v.expiresInHours)} et ne fonctionne qu’une fois.` },
        { type: 'fallback', url: v.resetUrl },
        notYou,
        neverAsk,
      ],
    }),
  },
  {
    id: 'compte-invitation-collaborateur', category: 'account', label: 'Invitation d’un collaborateur',
    vars: { ...commonVars, inviterName: t.string({ max: 60 }), restaurantName: t.string({ max: 80 }), roleLabel: t.oneOf(['Direction', 'Accueil', 'Salle', 'Lecture seule']), acceptUrl: t.url(), expiresInHours: expiry },
    sample: { ...sampleCommon, inviterName: 'Camille Martin', restaurantName: 'La Table des Halles', roleLabel: 'Accueil', acceptUrl: `${SAMPLE_BASE}/invitation#jeton=EXEMPLE`, expiresInHours: 72 },
    build: (v) => ({
      subject: `${v.inviterName} vous invite sur LiveFloor`,
      preheader: `Rejoignez l’équipe de ${v.restaurantName} · rôle ${v.roleLabel}`,
      reason: `Vous recevez ce message car ${v.inviterName} vous a invité(e) à rejoindre ${v.restaurantName} sur LiveFloor.`,
      hero: { icon: 'user-plus', eyebrow: 'Invitation', title: `Rejoignez l’équipe de ${v.restaurantName}`, intro: `${v.inviterName} vous invite à utiliser LiveFloor pour le service de ${v.restaurantName}.` },
      blocks: [
        { type: 'details', rows: [
          { icon: 'store', label: 'Établissement', value: v.restaurantName },
          { icon: 'shield-check', label: 'Rôle proposé', value: v.roleLabel },
          { icon: 'clock-3', label: 'Validité de l’invitation', value: hours(v.expiresInHours) },
        ] },
        { type: 'button', label: 'Accepter l’invitation', url: v.acceptUrl },
        { type: 'fallback', url: v.acceptUrl },
        { type: 'p', muted: true, text: 'Vous ne connaissez pas cet établissement ? Ignorez simplement ce message.' },
      ],
    }),
  },
  {
    id: 'compte-alerte-securite', category: 'account', label: 'Alerte de sécurité',
    vars: { ...commonVars, firstName: t.string({ max: 40, optional: true }), eventLabel: t.oneOf(['Nouvelle connexion', 'Mot de passe modifié', 'Adresse e-mail modifiée', 'Plusieurs tentatives de connexion échouées']), eventDate: t.date(), eventTime: t.time(), deviceLabel: t.string({ max: 60 }), secureAccountUrl: t.url() },
    sample: { ...sampleCommon, firstName: 'Camille', eventLabel: 'Nouvelle connexion', eventDate: '2027-01-08', eventTime: '22:41', deviceLabel: 'Navigateur sur tablette', secureAccountUrl: `${SAMPLE_BASE}/securite` },
    build: (v) => ({
      subject: `Alerte de sécurité : ${v.eventLabel.toLowerCase()}`,
      preheader: `${fmtDate(v.eventDate)} à ${fmtTime(v.eventTime)} · vérifiez qu’il s’agit bien de vous.`,
      reason: 'Vous recevez ce message car une activité importante a eu lieu sur votre compte LiveFloor.',
      hero: { icon: 'shield', eyebrow: 'Sécurité', title: 'Vérifiez cette activité', intro: `${hello(v.firstName)} nous avons détecté l’activité suivante sur votre compte.` },
      blocks: [
        { type: 'details', rows: [
          { icon: 'bell', label: 'Événement', value: v.eventLabel },
          { icon: 'calendar-days', label: 'Date', value: fmtDate(v.eventDate) },
          { icon: 'clock-3', label: 'Heure (Paris)', value: fmtTime(v.eventTime) },
          { icon: 'monitor', label: 'Appareil', value: v.deviceLabel },
        ] },
        { type: 'p', text: [{ b: 'C’est vous ?' }, ' Vous n’avez rien à faire.'] },
        { type: 'notice', tone: 'danger', title: 'Ce n’est pas vous ?', text: 'Sécurisez votre compte maintenant : changez votre mot de passe et fermez les sessions ouvertes.' },
        { type: 'button', label: 'Sécuriser mon compte', url: v.secureAccountUrl },
        neverAsk,
      ],
    }),
  },
  {
    id: 'compte-confirmation-modification', category: 'account', label: 'Confirmation de modification',
    vars: { ...commonVars, firstName: t.string({ max: 40, optional: true }), changeLabel: t.oneOf(['Votre mot de passe', 'Votre adresse e-mail', 'Vos informations de profil', 'Les horaires de votre établissement', 'Les droits d’un collaborateur']), changeDate: t.date(), changeTime: t.time(), reviewUrl: t.url() },
    sample: { ...sampleCommon, firstName: 'Camille', changeLabel: 'Vos informations de profil', changeDate: '2027-01-08', changeTime: '10:15', reviewUrl: `${SAMPLE_BASE}/compte` },
    build: (v) => ({
      subject: 'Modification enregistrée sur votre compte LiveFloor',
      preheader: `${v.changeLabel} · ${fmtDate(v.changeDate)} à ${fmtTime(v.changeTime)}`,
      reason: 'Vous recevez ce message pour confirmer une modification de votre compte LiveFloor.',
      hero: { icon: 'circle-check', eyebrow: 'Confirmation', title: 'Modification enregistrée', intro: `${hello(v.firstName)} la modification suivante a bien été prise en compte.` },
      blocks: [
        { type: 'details', rows: [
          { icon: 'pencil', label: 'Élément modifié', value: v.changeLabel },
          { icon: 'calendar-days', label: 'Date', value: fmtDate(v.changeDate) },
          { icon: 'clock-3', label: 'Heure (Paris)', value: fmtTime(v.changeTime) },
        ] },
        { type: 'button', variant: 'secondary', label: 'Vérifier mon compte', url: v.reviewUrl },
        { type: 'p', muted: true, text: 'Vous n’êtes pas à l’origine de cette modification ? Sécurisez votre compte depuis le lien ci-dessus et contactez l’assistance.' },
      ],
    }),
  },
];

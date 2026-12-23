// Variables shared by every template, and helpers for French formatting.
import { t } from './schema.mjs';

// Legal pages: URLs supplied at send time. Their wording is PENDING LEGAL VALIDATION (see report).
export const LEGAL_STATUS = 'en attente de validation juridique';
export const commonVars = {
  legalNoticeUrl: t.url(),
  privacyUrl: t.url(),
  termsUrl: t.url(),
};
// Commercial messages only: unsubscribe is mandatory, sender identity is shown.
export const commercialVars = {
  ...commonVars,
  unsubscribeUrl: t.url(),
  preferencesUrl: t.url({ optional: true }),
  companyPostalAddress: t.string({ max: 160 }),
};

export const establishmentVars = {
  restaurantName: t.string({ max: 80 }),
  restaurantLogoUrl: t.url({ optional: true }),
  restaurantAddress: t.string({ max: 200, optional: true }),
  restaurantPhone: t.phone({ optional: true }),
  restaurantWebsite: t.url({ optional: true }),
};

// Actions a guest may take on a booking. Labels and icons are fixed here; data only supplies URLs.
export const RESERVATION_ACTIONS = Object.freeze({
  view: { label: 'Consulter ma réservation', icon: 'file-text' },
  modify: { label: 'Modifier ma réservation', icon: 'pencil' },
  cancel: { label: 'Annuler ma réservation', icon: 'circle-x' },
  call: { label: 'Appeler l’établissement', icon: 'phone' },
  directions: { label: 'Voir l’itinéraire', icon: 'map-pin' },
});
export const actionVar = t.list(t.object({ type: t.oneOf(Object.keys(RESERVATION_ACTIONS)), url: t.url({ allowTel: true }) }), { max: 5 });
export const toActions = (list = []) => list.map((a) => ({ ...RESERVATION_ACTIONS[a.type], url: a.url }));

export const establishmentOf = (v) => ({ name: v.restaurantName, logoUrl: v.restaurantLogoUrl });
export const contactBlock = (v) => (v.restaurantAddress || v.restaurantPhone || v.restaurantWebsite)
  ? [{ type: 'contact', title: 'L’établissement', address: v.restaurantAddress, phone: v.restaurantPhone, website: v.restaurantWebsite }] : [];

export const fmtDate = (iso) => {
  const s = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso + 'T12:00:00Z'));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const fmtTime = (hhmm) => hhmm.replace(':', ' h ');
export const covers = (n) => `${n} personne${n > 1 ? 's' : ''}`;
export const hello = (name) => (name ? `Bonjour ${name},` : 'Bonjour,');

// Shared fictional sample values (gallery only). `.invalid` is a reserved TLD: nothing resolves.
export const SAMPLE_BASE = 'https://exemple.invalid';
export const sampleCommon = {
  legalNoticeUrl: `${SAMPLE_BASE}/mentions-legales`,
  privacyUrl: `${SAMPLE_BASE}/confidentialite`,
  termsUrl: `${SAMPLE_BASE}/cgu`,
};
export const sampleCommercial = {
  ...sampleCommon,
  unsubscribeUrl: `${SAMPLE_BASE}/desabonnement?jeton=EXEMPLE`,
  preferencesUrl: `${SAMPLE_BASE}/preferences?jeton=EXEMPLE`,
  companyPostalAddress: 'Adresse postale de l’éditeur (à compléter après validation)',
};
export const sampleEstablishment = {
  restaurantName: 'La Table des Halles',
  restaurantAddress: '8 place du Marché, 00000 Ville-Exemple',
  restaurantPhone: '01 23 45 67 89',
  restaurantWebsite: `${SAMPLE_BASE}/la-table-des-halles`,
};

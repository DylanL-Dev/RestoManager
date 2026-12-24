# E-mails LiveFloor (LF-EMAIL-DESIGN-01)

Bibliothèque d’e-mails LiveFloor : sources MJML générées par des composants, HTML compilé, alternative texte.
**Aucun envoi, aucun raccordement** : en attente de la validation graphique de Dylan.

## Contenu

| Dossier | Rôle |
| --- | --- |
| `src/tokens.mjs` | palette (vert profond, émeraude, menthe, blanc), polices système, rayons |
| `src/components.mjs` | blocs réutilisables : titre, paragraphe, bouton (principal/secondaire), lien de secours, récapitulatif à icônes, avantages, étapes, encadré (info/attention/danger), citation, actions, coordonnées, séparateur. Chaque bloc a un rendu MJML **et** texte. |
| `src/layout.mjs` | en-tête LiveFloor ou établissement, héros, signature, pied de page, CSS sombre/mobile |
| `src/schema.mjs` | variables typées (`string`, `url` https, `date`, `time`, `int`, `oneOf`, `phone`, `list`, `object`) |
| `src/senders.mjs` | expéditeurs par catégorie, **sous forme de variables** (`LF_EMAIL_FROM_*`) |
| `src/templates/*.mjs` | 17 modèles en 4 groupes, avec données fictives |
| `assets/` | logo (toque Lucide) et 39 icônes Lucide en PNG (SVG non pris en charge par Gmail/Outlook) |
| `dist/` | HTML compilé, texte, MJML, `templates.json` et galerie `dist/index.html` |

## Commandes (dans ce dossier uniquement)

```bash
npm install        # mjml 4.18.0 (MIT, gratuit), installé ici et non à la racine
npm run build      # compile les 17 modèles et la galerie
npm test           # tests isolés (aucun réseau, aucune base, aucun envoi)
npm run icons      # régénère les PNG depuis ../../lucide-local.js (Playwright)
npm run captures   # captures vers docs/audits/LF-EMAIL-DESIGN-01_assets (Playwright)
```

Galerie locale : ouvrir `dist/index.html` dans un navigateur.

## Utilisation future (non raccordée)

```js
import { render, resolveSender } from './src/index.mjs';
const mail = render('reservation-confirmation', data, { assetBase: 'https://<hébergement public des assets>' });
// mail.subject, mail.preheader, mail.html, mail.text, mail.headers (List-Unsubscribe pour le commercial)
const { from, replyTo } = resolveSender('reservation', env, { restaurant: data.restaurantName });
```

`render` refuse toute variable non déclarée, mal typée ou non https, et échappe toutes les valeurs.

## Modèles

- **Commercial** (désabonnement obligatoire) : `commercial-bienvenue`★, `commercial-demo`, `commercial-presentation`, `commercial-invitation-pilote`★, `commercial-nouveautes`
- **Compte et sécurité** : `compte-activation`★, `compte-reinitialisation`, `compte-invitation-collaborateur`, `compte-alerte-securite`, `compte-confirmation-modification`
- **Réservation** (identité de l’établissement, « Propulsé par LiveFloor ») : `reservation-confirmation`★, `reservation-modification`, `reservation-annulation`, `reservation-rappel`
- **Assistance** : `assistance-accuse-reception`, `assistance-reponse-signalement`★, `assistance-resolution-incident`

★ priorité de la galerie.

## Règles

- Pas de JavaScript, de formulaire, de police distante, de pixel ni de paramètre de suivi.
- Liens juridiques fournis en variables, **en attente de validation juridique**.
- Aucune adresse e-mail réelle : les exemples pointent vers `exemple.invalid`.
- Icônes : Lucide (ISC), voir l’en-tête de `lucide-local.js` à la racine du dépôt.

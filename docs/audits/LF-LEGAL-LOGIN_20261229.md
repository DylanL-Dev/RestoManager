# LF-BRAND-01 / LF-LEGAL-02 — Pages juridiques et connexion LiveFloor (29/12/2026)

Base DEV `6ca4c186`. Rattaché à #394, #317 et #258. Projet non contractuel : publication finale soumise à Dylan et à une relecture juridique.

## Fait
- **Sept pages juridiques** : marque LiveFloor, « une solution Web Labs », logo officiel, navigation groupée, sommaire, liens précédent/suivant, clair/sombre, téléphone sans tableau à faire défiler. Le statut « PROJET DEV NON CONTRACTUEL » reste visible à l'impression.
- **Textes** repris de RM-018 et complétés : EI, SIREN, SIRET actif, RNE, rôles RGPD, articles 6 et 9 pour les allergies, droits 12 à 22, article 28, mesures de l'article 32, traceurs.
- **Connexion** : plan de salle stylisé, texte réduit, indicateur pendant la vérification réelle. `supabase-login.js`, `login-ui.js` et `login-environment.js` ne sont pas modifiés.

## À valider avant publication
| Sujet | Manque |
| --- | --- |
| Identité | Adresse légale, téléphone professionnel, TVA |
| Contacts | Réception réelle des quatre adresses, contact RGPD, contact incident |
| Hébergement | Hébergeur officiel ; entité, adresse, téléphone et contrat de Render et Supabase |
| RGPD | Bases légales, durées, purge, sous-traitants, transferts, DPA du compte Supabase |
| Santé | Base, exception de l'article 9, droits et règles : collecte nominative exclue du pilote |
| Vente | Offre, tarifs, durée, paiement, niveaux de service |

La convention et le DPA d'un établissement restent des documents privés, hors dépôt.

## Constats
1. **Turnstile est actif sur la réservation en ligne DEV** (`rm015-runtime.json`), alors que l'ancienne page le disait seulement prévu à l'inscription. Cloudflare est ajouté aux prestataires à vérifier.
2. **Pages juridiques absentes de la liste de publication officielle** (`deployment/rm015-site-files.json`). Les sept pages et `legal.css` devront y être ajoutées, sinon les liens de connexion et de l'application mèneront à une erreur. Fichier partagé, non modifié.
3. **Sources officielles** : l'accès direct était bloqué depuis cet environnement. Service-Public et CNIL ont été consultés par extraits de recherche, EUR-Lex n'a pas été ouvert. Relire les pages citées avant validation.

## Inscription, Créateur et simulation (non modifiés)
| Écran | Ancienne marque | À prévoir |
| --- | --- | --- |
| `inscription.html` | 12 mentions, toque, ancienne icône ; 2 dans `rm017-register.js` | Logo, textes, titre ; garder SIREN/SIRET, CAPTCHA et CSP |
| `creator.html`, `creator-recovery.html` | 10 et 2 mentions, ancienne icône | Logo, textes, pas de thème sombre aujourd'hui ; l'aide affichée cite l'identifiant `rootdev`, à retirer d'une page publique |
| `rm0173-simulation.html` | 5 mentions, toque, police à empattements différente du reste | Logo, police commune, thème sombre ; garder l'isolation fictive |

Lot séparé conseillé : tests RM-017 et Créateur dédiés, aucune logique à changer. Les liens de ces pages vers les documents juridiques fonctionnent.

## Vérifications locales
`npm test` ; `rm018-legal` (7 pages, 4 largeurs, clair et sombre, WCAG 2.1 AA) ; `rmux031-login` (6 largeurs, clair et sombre, attente et erreur) ; `lf-brand-01` ; `rm-dev-domain` (connexion et rôles simulés). Aucun compte ni donnée réelle.

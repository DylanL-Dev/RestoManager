# RM-LF-BRAND-VITRINE — Identité LiveFloor de la vitrine (LF-BRAND-01, #394) — 23/12/2026

Mission autorisée par le propriétaire le 23/12 (lot indépendant vitrine et marque). Agent : Claude.

## 1. Base et périmètre

| Élément | Valeur |
|---|---|
| Base DEV (`feature/v3-supabase-full-clone`) | `5df2f3aa74dfdece45b652a6f5fd295de714a559` (#391) |
| Source vitrine reprise | PR #379, branche `claude/site-vitrine-livefloor`, `a488459e5f8d78eef59ccfbfd7e30fa7c08fc9cc` — **non modifiée** |
| Branche de travail | `claude/lf-brand-vitrine` |
| Fichiers modifiés | `site-vitrine/index.html`, `site-vitrine/README.md` (repris de #379 puis corrigés), `site-vitrine/vendor/` (nouveau : 3 bibliothèques, licence Lenis, README), ce rapport, entrée additive de `docs/RELEASE_TRACKER.md` |

Aucun fichier applicatif, SW, manifeste, workflow, secret, SQL/Edge, DNS, ni fichier des PR #384, #393 et #395. Aucun déploiement (y compris de la vitrine). MAIN/V3/PROD non touchés.

## 2. Modifications de la vitrine

Design, animations, textes approuvés et classes existantes conservés. Différences avec #379 :

1. **Nom public** : la seule graphie divergente, `livefloor · Réserver une table` (aperçu de l’appareil photo, section QR), devient `LiveFloor · Réserver une table`. Toutes les autres mentions visibles étaient déjà « LiveFloor » ; aucune mention visible de RestoManager.
2. **Signature** : pied de page `LiveFloor, une solution Web Labs` (classes préfixées `ft-`).
3. **Liens juridiques** : simple mention non cliquable `Informations légales en préparation`. Aucun lien vers les documents juridiques de l’application (préparatoires, LF-LEGAL-02 non validé), aucun texte juridique, prix, coordonnée ou engagement ajouté.
4. **Métadonnées** : `meta description` (texte de marque, sans promesse commerciale), `application-name` LiveFloor, `author` Web Labs, `robots: noindex, nofollow` (prévisualisation privée), icône d’onglet SVG en ligne reprenant le logo existant (toque Lucide, vert `#103f35` / menthe `#3ddc97`). Titre inchangé : `LiveFloor · Simplifiez votre service`.
5. **Débordement horizontal (préexistant dans #379)** : les états de départ des animations (`.tl`, `.au` x:±80, `.pop.resa` xPercent:60) élargissaient le document de 113 px sur tablette 1024 px (défilement horizontal effectif) et 75 px sur téléphone 390 px. Correctif : `@media(max-width:1200px){#terrain,#pour-qui,#plan{overflow-x:clip}}` — à ces largeurs les sections occupent tout l’écran, le rognage coïncide avec le bord de l’écran et ne modifie pas le rendu des animations.
6. **Bandeau ≤ 340 px** : une fois le débordement supprimé, le téléphone retrouve sa vraie largeur et, à 320 px, le logo touchait « Se connecter » (1 px). Ajout de `@media(max-width:340px){.nav{gap:8px}.nav .btn{padding:0 10px}}` (hauteur tactile 44 px conservée).
7. **Bibliothèques hébergées localement** : la vitrine #379 chargeait GSAP 3.12.5, ScrollTrigger et Lenis 1.1.13 par cdnjs/jsDelivr, ce qui fait échouer le test de sécurité `RM-SEC-03: no application page or module loads code from a public CDN` dès que `site-vitrine/` entre dans DEV. Copies exactes des paquets npm aux mêmes versions dans `site-vitrine/vendor/` (empreintes SHA-256 et licences dans `vendor/README.md`), balises `<script>` relatives. Comportement inchangé ; la vitrine fonctionne en plus sans accès aux CDN.
8. **README** : statut LF-BRAND-01, cibles historiques conservées, dépendances locales, piège n° 5 (débordement).

### Liens « Essayer » / « Se connecter »

Cibles historiques **conservées** (aucune nouvelle route officiellement validée) : `https://dylanl-dev.github.io/RestoManager/` (Essayer, Essayer LiveFloor, Ouvrir LiveFloor, barre collante) et `https://dylanl-dev.github.io/RestoManager/login.html` (Se connecter, en-tête et pied). Les fichiers `index.html` et `login.html` existent à la racine du dépôt ; la disponibilité réelle de ces URL n’a pas pu être vérifiée (hôte bloqué par le réseau de l’environnement).

## 3. Recette (Chromium Playwright local, `file://`, données fictives de la page)

GSAP, ScrollTrigger et Lenis chargés depuis `site-vitrine/vendor/` ; polices Unbounded/Inter/Caveat servies localement depuis `@fontsource` pour la recette (Google Fonts inaccessible depuis l’environnement).

`npm test` : 645 réussis, 2 échecs **identiques sur la base DEV `5df2f3a`** (`RM015 Hotel link is a tenant-specific hint…` dans `tests/rm015-publication.test.cjs`, sans lien avec ce lot). Avant hébergement local, la branche ajoutait l’échec RM-SEC-03 (3 échecs) : corrigé.

| Contrôle | PC 1440×900 | Tablette 1024×768 | Mobile 390×844 |
|---|---|---|---|
| Clair et sombre (`prefers-color-scheme`) | OK — rendu identique (thème sombre unique) | OK | OK |
| Animations normales : sections épinglées (`.pin-spacer`) | 9 | 9 | 9 |
| Réduction des animations : version statique | OK (0 épinglage) | OK | OK |
| Débordement horizontal (parcours complet de la page) | 0 px | 0 px (113 avant) | 0 px (75 avant) |
| Erreurs JavaScript | 0 | 0 | 0 |
| « Voir toutes les fonctionnalités » | masqué (prévu) | masqué (prévu) | ouvre `#feat` (11 éléments), sans débordement |
| Mention visible « RestoManager » / « Live Floor » | aucune | aucune | aucune |
| Signature Web Labs visible | oui | oui | oui |

Largeurs complémentaires (animations actives) : 0 px de débordement à 360, 390, 430, 768, 820, 1024, 1180, 1200 px. Bandeau : aucun chevauchement logo/boutons de 320 à 768 px. Icône d’onglet : décodée (SVG valide). Captures PC/tablette/mobile clair/sombre produites et relues localement (non versionnées : seul ce rapport est autorisé sous `docs/audits`).

### Limites

- **1201 à ~1366 px** : débordement préexistant de 13 à 99 px pendant les états de départ des animations. Non atteignable par l’utilisateur (molette horizontale, flèches et tabulation testées : `scrollX` reste 0, la fenêtre hérite du `overflow-x:clip` du `body`). Non corrigé : un rognage à ces largeurs couperait les animations au bord des sections (vérifié : `overflow-clip-margin` est ignoré par Chromium en rognage sur un seul axe).
- Pas d’essai sur appareil physique iOS/Android ni Safari/Firefox.
- Les polices restent chargées depuis Google Fonts (non couvert par RM-SEC-03, qui vise le code) : à héberger localement avant une mise en ligne publique si la politique de confidentialité l’exige.
- Le QR code reste décoratif ; la page n’est pas exclue du service worker (`sw.js` hors périmètre, cf. README « À faire »).

## 4. Inventaire des textes visibles « RestoManager » / « Live Floor » hors vitrine (non modifiés)

Relevé par `git grep` sur `*.html`, `*.js`, `*.mjs`, `*.json`, `*.webmanifest` (hors tests, docs, scripts, vendor) ; les identifiants techniques (`window.RestoManager*`, clés, balises `[RESTOMANAGER:…]`, URL/chemins `…/RestoManager/…`, commentaires) sont exclus et **doivent rester inchangés**. Fichiers marqués † : réservés à Alfred par #394 (raccord après #384/#393).

**Point à trancher** : « Live Floor » (avec espace) désigne aussi l’écran plan de salle (`'live-floor':'Live Floor'`). Décider si ce libellé d’écran devient « LiveFloor », un autre nom (ex. « Plan »), ou reste tel quel, avant de renommer.

| Zone | Fichier : lignes | Textes visibles |
|---|---|---|
| Accueil / redirections | `index.html:7,16`, `service-v3.html:4,7`, `RestoManager/index.html:2,5` | titre « RestoManager · Accueil », lien « Ouvrir RestoManager » |
| Connexion | `login.html:5,37` | titre « Connexion · RestoManager », `aria-label` « Découvrir RestoManager » |
| Déconnexion | `v3-connected-auth.js:282` | « Vous allez quitter votre espace RestoManager… » |
| Inscription | `inscription.html:10,11,23,27,30,33,41,47,60,103,136` ; `rm017-register.js:135,204` | description, titre, `aria-label`, « Vous faites déjà partie de RestoManager ? », « RESTOMANAGER POUR LES PROFESSIONNELS », « BIENVENUE SUR RESTOMANAGER », « © RestoManager · Simplifiez votre service », « Bienvenue sur RestoManager ! » |
| Simulation comptes | `rm0173-simulation.html:10,22,105,108` | titre, `aria-label`, « Sans effet sur RestoManager », pied |
| Juridique (préparatoire, LF-LEGAL-02) | `legal.html:4,5,7,8,11,12,28`, `mentions-legales.html:4,5,7,8,11,12,24,28`, `cgu.html:5,7,11,12,15,23`, `cgv.html:5,7,11,12,23`, `confidentialite.html:5,7,11,34`, `cookies.html:5,7,11,20,25`, `dpa.html:5,7,11,12,23` | titres, marque « Resto<span>Manager</span> », méta « Document préparatoire · RestoManager / Web Labs », corps de texte, pied « © 2026 Web Labs · RestoManager » — **à renommer seulement avec la validation juridique** |
| Créateur / assistance | `creator.html:10,19,22,49,61,68,78,93,149`, `creator-recovery.html:11,18`, `creator-auth.js:88`, `creator-admin.js:8` (« Live Floor ») | titres, marque latérale, fil d’Ariane, « Tout RestoManager, au même endroit. », mention légale latérale |
| Portail de réservation public | `reservation/index.html:11,24,44`, `reservation/live.html:11,22,43,46`, `reservation/portal.js:185` | titres, marque, « Une expérience proposée par RestoManager », mention de confidentialité |
| Application connectée † | `v3-connected.html:4` (titre, `apple-mobile-web-app-title`), `:1019,1024,1026` (marque, « Actualiser RestoManager », « RestoManager V3 »), `:1027` (« Vérification de l’accès à Live Floor… »), `:1028` | |
| Gestion / écrans | `service-v3-screens.js:21,108,134`, `service-v3-theme.js:9,13,19`, `service-v3-dialogs.js:16` (« RESTOMANAGER »), `service-v3-room-choices.js:5`, `service-v3-fusions.js:33,187`, `service-v3-rush.js:22`, `service-v3-reservations.js:298`, `service-v3-public-booking.js:15,85`, `service-v3-portal-photo.js:16`, `service-v3-publication-model.js:12`, `service-v3-refresh.js:29` (« Live Floor ») | messages, titres et `aria-label` |
| QR imprimé | `service-v3-publication.js:16` | texte dessiné « RESTOMANAGER » / « RESTOMANAGER · DEV » sur l’affiche QR |
| Aides / tutoriel / nouveautés | `service-v3-tutorial.js:24,62,65,102,291`, `service-v3-tutorial-model.js:103`, `service-v3-app-release.js:46,78`, `app-release.json:21,24,145,155` † , `deployment/rm015-main-release-base.json:9` | « Apprendre RestoManager », « Quoi de neuf dans RestoManager ? », notes de version |
| PDF / exports | `service-v3-report-download.js:29` (en-tête), `:57` (nom de fichier `RestoManager-….pdf`, à arbitrer : nom de fichier exporté), `service-v3-report-pdf.js:18` | « ♧ RestoManager », « Document généré par RestoManager » |
| PWA | `manifest.json:2,3`, `manifest.webmanifest:2,3` | `name`, `short_name` (labels seulement ; `id`/`start_url`/`scope` à préserver) |
| Postes / employés † | `employee-station.html:14`, `ui/employee/rm-employee-session.mjs:120`, `ui/employee/rm-employee-station.mjs:17,263` | titre, marque « RestoManager », « Ouvrir le plan Live Floor » |
| Live Floor † | `rm-livefloor.js:231,1145,1682`, `rm-livefloor-connection.mjs:257,262,263`, `ui/live-floor/lf-icons.mjs:35` (message d’erreur) | libellés « Live Floor », « Menu Live Floor » |
| Messages d’erreur | `restomanager-env.js:8` | « Hébergement RestoManager non reconnu… » |
| E-mails (sources, sans déploiement) | `supabase/functions/_shared/rm015-mail.mjs:24` | « Réservation gérée avec RestoManager » |
| Technique, page interne | `service-connected.html:3` | titre et message de chargement « RestoManager V3 » |

Non retenus (non visibles) : commentaires CSS/JS, `console.warn('[RestoManager]')`, nom de projet Supabase dans un commentaire Edge.

## 5. Suite

PR brouillon vers DEV, sans fusion ni déploiement. Validation visuelle du propriétaire, puis décision sur la route officielle des liens et sur le libellé d’écran « Live Floor ».

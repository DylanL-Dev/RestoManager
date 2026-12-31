# LF-EMAIL-DESIGN-01 — Bibliothèque d’e-mails LiveFloor (phase graphique)

Date : 23/12/2026 · Agent : Claude · Branche : `claude/lf-email-design-01` (depuis DEV `feature/v3-supabase-full-clone`) · PR brouillon.

**État : MAQUETTES PRÊTES, EN ATTENTE DE VALIDATION GRAPHIQUE (Dylan). Aucun raccordement, aucun envoi.**

## 1. Périmètre respecté

- Fichiers ajoutés uniquement : `emails/livefloor/**` et `docs/audits/LF-EMAIL-DESIGN-01*`.
- Aucun fichier existant modifié : ni `package.json` racine, ni application, ni `sw.js`, ni workflows, ni secrets, ni Edge Functions, ni SQL, ni vitrine (#379/#396), ni #395, #398, #399, #400.
- `docs/RELEASE_TRACKER.md` **non mis à jour** : la mission interdit toute modification de fichier existant. L’entrée du registre sera à ajouter lors du raccordement (à arbitrer par Alfred).
- Vitrine #379/#396 et envois existants lus en lecture seule. Aucun merge, déploiement, écriture MAIN/V3/PROD. Pilote P0 non touché.

## 2. Bibliothèque

- **MJML 4.18.0** (MIT, gratuit), installé dans `emails/livefloor/` seulement. Pas de dépendance payante.
- Sources MJML générées par des composants JavaScript (`src/components.mjs`, `src/layout.mjs`) : chaque bloc a deux rendus partagés, HTML et texte, pour que l’alternative texte ne diverge jamais du HTML.
- Composants : en-tête LiveFloor ou établissement (logo ou monogramme texte), héros (tuile icône, surtitre, titre, introduction), titre, paragraphe, bouton principal/secondaire (pleine largeur sur mobile), lien de secours, récapitulatif à icônes, avantages, étapes numérotées, encadré info/attention/danger, citation, liste d’actions, coordonnées, séparateur, signature, pied de page.
- Identité reprise de la vitrine : vert profond `#0b2a23`, vert forêt `#103f35`, émeraude `#087f5b`, menthe `#3ddc97`, blanc et fond `#f3f6f1` ; logo toque (Lucide `chef-hat`) + mot « LiveFloor » en texte ; signature « LiveFloor, une solution Web Labs » ; « Propulsé par LiveFloor » pour les e-mails envoyés au nom d’un établissement.
- Typographie : pile système (Inter si installée, Segoe UI, San Francisco, Helvetica, Arial). **Pas de police distante** : Unbounded (vitrine) n’est pas chargée, pour éviter une requête tierce à l’ouverture et un rendu incohérent (Gmail et Outlook ignorent les polices web). MJML ajoutait automatiquement Google Fonts quand la pile contenait « Roboto » : retiré et couvert par un test.
- Icônes : 39 icônes Lucide (ISC) converties en PNG 96 px (SVG non pris en charge par Gmail/Outlook), affichées en 18–28 px, `alt=""` car décoratives.

## 3. Les 17 modèles

| Groupe | Modèles | Type |
| --- | --- | --- |
| Commercial | bienvenue ★, démo, présentation, invitation pilote ★, nouveautés | commercial |
| Compte et sécurité | activation ★, réinitialisation, invitation collaborateur, alerte sécurité, confirmation de modification | transactionnel |
| Réservation | confirmation ★, modification, annulation, rappel | transactionnel |
| Assistance | accusé de réception, réponse au signalement ★, résolution d’incident | transactionnel |

★ = les cinq modèles prioritaires de la galerie.

Taille HTML : 21 à 29 Ko par modèle, sous le seuil de troncature Gmail de 102 Ko.

## 4. Variables, données et sécurité

- Chaque modèle déclare ses variables typées (`src/schema.mjs`). Rejet de : variable non déclarée, URL non https ou avec identifiants, `javascript:`, date impossible, heure invalide, couverts hors 1–50, rôle ou action hors liste, adresse e-mail glissée dans un texte, téléphone invalide.
- Toutes les valeurs sont échappées (texte et attributs) ; objet et aperçu sans retour à la ligne (pas d’injection d’en-tête).
- Réservation : nom et logo (facultatif, alt = nom) de l’établissement, date, heure, couverts, référence, coordonnées. **Actions autorisées** : `view`, `modify`, `cancel`, `call`, `directions` (libellés et icônes fixés par la bibliothèque, seules les URL viennent des données).
- Pas de donnée sensible : ni adresse IP, ni code, ni mot de passe, ni e-mail du client dans le corps. L’alerte sécurité affiche seulement événement, date, heure et type d’appareil.
- Contenus fictifs : « La Table des Halles », 00000 Ville-Exemple, 01 23 45 67 89 ; liens vers `exemple.invalid` (domaine réservé, ne résout rien).
- **Expéditeurs** par catégorie, uniquement en variables : `LF_EMAIL_FROM_COMMERCIAL`, `LF_EMAIL_FROM_ACCOUNT`, `LF_EMAIL_FROM_RESERVATION`, `LF_EMAIL_FROM_SUPPORT` (+ `LF_EMAIL_REPLY_TO_*`). `resolveSender` refuse d’envoyer sans variable : aucune adresse par défaut dans le code.
- **Juridique** : liens Mentions légales, Confidentialité, Conditions d’utilisation passés en variables, **en attente de validation juridique**. Adresse postale de l’éditeur (commercial) laissée en variable à compléter.
- **Désabonnement** : obligatoire pour les modèles commerciaux (lien visible + en-têtes `List-Unsubscribe` et `List-Unsubscribe-Post: List-Unsubscribe=One-Click`) ; absent des transactionnels, qui indiquent « Message de service : il ne contient aucune publicité ».
- **Pas de pixel** ni paramètre de suivi : chaque image provient du dossier d’assets, mesure au moins 16 px et porte un `alt` (vérifié par test).

## 5. Responsive, sombre, accessibilité, images bloquées

- 600 px sur ordinateur ; sous 480 px : marges réduites, titre plus petit, boutons pleine largeur, libellé de catégorie masqué.
- Mode sombre : `color-scheme: light dark`, règles `prefers-color-scheme: dark` (Apple Mail, iOS, Outlook macOS) et `[data-ogsc]` (Outlook.com). L’en-tête reste vert profond dans les deux modes.
- Contraste WCAG AA (4,5:1) vérifié par test sur 21 couples clair/sombre (texte, secondaire, liens, bouton, encadrés).
- `lang="fr"`, tableaux de mise en page `role="presentation"`, vrais titres `h1`/`h2`, libellés de boutons explicites, lien de secours lisible pour les liens d’activation/réinitialisation/invitation.
- Images bloquées : marque et établissement restent en texte (mot « LiveFloor », nom, monogramme « TH »), les tuiles colorées gardent la mise en page ; aucune information ne passe uniquement par une image.

## 6. Tests et rendu

Commandes exécutées dans `emails/livefloor/` :

- `npm run build` → 17 modèles compilés, MJML en validation `strict`, 0 erreur.
- `npm test` → **12/12 tests réussis** : nombre et groupes des modèles, HTML sans script/formulaire/iframe/gestionnaire d’événement/ressource distante, absence de pixel, logo d’établissement, lisibilité sans images, alternative texte (tous les liens présents), commercial/transactionnel, échappement, rejets de données, expéditeurs, absence d’adresse e-mail dans les sources et la compilation, contrastes.
- `npm run captures` → captures Chromium (Playwright) : ordinateur 680 px et mobile 375 px, clair et sombre, mobile avec images bloquées.

Captures (`docs/audits/LF-EMAIL-DESIGN-01_assets/`) :

- `1-commercial-bienvenue.jpg`, `2-reservation-confirmation.jpg`, `3-compte-activation.jpg`, `4-commercial-invitation-pilote.jpg`, `5-assistance-reponse-signalement.jpg` (5 variantes chacune)
- `autres-modeles-1-clair.jpg`, `autres-modeles-2-sombre.jpg` (les 12 autres modèles, mobile)

Galerie locale : `emails/livefloor/dist/index.html` (aperçus ordinateur et mobile, objet, aperçu, expéditeur, liens HTML/texte/MJML).

### Matrice clients de messagerie (limites des tests)

Aucun envoi réel n’a été fait : les lignes « attendu » viennent des techniques employées et de la compatibilité connue de MJML, **pas d’un test dans le client**.

| Client | Mise en page | Mobile | Mode sombre | Images bloquées | Testé ? |
| --- | --- | --- | --- | --- | --- |
| Navigateur Chromium (galerie) | OK | OK (375 px) | OK (`prefers-color-scheme`) | OK | **Oui, localement** |
| Apple Mail macOS / iOS | attendu OK | attendu OK | attendu OK (règles dédiées) | attendu OK | Non |
| Gmail web | attendu OK (styles en ligne, pas de SVG) | — | Gmail n’applique pas nos règles ; il peut inverser partiellement les couleurs | attendu OK | Non |
| Gmail Android / iOS | attendu OK | attendu OK (media queries prises en charge pour les comptes Gmail) | inversion automatique possible | attendu OK | Non |
| Outlook Windows (Word) | attendu correct (tables + conditionnels MJML) ; coins carrés, pas d’arrondi | sans objet | non pris en charge | attendu OK | Non |
| Outlook.com / nouvel Outlook | attendu OK | attendu OK | partiel (`[data-ogsc]`) | attendu OK | Non |

À faire avant raccordement : envois de test vers des boîtes de test (ou un service de prévisualisation) sur ces clients, après validation de Dylan.

## 7. Audit lecture seule du système actuel

- **Réservations (`supabase/functions/_shared/rm015-mail.mjs`, `rm015-mail/index.ts`)** : worker transactionnel avec file privée, bail, accusé, clé d’idempotence, transport Resend. **Désactivé par défaut** (`RM015_EMAIL_ENABLED` + `RM015_EMAIL_PROVIDER=resend`). Le HTML est écrit à la main, échappé, avec texte alternatif ; signature « Réservation gérée avec RestoManager ». Événements couverts : attente, confirmée, modifiée, annulée, refusée, expirée, remplacée.
- **Compte (`creator-auth.js`, `rm017-register.js`)** : inscription (`signUp`) et réinitialisation (`resetPasswordForEmail`) passent par **Supabase Auth** ; leurs modèles et le SMTP sont des réglages hébergés, hors dépôt (cf. RM-017.21), non lus ici.
- **Commercial, assistance** : aucun envoi automatique existant.
- **Distinction** : réservation, compte et assistance = transactionnel (aucune publicité, pas de désabonnement, base légale contractuelle) ; commercial = consentement et désabonnement obligatoires, à envoyer depuis un sous-domaine et un flux séparés pour protéger la réputation des transactionnels.

### SPF / DKIM / DMARC

**Non vérifié** : cet environnement n’a ni accès DNS direct ni accès aux résolveurs DNS sur HTTPS (refus du proxy). Aucune modification DNS n’a été faite. Domaine candidat relevé dans les documents : `livefloor.fr` (cf. RM-DEV-DOMAIN). Vérifications à lancer par Dylan :

```bash
dig +short TXT livefloor.fr            # SPF : une seule chaîne v=spf1 … incluant le fournisseur d’envoi
dig +short TXT _dmarc.livefloor.fr     # DMARC : commencer en p=none avec rapports, puis quarantine/reject
dig +short TXT <sélecteur>._domainkey.<sous-domaine d’envoi>   # DKIM fourni par le fournisseur
```

Recommandation : sous-domaines distincts pour le transactionnel et le commercial, DKIM aligné sur chacun, DMARC aligné.

## 8. Futur raccordement (documenté, non effectué)

1. Validation graphique de Dylan, puis validation juridique des liens et de l’adresse postale.
2. Héberger `emails/livefloor/assets/` sur une URL https publique et stable ; passer cette URL en `assetBase`.
3. Réservation : remplacer le HTML de `mailContent()` par `render('reservation-*', …)` dans une mission dédiée (Edge Function → MJML précompilé à la construction ou rendu côté Node, à choisir ; `mjml` est lourd pour Deno Edge).
4. Compte : coller le HTML compilé d’activation et de réinitialisation dans les modèles Supabase Auth (variables `{{ .ConfirmationURL }}`) — réglage hébergé, autorisation requise.
5. Expéditeurs : créer les variables `LF_EMAIL_FROM_*` dans les secrets, jamais dans le dépôt.
6. Commercial : point de désabonnement « un clic » (POST) et registre des consentements avant tout envoi.
7. Tests réels dans Gmail, Outlook et Apple Mail, puis entrée `docs/RELEASE_TRACKER.md`.

## 9. Limites

- Rendu vérifié dans Chromium uniquement ; aucun client de messagerie réel.
- Dans Chromium, une image bloquée affiche une icône cassée ; les clients de messagerie affichent généralement un espace vide.
- Fichier `package-lock.json` volontairement non commité (il contient des adresses d’auteurs de paquets tiers) ; `mjml` est épinglé en version exacte.
- SPF/DKIM/DMARC non vérifiés (voir §7).

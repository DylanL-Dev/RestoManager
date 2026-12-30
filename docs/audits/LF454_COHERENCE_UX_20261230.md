# LF-UX-COHERENCE-01 — cohérence Tables, Live Floor, Coup de feu et Gestion

Ticket #454, base DEV `8454999`, puis DEV `8859ece` intégré (icônes d'e-mail, sans fichier commun). Affichage seulement : aucun moteur, calcul, droit, SQL, Edge ni connexion modifié. Captures et tests avec des données fictives.

## Inventaire et corrections

| Priorité | Constat sur DEV | Correction |
|---|---|---|
| P0 | Live Floor → Coup de feu n'ouvrait plus Coup de feu : le lanceur était cherché visible, or l'écran Tables masque l'ancien menu | Le pont utilise l'autorisation du lanceur, pas son affichage |
| P0 | Plein écran : deux zooms, Plan/Planning et Plan/Liste, sélecteur et puces de salles, plusieurs barres | Une barre (sortie, modes, salle, affichage, recherche, menu), des commandes uniques sur le plan (Arrivées, Accueillir, États et repères, Disposition ; ajuster, −, +) |
| P0 | Aucun accès à Gestion en plein écran ; retour sans la vue quittée | Gestion dans le menu ; retour avec salle, zoom, centre, filtre, affichage, rang, table choisie et plein écran |
| P1 | Trois navigations différentes ; Gestion et Coup de feu sans modes | Même bandeau et modes Tables / Live Floor / Coup de feu partout ; même menu Tables, Réservations, Ajouter, Passages, Gestion |
| P1 | « Ouvrir la simulation » sous-titrée « Service réel · synchronisé » | « Source affichée » d'un côté ; « Ouvrir la simulation — Données fictives, séparées du service réel » ou « Revenir au service réel » de l'autre. Isolation inchangée |
| P1 | Toque et pastille dorée « RM », « RS » | Symbole LiveFloor ; initiale et couleur pour les serveurs |
| P1 | « Salle principale · O… » | Nom seul ; l'état n'est ajouté que s'il est inhabituel (réserve, fermée, à vérifier) |
| P2 | Légende sans action | Filtre d'état réel : un appui met l'état en avant, un second l'enlève |
| P2 | Notifications absentes de Live Floor | Cloche et compteur ; accessible en plein écran depuis le menu |
| P2 | Téléphone couché : plan écrasé | La zone de travail défile, le plan garde 330 px |
| P2 | « RestoManager » visible dans huit modules d'affichage et les PDF | « LiveFloor ». Identifiants techniques, clés et mentions légales inchangés |

La recherche est dépliable sur téléphone et se replie après usage. Le dernier affichage est gardé en mémoire vive pour le compte ouvert, effacé à la déconnexion ; la simulation n'est jamais rouverte d'elle-même. L'ancien écran Tables (`?tables=historique`), la Réception et le poste employé gardent leur navigation.

## Reprise après contrôle (Emma, Oscar)

| Constat | Cause mesurée | Correction |
|---|---|---|
| CI rouge, 1024×1366, `SPAN` hors écran | La CI n'a pas la police Inter. Avec la police de repli, « Réservations » allait de x = −2 à x = 78 dans un rail de 76 px : texte réellement coupé | Rail de 82 px, libellés contenus. Assertions inchangées. Reproduit à l'identique avec la même police sur `ec3e560`, passe ensuite |
| « Réservations » serré dans la barre du téléphone (320 et 390) | Cinq largeurs égales | Largeur selon le libellé |
| Lignes « Alertes » et « Mes tables » du panneau | Régression de cette PR : l'attribut `data-go` du menu existait déjà pour ces lignes | Attribut propre au menu ; la ligne ne montre que sa table |
| Simulation → écrans réels sans prévenir | Liens et modes toujours actifs | « Quitter la simulation ? » avant Tables, Réservations, Ajouter, Passages, Gestion et Coup de feu |
| Gestion visible dans la vue d'un serveur | Rail et menu ne lisaient pas la vue choisie | Masquée dans cette vue ; droits du compte inchangés |
| Salle coupée à 834, nom long, salle fermée | Largeur fixe de 150 px | Jusqu'à 260 px ; l'état passe en premier (« Fermée · … ») et le nom entier est en infobulle. Un nom très long reste abrégé |
| Compteur de la cloche en retard | Relu seulement à la synchronisation | Suit la cloche de l'application dès la lecture |
| Cloche réelle accessible en simulation (relecture du 30/12) | Bouton et menu ne lisaient pas la source affichée | Masquée en simulation, et refusée à l'ouverture ; aucun appel ni lecture modifiée à 390 et 1440 |

Retour vérifié à 390, 834 et 1440 : planning, rang, table choisie, repères et identité.

## Preuves

Captures avant/après : [390](preuves/lf454-20261230/390-avant-apres.jpg) · [844 paysage](preuves/lf454-20261230/844-paysage-avant-apres.jpg) · [834](preuves/lf454-20261230/834-avant-apres.jpg) · [1440](preuves/lf454-20261230/1440-avant-apres.jpg) · [390 sombre et simulation](preuves/lf454-20261230/390-sombre-et-simulation.jpg) · [reprise, avec la police de la CI](preuves/lf454-20261230/reprise-police-ci.jpg). Les cinq premières datent d'avant la reprise.

- Nouveau `tests/browser/lf-ux-coherence.cjs` : 320, 390, 844 paysage, 768, 834, 1024 (paysage et portrait), 1280 et 1440, clair (mouvement réduit) et sombre, avec rotation. Il vérifie que chaque commande est unique, entière, cliquable en son centre et d'au moins 44 px, l'absence de débordement, la navigation, la sortie, le retour Gestion exact, les libellés avec une police large, la simulation et sa sortie, la vue serveur, les noms longs, les notifications, la Réception, le repli et zéro écriture.
- Poste employé, vraie page `employee-station.html` à 390, 820 et 1440 (`rm-tables-v2-station`) : ni Gestion, ni Coup de feu, ni cloche, ni simulation dans le plan partagé ; « Retour au poste » et zéro écriture. Aucun déploiement du poste.
- `rm-design-01-rooms-raccord` : la Réception simulée répond maintenant comme le serveur actuel, et un cas séparé garde la RPC absente (seuil inconnu, aucune RPC responsable). Les deux cas passent sur DEV et ici.
- Suites rejouées avec Inter et avec la police de repli de la CI.
- `npm test` : 0 échec. Suites navigateur Live Floor, plein écran, persistance, Tables, Gestion, notifications, visite guidée, marque, Réception et poste employé (interface) : passées.
- Tests adaptés aux commandes supprimées ou renommées : `rm-ops-express`, `rm-05b-fullscreen-forms`, `rm-livefloor-persistence`, `rm-tables-desk`, `rm-design-01-rooms-raccord`. `rm-livefloor-final` échouait déjà sur DEV (module absent de sa liste autorisée) : liste complétée.

Restent en échec, comme sur DEV avant ce lot :

- `rm016-learning` : s'arrête sur la lecture d'un cadre isolé, au même endroit sur DEV.
- `rm-employee-service` : demande Docker, absent ici ; non lancé après la modification.

`rm-coupdefeu-contrast`, lancé à la fin de `rm-ops-express`, échoue par moments ici comme sur DEV : il clique parfois avant que l'écran Tables soit prêt. Il peut rendre la CI rouge au hasard. Coup de feu n'est pas modifié par cette PR ; le test n'a pas été touché.

## Raccord réservé à l'intégration (Alfred)

[LF454_COHERENCE_UX_raccord.patch](LF454_COHERENCE_UX_raccord.patch), non appliqué. À appliquer **avec** cette PR : sans nouvelles versions, un navigateur peut mêler un ancien et un nouveau module, et Live Floor ne s'afficherait pas en plein écran.

```bash
git apply docs/audits/LF454_COHERENCE_UX_raccord.patch
```

Il change les versions dans `v3-connected.html`, `sw.js`, les imports et les tests de cache, une version d'import dans `ui/employee/rm-employee-floor.mjs` (poste), le script de test dans `package.json`, et « RestoManager » dans la fenêtre de déconnexion de `v3-connected-auth.js`.

- Précache complété : `service-v3-fusions`, `report-download`, `portal-photo`, `theme` et `app-release` en version `lf454ux1`.
- Nouveau `tests/lf454-cache.test.cjs` : relève toutes les versions du lot dans les sources, exige chacune dans le précache, la sert hors ligne depuis un cache neuf et refuse une version plus ancienne.
- CI sans toucher au workflow : `test:live-floor:browser` appelle `test:ux-coherence:browser`, donc le job `browser-mock` le lance (environ 75 s de plus).

Vérifié dans une copie séparée : `npm test` 0 échec, cohérence, Tables et poste passés, et 17 fichiers du lot servis hors ligne par un vrai Chromium depuis un cache neuf. Non inclus : la version de `v3-connected-auth.js` elle-même (un libellé seulement) et celle de `rm-employee-floor.mjs`, à décider avec #447 et la livraison du poste.

Si #447 modifie les mêmes lignes, reprendre les suffixes `lf454ux1` et `lf414desk5` à la main.

## Limites

Aucun essai sur appareil réel, Safari, iOS ou environnement hébergé. Le plein écran sans API native est simulé. « RestoManager » reste visible côté poste (`ui/employee/rm-employee-session.mjs`), hors périmètre.

## Retour arrière

Annuler la fusion de la PR, et le raccord s'il est appliqué. Aucune donnée ni migration à reprendre.

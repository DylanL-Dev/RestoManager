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

## Preuves

Captures avant/après : [390](preuves/lf454-20261230/390-avant-apres.jpg) · [844 paysage](preuves/lf454-20261230/844-paysage-avant-apres.jpg) · [834](preuves/lf454-20261230/834-avant-apres.jpg) · [1440](preuves/lf454-20261230/1440-avant-apres.jpg) · [390 sombre et simulation](preuves/lf454-20261230/390-sombre-et-simulation.jpg)

- Nouveau `tests/browser/lf-ux-coherence.cjs` : 320, 390, 844 paysage, 768, 834, 1024, 1280 et 1440, clair (mouvement réduit) et sombre, avec rotation. Il vérifie que chaque commande est unique, entière, cliquable en son centre et d'au moins 44 px, l'absence de débordement, la navigation, la sortie, le retour Gestion exact, la simulation, les notifications, la Réception, le repli et zéro écriture.
- `npm test` : 0 échec. Suites navigateur Live Floor, plein écran, persistance, Tables, Gestion, notifications, visite guidée, marque, Réception et poste employé (interface) : passées.
- Tests adaptés aux commandes supprimées ou renommées : `rm-ops-express`, `rm-05b-fullscreen-forms`, `rm-livefloor-persistence`, `rm-tables-desk`, `rm-design-01-rooms-raccord`. `rm-livefloor-final` échouait déjà sur DEV (module absent de sa liste autorisée) : liste complétée.

Restent en échec, comme sur DEV avant ce lot :

- `rm-design-01-rooms-raccord` : le test cherchait un lanceur masqué par l'écran Tables complet ; ce point est réparé et l'accès Coup de feu passe. Il s'arrête ensuite, au même endroit sur DEV avec le même test, sur le seuil d'arrivées de la Réception. La suite de ce fichier n'est pas vérifiée.
- `rm016-learning` : s'arrête sur la lecture d'un cadre isolé, au même endroit sur DEV.
- `rm-employee-service` : demande Docker, absent ici ; non lancé après la modification.

`rm-ops-express` complet et `rm-coupdefeu-contrast` échouaient sur DEV dans cet environnement et passent ici ; la cause exacte n'a pas été recherchée (attente du lanceur Coup de feu).

## Raccord réservé à l'intégration (Alfred)

[LF454_COHERENCE_UX_raccord.patch](LF454_COHERENCE_UX_raccord.patch), non appliqué. À appliquer **avec** cette PR : sans nouvelles versions, un navigateur peut mêler un ancien et un nouveau module, et Live Floor ne s'afficherait pas en plein écran.

```bash
git apply docs/audits/LF454_COHERENCE_UX_raccord.patch
```

Il change les versions dans `v3-connected.html`, `sw.js`, les imports et les tests de cache, une version d'import dans `ui/employee/rm-employee-floor.mjs` (poste), et « RestoManager » dans la fenêtre de déconnexion de `v3-connected-auth.js`. Vérifié dans une copie séparée : `npm test` 0 échec, `lf-ux-coherence` complet et `rm-tables-desk` 29/29. Si #447 modifie les mêmes lignes, reprendre les suffixes `lf454ux1` et `lf414desk5` à la main.

## Limites

Aucun essai sur appareil réel, Safari, iOS ou environnement hébergé. Le plein écran sans API native est simulé. « RestoManager » reste visible côté poste (`ui/employee/rm-employee-session.mjs`), hors périmètre.

## Retour arrière

Annuler la fusion de la PR, et le raccord s'il est appliqué. Aucune donnée ni migration à reprendre.

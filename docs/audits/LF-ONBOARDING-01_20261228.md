# LF-ONBOARDING-01 (#411) : didacticiel, visite guidée, astuces et célébrations

Base DEV exacte : `9d0be99a9c3e97340750344b3cf251db7a1a2c88`. Branche `claude/lf-onboarding-01`, PR brouillon. Le SHA candidat figure dans la PR et dans #411.

## Ce qui est livré

Tout s'ouvre depuis le bouton Aide existant (RM-016).

| Élément | Contenu |
| --- | --- |
| Visite guidée de LiveFloor | Six chapitres rejoués avec des données fictives : équipe, salles, Réception, accueil et service, Coup de feu, coupure réseau. Avance au clavier (flèches, Page suivante) ou au bouton, reprise au chapitre quitté. |
| Parcours par métier | Responsable, Accueil, Serveur, Réception. Prise en main de 3 à 4 leçons, exercices, approfondissement, liste de progression. Un compte Réception ne voit que le sien, sans visite guidée. |
| Exercices | Prise en charge exclusive, T1 → T3 → T6, reprise après rechargement, installation, départ confirmé ; créneaux ; équipe avec rangs activés ou non ; salles et capacité ouverte ; hors ligne ; deux propositions en Coup de feu. |
| Astuces | Une lampe au plus par visite, espacée d'au moins 4 heures. Jamais pendant une saisie, un formulaire, une fenêtre, un guide, Live Floor, Coup de feu ou hors ligne. Ignorer, désactiver et revoir sont possibles. |
| Célébrations | Fin de visite, exercice, guide, prise en main et parcours maîtrisé : bandeau « bravo » et confettis. Chapitre terminé : bandeau seul. Refaire une étape déjà réussie : bandeau sans confettis, sauf la visite, fêtée à chaque présentation. Au moins 12 secondes entre deux animations. Animations désactivables, absentes si l'appareil réduit les mouvements. |
| Espace Réception | Quatre guides propres. Les anciens visaient des écrans que cet espace refuse d'ouvrir, ce qui affichait à tort « Votre saisie est conservée ». |

La mémoire reste celle de RM-016 : même clé par compte, établissement et rôle, champ `plus` ajouté. Elle contient des identifiants de leçons et des dates, aucune donnée client. Rien n'est envoyé.

## Confettis existants

L'animation est dans `rm-ux-pack.js` (« pack UX v9 »), exposée par `RestoUX.celebrate()`. Elle est appelée telle quelle. Cette fonction ajoute une bulle « Aperçu de la célébration », que l'aide retire, et dessine derrière les fenêtres, donc l'aide déplace le dessin au premier plan.

Amélioration proposée, hors périmètre : `celebrate({ quiet: true, host })` dans `rm-ux-pack.js` rendrait ces deux ajustements inutiles.

## États annoncés

`Disponible` ou `Selon activation` est lu dans l'application : `#manageEmployees`, `RestoRoomsBoardHost`, `escort_hold`, accès Live Floor, bouton Coup de feu. Passage salarié, état des salles sur poste employé et écrans #413/#414 restent « En préparation » tant que leur ligne `soon` n'est pas retirée dans `ui/learning/learning-content.mjs`.

## Vérifications

- `tests/lf-onboarding.test.cjs` : isolement, métiers, rangs facultatifs, allergies, progression, astuces, célébrations, guides Réception.
- `tests/browser/lf-onboarding.cjs`, lancé à la fin de `npm run test:learning:browser` : visite entière à 360, 390, 834, 1024 et 1440 px, clair et sombre, contraste 4,5:1, cibles de 44 px, aucune requête pendant la visite et les parcours, mouvement réduit, changement d'identité, fichiers absents.
- Suites RM-016 existantes conservées sans assouplissement.

## Limites

- Navigateur Chromium et données fictives uniquement. Pas d'essai sur téléphone, tablette ou lecteur d'écran physiques, ni avec de vrais employés.
- Les durées affichées (8 minutes, 3 à 5 minutes) sont des estimations.
- L'aide n'est pas raccordée à l'espace personnel des employés : elle s'ouvre depuis les comptes Restaurant et Réception.
- La lampe ne s'affiche pas si aucun emplacement libre n'existe à l'écran.
- Hors ligne, les nouveaux parcours ne sont disponibles qu'après une première ouverture en ligne.

## Raccords proposés, non appliqués

### 1. Avec l'alignement #413/#414 (fichiers réservés par Alfred)

- `v3-connected.html` et `v3-connected-auth.js` : remplacer la version `20261117-rm016` de `service-v3-tutorial-model.js` et `service-v3-tutorial.js` par `20261228-lf411`, et adapter `tests/tutorial-source.test.cjs`. `service-v3-tutorial-training.js` et son empreinte CSP ne changent pas.
- `sw.js`, liste `SHELL` : ajouter `ui/learning/learning-hub.mjs`, `learning-content.mjs`, `practice-engine.mjs`, `tips.mjs`, `milestones.mjs` et `learning.css`, chacun avec `?v=20261228-lf411`, puis changer le nom du cache.
- `deployment/rm015-site-files.json` : ajouter ces six fichiers avant toute publication MAIN. Sans eux, l'aide RM-016 fonctionne seule.

### 2. Après validation P0 de l'espace employé (#366/#406)

- `employeeLessons(rights)` choisit les leçons d'un employé. `rights` vient du serveur : `{ ranksEnabled, hasRank, wholeService, allergies, escort, release }`. Un droit absent vaut refus.
- Mémoire proposée : établissement, identifiant opaque du profil et droits ; effacée du poste au verrouillage, comme les autres vues.
- La station n'inclut pas `rm-ux-pack.js` : `playConfetti` ne fait alors rien et le message suffit.
- Le bouton Aide de la station doit rester indisponible pendant une prise en charge.
- Une fois Passage salarié et la projection des salles validés, déplacer `stationPassage` et `stationRooms` de `soon` vers `deep`.

### 3. Après publication de #413 et #414

- Vérifier les repères des guides `new-booking`, `availability` et `home` : `#bookingForm`, `#bookingTime`, `#bookingGuests`, `#kpis`, `#currentOccupancy`. `RestoTutorial.checkTargets()` liste ceux qui manquent.
- Retirer `newScreens` de la rubrique « Bientôt » et écrire la leçon correspondante sur les écrans réels.

### 4. Marque LiveFloor dans le reste de l'application

Toute l'aide affiche LiveFloor (demande de Dylan, 28/12). L'ancien nom reste visible hors de ce périmètre : `v3-connected.html` (en-tête interne, info-bulle), `v3-connected-auth.js` (déconnexion), `login.html`, `inscription.html`, `manifest.webmanifest`, rapports PDF, réglages (thème, fusions, charge des arrivées, réservations en ligne), nouveautés et poste employé (`rm-employee-session.mjs`). Dans le manifeste, seuls `name` et `short_name` peuvent changer : modifier `id`, `scope` ou `start_url` casserait les applications déjà installées. Les clés de stockage gardent leur nom.

## Retour arrière

Annuler le commit suffit. Le champ `plus` est ignoré par la version précédente, qui le retire à son prochain enregistrement ; la progression RM-016 est conservée.

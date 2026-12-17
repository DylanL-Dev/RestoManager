# RM-RELEASE-05 — Premier créneau compatible pour un passage

Base DEV vérifiée le 17 décembre 2026, `985fb4bc2e80a70a4ae3417b61191e1728875759`.

## Parcours

Live Floor ouvre le panneau Passage partagé depuis Arrivées ou depuis une table. Coup de feu ouvre le même panneau. Le calcul parcourt les minutes du service en cours et vérifie la durée entière du repas avec le moteur de placement. L’heure de fin des horaires configurés est la dernière arrivée autorisée. Un horaire après minuit s’affiche uniquement dans le prolongement d’un service ouvert. Le créneau affiché est indicatif.

L’installation utilise les RPC Express existantes après une relecture du service, de la révision et de la disponibilité. Les tables des clients installés restent occupées jusqu’à libération. Les réservations à venir, les maintiens actifs pendant le créneau et les salles fermées sont pris en compte. Une réservation à protéger dont l’affectation est inconnue suspend l’estimation. La perte de synchronisation a son propre message. La Réception hôtel conserve la consultation.

## Preuves isolées

`npm run test:syntax` réussit sur 335 fichiers et `npm test` sur 588 tests. `node tests/browser/rm-ops-express.cjs --ops05` valide les scénarios connectés et simulés du coup de feu.

- `node --test tests/rm-release-05-passage.test.cjs` couvre T7 indisponible à 20 h 30 et 20 h 44, disponible à 20 h 45, le passage de 23 h 50 à 00 h 15 en service de nuit, la borne d’un service clos à 23 h 59, les clients encore installés, les salles fermées, les groupes trop grands, les fusions autorisées, les affectations inconnues et la synchronisation indisponible. Le test vérifie aussi le conflit de table et la fermeture du service pendant la relecture.
- `node tests/rm-ops-05-audit.cjs` rejoue le jeu de 192 couverts, 49 dossiers et 24 tables. Les contrôles de permutation de réservation sont conservés. Le panneau Passage exige désormais une disponibilité directe. [Scénario de référence](https://github.com/DylanL-Dev/RestoManager/issues/266#issuecomment-7801710596)
- `node tests/browser/rm-ops-express.cjs --passage` contrôle le même résultat à 20 h 45 depuis les deux entrées, la proposition à 00 h 15 lors d’un service ouvert, la perte de synchronisation, la Réception et le conflit au clic. Le serveur fictif vérifie zéro appel d’écriture, y compris les appels de maintien. [Live Floor](assets/rm-release-05-passage/passage-premier-creneau-live-floor.png) · [Coup de feu](assets/rm-release-05-passage/passage-premier-creneau-coup-de-feu.png)

Les tests utilisent des instantanés synthétiques et un serveur HTTP local. La recette authentifiée et l’exécution des RPC hébergées, y compris après minuit, restent à vérifier. Le repli consiste à retirer le changement applicatif. Il ne nécessite aucune opération de données. [Pilotage DEV](https://github.com/DylanL-Dev/RestoManager/issues/258)

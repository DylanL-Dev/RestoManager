# RM-RELEASE-05 — Confirmation et première installation

Candidat DEV issu de `2dbdbd9422a01c6f62b440c2568a422e03974cb0`. Le premier commit reprend exactement les cinq fichiers ajoutés par `7f7094965d0b65cd771ad2f52caa73773a5c57ee`. Son SHA diffère car le parent est DEV avec Passage #348. [Brief #258](https://github.com/DylanL-Dev/RestoManager/issues/258#issuecomment-7786835519) · [Preuve indépendante du socle](https://github.com/DylanL-Dev/RestoManager/actions/runs/50058340913)

## Parcours

- `booking_draft_v3` finalise les nouvelles confirmations Restaurant et Réception dans la transaction qui consomme le maintien. La Réception utilise toujours l’attribution automatique et ses droits existants. Un rejeu retourne le dossier déjà enregistré.
- `rm015_commit` enregistre la preuve au premier passage à l’état confirmé, après les validations et la consommation du maintien. Une demande à approuver conserve son état et son maintien jusque-là. Le profil Hôtel conserve sa chambre et les règles RM-015.
- Le dossier et ses couverts sont comptés depuis `reservations`. `reservation_tables` conserve le placement contrôlé sous le verrou établissement. Les instantanés remontent les identifiants des engagements révisables avec la révision du service. Les écrans d’arrivées utilisent la même liste de dossiers et la première installation décide de la table réelle.
- L’installation vérifie à nouveau la révision, la version du dossier, la fenêtre d’occupation réelle, les maintiens, l’état des tables et le graphe des fusions. La transaction modifie l’affectation du seul dossier installé. Les deux propositions au maximum peuvent inclure une fusion autorisée. Une proposition périmée demande un nouveau choix.
- Les réservations antérieures gardent leurs affectations et leur classification. Le garde-fou reste désactivé tant que `restomanager.rm_release05_capacity` n’est pas à `on` dans les sessions concernées. Les SQL sont rangés dans `supabase/proposals/`.

## Reproduction sur fixtures

```sh
npm ci
npm run test:syntax
npm test
npm run test:rm-ops:postgres
node tests/postgres/rm-release-05-channels.cjs
RM015_HOTEL_SCHEMA=1 npm run test:public-connected:postgres
node tests/rm-ops-05-audit.cjs
npx playwright install chromium
node tests/browser/rm-ops-express.cjs --rm05-capacity
node tests/browser/rm-ops-express.cjs --live-floor
```

Le banc des canaux démarre un PostgreSQL jetable sans réseau. Il applique le catalogue RM-015 hôtel depuis le dépôt, le socle, le raccordement puis le lot d’installation avec le moteur RM-OPS v4. L’horloge RM-015 est fixée à 14 h heure de Paris. Les tests vérifient l’acceptation à 14 h du dossier Web à 19 h 30 et ses quatre couverts après approbation. `--foundation-only` reproduit le test rouge du raccordement Restaurant. Les tests unitaires vérifient notamment le choix d’une fusion, le refus après changement de révision et le transport du marqueur de capacité dans l’instantané. Le rush utilise la fixture existante de 192 couverts.

## Retour arrière

1. Désactiver `restomanager.rm_release05_capacity` dans les sessions de réservation et de service concernées et vérifier que celles-ci publient la capacité d’installation désactivée. Le chemin historique redevient disponible.
2. Pour retirer le lot SQL, exécuter dans cet ordre `first-installation-v1.ROLLBACK.sql`, `channels-v1.ROLLBACK.sql`, puis `capacity-v1.ROLLBACK.sql`. Les fichiers se trouvent dans `supabase/proposals/rm-release-05-capacity/`. Le banc vérifie la restitution des définitions RPC et la conservation des dossiers, statuts et associations de tables, y compris d’une fusion installée et d’un dossier encore confirmé. Les événements de placement restent disponibles.
3. Pour retirer le code de la branche candidate, annuler les deux commits de la PR en ordre inverse. Le point de retour applicatif est DEV `2dbdbd9`, qui inclut Passage #348.

## Limites avant activation

Le test de synchronisation compare les révisions et données autorisées côté PostgreSQL et exerce le modèle et la passerelle sur fixtures Chromium avec actualisation simulée. Le transport Realtime authentifié du nouveau marqueur, le cache PWA sur terminaux existants et la recette de service multi-postes restent à vérifier. Les positions internes demeurent lisibles dans les données techniques nécessaires au calcul de disponibilité.

La proposition est conservatrice. Une réservation ancienne sans allocation qui chevauche le créneau peut causer un refus. Le moteur ne déplace aucun autre dossier pour fabriquer une seconde proposition. La preuve porte sur les nouvelles acceptations. Les RPC historiques hors saisie par brouillon et les rééditions de réservations Web conservent leurs validations propres. La règle RM-015 de plafonds d’arrivées et le comportement de la saisie interne sont exercés séparément. L’unification de leurs seuils n’est pas prouvée.

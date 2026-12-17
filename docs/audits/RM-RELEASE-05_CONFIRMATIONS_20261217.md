# RM-RELEASE-05 — Confirmation et première installation

Candidat DEV issu de `2dbdbd9`, avec Passage #348. Le patch du socle #347 est repris à l’identique depuis `7f70949`. Les corrections de la revue sont suivies dans la même PR brouillon. [Brief #258](https://github.com/DylanL-Dev/RestoManager/issues/258#issuecomment-7786835519) · [Preuve indépendante du socle](https://github.com/DylanL-Dev/RestoManager/actions/runs/50058340913) · [Revue indépendante de #349](https://github.com/DylanL-Dev/RestoManager/pull/349#issuecomment-7809256138)

## Parcours vérifiés

- Restaurant et Réception confirment dans la transaction du brouillon qui consomme le maintien. Web et Hôtel passent par la validation RM-015. Une demande soumise à approbation manuelle conserve son maintien jusque-là. Les dossiers et les couverts sont comptés depuis `reservations`.
- Une sélection ordinaire reste une allocation de calcul. Le Restaurant peut cocher « Promettre les tables maintenues au client ». La confirmation explicite contrôle le rôle, l’identité du brouillon et les tables effectivement maintenues. La table ou la fusion promise est enregistrée dans la transaction de confirmation. Une tentative de réaffectation incompatible échoue également pendant le repli fonctionnel.
- L’installation vérifie la révision, la version du dossier, les maintiens, l’état des tables et le graphe des fusions sous le verrou établissement. Les horaires Paris déterminent le service du dossier. Au-delà du dernier créneau d’arrivée, son propre intervalle peut couvrir l’installation, dans la durée configurée et jusqu’au prochain service ouvert. Le test fixe un dîner à 23 h 45 et une installation à 00 h 05. Un autre service, une clôture et un horaire hors fenêtre sont refusés.
- Seul un établissement désigné dans le catalogue privé `private.rm_release05_qa_control` peut être activé. Le catalogue est vide à l’installation et la ligne de désignation est désactivée par défaut. Les comptes applicatifs et la passerelle publique ne peuvent pas le modifier. Un paramètre de session seul ne peut pas activer le lot. La même décision serveur sert aux écritures Restaurant, Réception, Web, Hôtel et aux instantanés de service.

## Reproduire sur des fixtures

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
node tests/browser/rm-ops-express.cjs --rm05-capacity-midnight
node tests/browser/rm014-pwa.cjs --rm05-cache-upgrade
node tests/supabase/mission3.cjs --rm05-capacity-realtime
```

Le banc SQL utilise PostgreSQL jetable sans réseau. Les tests navigateur Coup de feu utilisent un transport simulé. Le test PWA fait démarrer le shell et le service worker de DEV `2dbdbd9` sur Chromium en boucle locale, puis fait passer la page au nouveau cache. Une saisie ouverte dans un autre onglet empêche la mise à jour. Le chargement hors ligne utilise ensuite le nouveau shell. La pile Realtime de test utilise les composants Supabase en local, avec des comptes fictifs, un établissement témoin et des connexions Auth réelles. Elle ne s’appuie sur aucun projet hébergé. Sur la machine locale à stockage limité, l’image Realtime épinglée v2.151.3 a été aplatie avant import en excluant les manuels et les données de démonstration de la CLI AWS. Auth, PostgREST et PostgreSQL utilisent les images du banc habituel. Le test autorise explicitement `wal2json` et `pgoutput` dans le PostgreSQL jetable.

## Repli avec engagements

1. Sur autorisation séparée du propriétaire de DEV, exécuter `UPDATE private.rm_release05_qa_control SET enabled = false WHERE restaurant_id = '<uuid-qa-dev-confirmé>'`. La révision de service est publiée par le signal existant. Vérifier la capacité d’installation désactivée sur les instantanés Restaurant et Réception.
2. Conserver les protections SQL, les dossiers, les affectations et les événements. Les nouvelles saisies suivent les contrats historiques. La contrainte de promesse continue à protéger les dossiers promis et l’ancien parcours peut les installer sur leur table promise.
3. Réserver la désinstallation SQL aux bases sans promesse enregistrée. Appliquer dans l’ordre `first-installation-v1.ROLLBACK.sql`, `channels-v1.ROLLBACK.sql`, `capacity-v1.ROLLBACK.sql`. Le script d’installation inverse refuse le retrait si une promesse existe. Le banc teste la restitution exacte des fonctions sur une base jetable sans promesse.

## Recette Render DEV à proposer à Dylan et Alfred

- Après revue et approbation GitHub, identifier l’UUID du seul laboratoire QA DEV et les comptes de test Restaurant et Réception qui y sont déjà rattachés. Vérifier le catalogue SQL, les capacités Express v2 et les publications Realtime avant une activation séparément autorisée. Garder la configuration désactivée jusqu’à cette validation.
- Sur deux appareils, observer la révision et les quatre couverts du dossier confirmé. Tester une confirmation Réception, une demande publique automatique, une demande en approbation manuelle et la variante Hôtel. Vérifier que les groupes en attente restent dans le parcours d’approbation.
- Préparer le dîner de référence 23 h 45 → 00 h 05, un dossier d’un autre service, une clôture et une fusion promise. Confirmer deux propositions concurrentes sur le laboratoire et vérifier le refus de la proposition périmée sans perdre de dossier. Désactiver le lot et refaire une création historique et une tentative de réaffectation de la promesse.
- Sur une PWA déjà installée, laisser une saisie ouverte dans un autre onglet, vérifier le refus de l’activation du worker, puis terminer la saisie et lancer la mise à jour explicite. Contrôler le nouveau shell et la consultation hors ligne.

La recette Auth sur Render et le cache installé sur des terminaux existants restent à valider par le propriétaire. À minuit, la preuve navigateur passe par Coup de feu. La disponibilité du raccourci Live Floor après la dernière heure d’arrivée reste à vérifier en recette. Le lot conserve les validations et seuils propres à chaque canal. Une réservation ancienne sans allocation sur un créneau qui se chevauche peut entraîner un refus. La première installation modifie uniquement le dossier choisi.

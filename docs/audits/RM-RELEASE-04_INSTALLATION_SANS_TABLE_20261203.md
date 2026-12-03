# RM-RELEASE-04 · Installation d’une réservation sans table · 3 décembre 2026

**[CODEX — CORRECTIF RM-RELEASE-04]**

Le candidat part de DEV `faf609d`, qui intègre #307. Le diagnostic a été établi sur le moteur servi par Render DEV. Pour un dossier sans table et deux destinations libres, l’ancien moteur renvoyait `FUSION_UNSUPPORTED`. La passerelle supposait une table d’origine, et `express_placement_v3` exigeait une attribution existante. [Rapport de recette](https://github.com/DylanL-Dev/RestoManager/pull/301#issuecomment-7379859402)

## Parcours et contrat

- Le moteur reconnaît une première affectation uniquement à l’installation sur une table. Il conserve les règles de capacité, de tenue de table, d’occupation effective et de chevauchement avec le créneau du repas. Une réservation future incompatible reste signalée dans le catalogue. Le parcours écarte les tables qui exigeraient de bouger une autre réservation. Il conserve les deux meilleures propositions disponibles, l’accès au catalogue et les parcours distincts de permutation et de passage.
- À la confirmation, la passerelle recalcule la proposition sur l’instantané rafraîchi et n’envoie qu’une requête pour le même dossier en cours. Elle utilise `express_first_seat_v1` avec la révision, le statut attendu, la version de la réservation et l’identifiant de la table. Le contrat est annoncé par la capacité `express_first_seat`. Une interface mise à jour avant le serveur refuse la validation sur ce parcours. Les variantes d’installation déjà affectée, de fusion, de permutation et de passage conservent leurs RPC.
- Le serveur vérifie le rôle Restaurant, acquiert le verrou d’établissement et contrôle la révision. Il verrouille la réservation, vérifie le statut, sa version, le service et l’absence d’affectation, puis réutilise le contrôle B3 de la table, sous verrou. L’affectation, le statut `seated`, l’heure réelle et l’audit sont validés ensemble. Les déclencheurs existants alimentent la révision et Realtime. Le mode complet continue à lire les mêmes données et conserve son parcours d’édition, de choix de table et d’installation.

## Pourquoi les 18 workflows étaient verts

Le test de recherche par numéro de chambre suivait le client 102, déjà affecté à T2 et T4 dans la vérification B3. Après l’activation RM-OPS-05.1, le scénario à deux rôles permutait deux réservations déjà affectées. Les cellules de concurrence portaient sur une permutation ou un dossier avec une origine. Le test du paquet #301 vérifiait l’activation, le cache et le chargement du front construit à partir de DEV. Le moteur, la passerelle et le serveur ne recevaient donc jamais ensemble une réservation réelle de la fixture avec `tables=[]`. [Tests de #307](https://github.com/DylanL-Dev/RestoManager/blob/faf609d/tests/supabase/rm-ops-express-v2.cjs) · [Paquet de #301](https://github.com/DylanL-Dev/RestoManager/actions/runs/47070263923/job/144127565733)

## Vérification

| Suite | Scénarios |
| --- | --- |
| `npm test` | Zéro, une et deux propositions compatibles, plafond à deux, maintien actif, table désactivée, capacité, réservation future incompatible et protection d’un client déjà installé. La passerelle exige une capacité explicite, contrôle le rôle et la fraîcheur, puis déduplique la validation. Les deux tests ont échoué sur le code précédent avant de passer avec le correctif. |
| `npm run test:closeout:postgres` | Dans le rejeu RM-OPS-05.1 : préflight, réapplication, capacité et périmètre, refus du rôle Réception et d’un autre établissement, deux réservations concurrentes pour la même table, même réservation vers deux tables, journal unique et annulation de toutes les écritures si l’audit échoue. Le test vérifie aussi la restauration du contrat précédent et la conservation des installations et audits. |
| `npm run test:express:supabase` | Un compte Restaurant recherche la chambre 852 avec `tables=[]` et installe directement en T52. Un second compte Restaurant et la Réception reçoivent le statut et la table par Realtime sans rechargement. Réception et l’autre établissement obtiennent `42501`. La table et le statut apparaissent aussi dans le mode complet. |
| `npm run test:display` | Régressions responsive, accessibilité, arrivées, affectations existantes, permutations, passage et libération. |

Les suites PostgreSQL et Supabase utilisent des données fictives et des services jetables. Le suivi de CI et le résultat des exécutions sont dans la PR. La recette authentifiée sur Render DEV dépend d’une autorisation de migration et de mise en service distincte.

## SQL DEV et retour arrière

- Préflight en lecture seule. La fonction de synchronisation DEV `service_sync_state_v1` avait l’empreinte de corps `e40689a84c4a4eaac9bbc5ce5eca8226` au 03/12. Comparer les trois résultats attendus à `true` et conserver la définition, le propriétaire et les permissions avant intervention. [Préflight](../../supabase/proposals/rm-release-04-first-seat/first-seat-v1.PREFLIGHT.sql)
- Après autorisation, appliquer sur Supabase DEV seulement. Vérifier la capacité `express_first_seat: 1` côté Restaurant, une installation fictive, la lecture Réception et la disparition des options obsolètes après actualisation. La proposition nécessite RM-OPS-05.1 et s’arrête si l’empreinte de l’instantané est inconnue. [Migration proposée](../../supabase/proposals/rm-release-04-first-seat/first-seat-v1.PROPOSAL.sql)
- En cas d’écart, utiliser le retour arrière après autorisation. Il retire le nouveau point d’entrée et rétablit exactement la définition précédente de l’instantané. Les installations validées et leur journal restent présents. Si une autre migration a modifié l’instantané, le script s’arrête pour préserver ce changement. [Retour arrière](../../supabase/proposals/rm-release-04-first-seat/first-seat-v1.ROLLBACK.sql)
- Le paquet #301 devra livrer le front et le contrat SQL ensemble. Son générateur, ses empreintes, son cache et ses scénarios de recette devront reprendre le correctif après revue du candidat DEV. La proposition DEV se fonde sur l’état après RM-OPS-05.1. La consolidation et sa procédure de restauration doivent tenir compte du prédécesseur réellement utilisé par #301.

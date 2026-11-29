# RM-OPS-04 — Recherche et gestion des clients installés dans Coup de feu

Candidat DEV issu de `8756be96476cd7649fecdfc54e1b05336c1463ae`. Branche `codex/rm-ops-04-express-search-edit`. [Issue #296](https://github.com/DylanL-Dev/RestoManager/issues/296) · [PR brouillon #297](https://github.com/DylanL-Dev/RestoManager/pull/297).

Les 15 derniers commits de DEV ont été vérifiés. B3 est intégré par #294. Les PR ouvertes #295 (connexion Réception) et #269 (portail) partagent le registre. L’entrée RM-OPS-04 est ajoutée en tête et les entrées précédentes sont conservées.

## Parcours

- La recherche accepte un nom avec ou sans accents, une chambre ou une table (`T8`, `table 8`, `8`). Un numéro seul peut afficher des dossiers et une fiche de table distincte. Chaque dossier indique son statut, son origine (passage ou réservation), le type de client, les couverts et la salle et les tables lorsqu’elles sont connues. Chaque membre d’une fusion est indexé.
- Sans recherche, la file garde les arrivées proches. Le bouton « Inclure les autres services et dates » élargit la recherche sur l’instantané disponible de l’établissement. Les dossiers hors service sont consultables et les écritures de la fiche sont limitées au service courant.
- La fiche affiche les tables et l’heure réelle d’installation si elle est connue. « Modifier » ouvre la saisie et « Changer de table » place le focus sur le choix de la destination. Une modification simple conserve les tables. Un déplacement explicite valide le groupe complet et conserve le dossier, le statut, les horaires et l’heure d’installation.
- « Libérer la table » demande de confirmer qu’elle est vide, y compris avant la fin prévue. Le RPC audité B3 permet l’annulation pendant huit secondes si la table et les autres occupants le permettent. Le panneau B3 de vérification garde son parcours et ouvre aussi la fiche.
- Le nom est facultatif dès la création d’un passage. Le stockage garde le libellé de passage lorsque le nom est vide. Le formulaire Restaurant affiche les nouvelles actions connectées seulement si le serveur annonce la capacité. La simulation DEV conserve ses données fictives locales.

## Complément arrivées du service

La liste affiche les dossiers arrivés à installer, les retards, les arrivées imminentes jusqu’à 15 minutes incluses, le reste du service et les clients installés. Le tri est chronologique dans chaque catégorie. Les sections « À venir » et « Installés » sont repliées au départ et affichent leur total. Le clic sur un dossier ouvre directement la fiche et les options d’installation existantes. Sur mobile, la liste passe avant l’affluence et le plan. La recherche universelle reste accessible en tête.

Les compteurs et catégories se recalculent à la réception d’un instantané et au fil de l’horloge de Paris. Les retards restent affichés tant que le dossier fait partie des arrivées du service. Les tests couvrent un retard de plus de 20 minutes, le passage dans la fenêtre des 15 minutes, le changement de statut via instantané et la mise à jour de la liste des installés côté second pupitre. Les écritures utilisent le parcours de placement existant.

## Sécurité et concurrence

Le contrat `express_installed: 1` utilise les RPC publiques invocatrices `express_named_walkin_v1` et `express_edit_installed_v1`. Leurs implémentations privées sont détenues par `resto_service_writer` sans contournement RLS. Elles contrôlent le profil Restaurant, l’établissement, la révision et la version du dossier. Une erreur réseau entraîne une relecture et une demande de vérification, sans réémission automatique.

Le déplacement contrôle les tables actives, la fusion native, la capacité, les maintiens et les chevauchements pour la durée restante. La validation acquiert le verrou d’établissement puis les verrous de tables dans un ordre stable. La décision s’effectue sur les affectations et les horaires serveur. Les modifications et déplacements alimentent le journal existant avec l’acteur et les tables. Le journal indique qu’un nom ou une chambre a changé sans y recopier ces valeurs.

Un passage nommé repasse par B3 pour la création et la garde de chambre. Une correction vers une chambre déjà utilisée requiert une confirmation expirable, liée au compte, à l’établissement, au dossier, à la version, à la révision et à la saisie. Un troisième occupant est refusé. La simulation maintient son refus conservateur des doublons. La libération réutilise la validation de version, d’affectations et le journal du contrat existant.

## Contrôles et limites

| Vérification | Résultat observé |
| --- | --- |
| Installation verrouillée `npm ci` | Réussie |
| Syntaxe et suite Node | Réussies, 101 fichiers de tests |
| Playwright ciblé à 390 px | Recherche, création, correction, déplacement, axe, libération et annulation réussis |
| PostgreSQL 17 isolé | Réussi, y compris B3, droits, confirmations concurrentes, édition de fusion, déplacement, journal, libération anticipée et retour arrière |
| PWA hors ligne, cache et activation en deux onglets | 12 scénarios réussis dans Chromium |
| Auth/PostgREST/Realtime isolé pour le scénario ciblé | Démarrage bloqué par l’espace disque Docker pendant l’extraction de l’image Realtime épinglée |
| Recette hébergée et appareils physiques | Hors de cette livraison |

Les parcours navigateur couvrent la recherche par table et par nom, les actions de la fiche et les régressions B3. Les scénarios reproductibles figurent dans `tests/browser/rm-ops-express.cjs`, `tests/postgres/rm-ops-04.cjs` et `tests/supabase/rm-ops-express-v2.cjs`. Les exécutions locales utilisent des réservations fictives. Le script CI existant exécute aussi `npm run test:express:supabase` sur des conteneurs distincts. Les résultats de la CI sont consultables sur la PR du candidat.

## Proposition SQL

Fichiers versionnés dans [supabase/proposals/rm-ops-04](../../supabase/proposals/rm-ops-04). Exécuter `installed-v1.PREFLIGHT.sql` en lecture seule sur une base autorisée avant toute activation. Vérifier la présence de B3, le rôle writer sans `BYPASSRLS` ni droit de création permanent, l’isolation RLS et la publication Realtime des réservations et affectations. `installed-v1.PROPOSAL.sql` est transactionnel. `installed-v1.ROLLBACK.sql` retire la capacité et les nouveaux contrats, en conservant les réservations, affectations et événements déjà enregistrés. Contrôler ensuite la capacité B3 et la libération existante.

Le lot est destiné à une PR brouillon vers DEV. L’intégration, l’activation du contrat hébergé et le déploiement restent soumis à des validations séparées.

## Candidat synchronisé avec #295 et livraison groupée DEV

La PR #297 intègre DEV `f2cb517` (#295). Les fichiers de connexion, les tests Réception et le rapport B4 de #295 sont identiques à DEV. Le conflit du registre est résolu en conservant les deux entrées.

### Préflight DEV en lecture seule

Supabase DEV `lykoybacslvmhtzftqsf` contient B3 (`20261128140716`). Les fonctions de verrouillage, de placement B3, de libération et de synchronisation sont présentes. Les nouvelles RPC et la table de reçus RM-OPS-04 sont absentes. Les réservations et affectations conservent RLS et leur publication Realtime. RLS est forcée sur les reçus B3 et le journal des placements. Le writer ne possède ni SUPERUSER, ni BYPASSRLS, ni CREATE dans le schéma privé. L’empreinte MD5 du corps de la RPC de synchronisation B3 (`pg_proc.prosrc`) est `042e6e352daefe12b250472e5bb7829a`, identique à celle du corps dans le script de retour arrière.

| Fichier | SHA-256 |
| --- | --- |
| `installed-v1.PREFLIGHT.sql` | `5b44067a7d42fbaa902fc9bd7c3f76389e68a8393287cd643793d49f7cb2435f` |
| `installed-v1.PROPOSAL.sql` | `05b4ca1e72e56e0722317aabc50fecd6ce566266b6cc1ade7fa1bfd753e5c1f8` |
| `installed-v1.ROLLBACK.sql` | `0ff698d0504e2ae789e9e1ef997d09276a91ab3352d85ad3141d6f1812e3d6b3` |

Render DEV (`srv-dbm8o15g1s2s73cemju0`) suit la branche DEV avec déploiement automatique sur commit. Le dernier déploiement live observé lors du préflight était `dep-dc5e09ec6qcc738nu850` (`8756be9`). Relever à nouveau le déploiement live et la configuration au moment de la livraison. [Service Render DEV](https://dashboard.render.com/static/srv-dbm8o15g1s2s73cemju0)

### Séquence après validation explicite

1. Vérifier la tête DEV et le SHA vert de #297, relancer le préflight, vérifier les empreintes ci-dessus et relever le point de restauration DEV et le déploiement live. En cas de dérive, reprendre la revue avant toute écriture.
2. Après accord pour Supabase DEV, appliquer uniquement `installed-v1.PROPOSAL.sql` au projet DEV. Relever la version enregistrée. Contrôler les nouvelles RPC, leurs ACL et propriétaires, les reçus privés et RLS, la présence des capacités B3 et de `express_installed=1` sur une session Restaurant DEV, et le maintien de Realtime. La proposition ajoute des RPC et une capacité. Le client B3 continue d’utiliser ses contrats historiques.
3. Après accord pour la fusion et le déploiement groupés, fusionner #297 vers DEV et relever le SHA de fusion. Le déploiement automatique suit ce commit. Attendre le statut `live` sur ce SHA et contrôler le cache PWA, la connexion Réception individuelle #295, ainsi que la recherche, les arrivées, l’édition, le déplacement et la libération. Faire la recette Restaurant/Réception avec le laboratoire et des données fictives autorisées.

### Retour arrière DEV

- Pour désactiver le nouveau contrat après validation du retour, réexécuter le préflight et confirmer que la définition de synchronisation est celle de RM-OPS-04. Appliquer `installed-v1.ROLLBACK.sql` sous le même périmètre DEV. Le script retire les RPC et reçus de confirmation RM-OPS-04 et restaure la RPC de synchronisation B3. Il conserve les réservations, affectations et événements déjà enregistrés. Contrôler le retour des capacités B3, la libération, les droits et Realtime. Les écritures métier déjà commises restent à traiter par dossier si nécessaire.
- Si le frontend doit également revenir, utiliser un déploiement DEV du SHA `f2cb517` pour conserver #295. Vérifier le SHA effectivement servi, la connexion Réception et l’auto-déploiement après l’opération. Un retour Render ne modifie pas le schéma PostgreSQL.

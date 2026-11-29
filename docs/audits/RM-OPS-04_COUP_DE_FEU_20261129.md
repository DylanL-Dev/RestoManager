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

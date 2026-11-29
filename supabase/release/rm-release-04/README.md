# RM-RELEASE-04 — Livraison officielle du mode Coup de feu

Préparation uniquement. **Aucun fichier de ce dossier n'est exécuté sans autorisation écrite du propriétaire pour la cible nommée.** La migration PROD, la fusion V3 et la fusion MAIN sont trois autorisations distinctes (AGENTS.md §2).

## Fichiers

| Fichier | Rôle | Écrit en base |
| --- | --- | --- |
| `RM-RELEASE-04.PREFLIGHT.sql` | Contrôle du catalogue PROD avant migration : verdict `GO` ou `NO-GO` | Non (lecture seule) |
| `RM-RELEASE-04.MIGRATION.sql` | Migration consolidée, une seule transaction, **générée** | Oui |
| `RM-RELEASE-04.POSTFLIGHT.sql` | 28 empreintes, droits, RLS : verdict `CONFORME` | Non (lecture seule) |
| `RM-RELEASE-04.ROLLBACK.sql` | Retour arrière non destructif, une seule transaction, **généré** | Oui |

Régénérer après toute modification d'une proposition : `node scripts/prepare-rm-release-04.cjs --write`. `npm test` échoue si les fichiers générés ne sont plus à jour.

## Contenu de la migration (ordre DEV)

| # | Étape | Source | DEV hébergé |
| --- | --- | --- | --- |
| 0 | Prérequis bloquants : RM-012, verrous, placement v3 d'empreinte connue, rôle d'écriture | généré | — |
| 1 | RM-005 : passages alignés sur DEV (groupes de 4 tables, horaires hebdomadaires, #93) | `supabase/migrations/20261113153000_*`, `20261113164500_*` | 13/11 |
| 2 | B2 : moteur v4, libération renforcée, Express v1 | `scripts/prepare-rm-release-03b.cjs`, SHA-256 `c893524e…` (= activation DEV) | `20261128043616` |
| 3 | Adaptation PROD : mise en forme de la garde chambre (espaces uniquement, preuve en transaction) et droit interne `resto_service_writer` sur `install_walkin_group_v4` | généré | — |
| 4 | #292 : garde chambre robuste au NULL | `express-room-conflict-v1.PROPOSAL.sql` | `20261128122725` |
| 5 | B3 : occupants, fusions, permutations | `express-service-v2.PROPOSAL.sql` | `20261128140716` |
| 6 | RM-OPS-04 : clients installés, noms des passages | `installed-v1.PROPOSAL.sql` | `20261129202347` |
| 7 | Postconditions bloquantes | généré | — |

Aucune réservation, affectation ou donnée client n'est modifiée par la migration. Les étapes 1, 2, 4, 5 et 6 sont le texte exact appliqué sur Supabase DEV.

## Procédure PROD (après autorisation écrite)

1. **RM-012-VERIF (#298)** sur PROD : RM-012 doit être actif. Sinon, arrêt : son activation est une décision séparée.
2. **Postflight sur DEV** (`lykoybacslvmhtzftqsf`, lecture seule) : `CONFORME` prouve que le DEV recetté correspond exactement au dépôt.
3. **Sauvegarde PROD** restaurable confirmée par le propriétaire (PITR ou export), heure notée.
4. **Préflight sur PROD** (`tnsrkargogckgtsxipwd`) : `GO` obligatoire. Les lignes `INFO` indiquent ce que la migration va aligner (passages RM-005, garde chambre, droit interne).
5. **Migration** : appliquer `RM-RELEASE-04.MIGRATION.sql` **tel quel**, en un seul appel, en dehors d'un service. Toute erreur annule l'ensemble.
6. **Postflight sur PROD** : `CONFORME` obligatoire, sinon exécuter le retour arrière.
7. Seulement ensuite : PR ciblées V3 puis MAIN avec le paquet frontend (`node scripts/build-rm-release-04-frontend.cjs --out <dossier vide>`), CI verte, sauvegardes `backup/rm-release-04-*-before-AAAAMMJJ`, fusion sur autorisation.

## Activation et désactivation

- **Frontend** : le Coup de feu ne se monte que si la page porte `<meta name="restomanager-coupdefeu" content="on">` **et** si le serveur annonce `express_service=1`. Passer la valeur à `off` le masque sans toucher à la base.
- **Serveur** : `RM-RELEASE-04.ROLLBACK.sql` retire les capacités et ferme toutes les RPC Coup de feu. Le mode complet (`apply_smart_placement_v3`) retrouve son verrou d'origine. Tables, colonnes, journaux, confirmations et réservations sont conservés, et une réinstallation reste possible.
- **Simulation** : absente du paquet PROD, jamais mise en cache (cache `-main`), refusée hors canal `dev`.

## Preuves (bases jetables, aucun réseau)

`tests/postgres/rm-release-04.cjs`, enchaîné par `npm run test:closeout:postgres` dans la CI existante, utilise une base « catalogue PROD du 17/11 » (`tests/postgres/fixtures/prod-20261117/`, copies de MAIN). Il vérifie :

- préflight `GO` ;
- `NO-GO` et refus de la migration sur une définition inconnue ;
- atomicité ;
- migration appliquée deux fois par un administrateur non superutilisateur ;
- postflight conforme ;
- comportements B3 et RM-OPS-04 sur ce catalogue ;
- retour arrière appliqué deux fois sans perte ;
- réinstallation.

`tests/browser/rm-release-04-package.cjs` sert le paquet sous l'origine de production (sans réseau) et vérifie :

- l'absence du Coup de feu sans capacité serveur ou avec l'interrupteur à `off` ;
- le montage avec les deux conditions réunies ;
- l'absence de simulation, de violation CSP, de requête externe et d'erreur de page ;
- deux largeurs d'écran, 390 et 1440 px.

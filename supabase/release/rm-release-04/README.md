# RM-RELEASE-04 — Livraison officielle du mode Coup de feu

Préparation uniquement. **Aucun fichier de ce dossier n'est exécuté sans autorisation écrite du propriétaire pour la cible nommée.** La migration PROD, la fusion V3 et la fusion MAIN sont trois autorisations distinctes (AGENTS.md §2).

## Fichiers

| Fichier | Rôle | Écrit en base |
| --- | --- | --- |
| `CONTROLES-PROPRIETAIRE.md` | Ordre et lecture des contrôles en lecture seule | — |
| `RM-012-VERIF.sql` | Activation RM-012 (copie exacte de #298) | Non |
| `RM-RELEASE-04.PREFLIGHT.sql` | **Généré.** `GO` ou `NO-GO` avant migration : mêmes empreintes que la migration | Non |
| `RM-RELEASE-04.MIGRATION.sql` | **Généré.** Migration consolidée, une seule transaction | Oui |
| `RM-RELEASE-04.POSTFLIGHT.sql` | 29 empreintes, droits, RLS, 5 capacités, comptage des confirmations temporaires : `CONFORME` (PROD après migration ; DEV une fois RM-OPS-05.1 activé) | Non |
| `RM-RELEASE-04.DISABLE.sql` | **Généré.** Désactivation côté serveur du Coup de feu, avec preuve en transaction ; purge ciblée des seules confirmations temporaires | Oui |
| `RM-RELEASE-04.RESTORE.sql` | **Généré.** Restauration complète des objets préexistants (PROD uniquement), non destructive | Oui |

Régénérer après toute modification d'une proposition : `node scripts/prepare-rm-release-04.cjs --write`. `npm test` et la CI échouent si un fichier généré n'est plus à jour.

## Contenu de la migration (ordre DEV)

| # | Étape | Source | DEV hébergé |
| --- | --- | --- | --- |
| 0 | **Préalables bloquants, avant toute modification.** RM-012, verrous, rôle d'écriture, et **empreinte connue** des 7 fonctions modifiées ou appelées (placement v3, synchronisation, `confirm_reservation`, 4 fonctions RM-005 de passage). Toute définition inconnue arrête tout | généré | — |
| 1 | B2 : moteur v4, libération renforcée, Express v1 | `scripts/prepare-rm-release-03b.cjs`, SHA-256 `c893524e…` (= activation DEV) | `20261128043616` |
| 2 | Adaptation PROD : mise en forme de la garde chambre (espaces uniquement, preuve en transaction) et droit interne tracé sur `install_walkin_group_v4` (seulement s'il manque) | généré | — |
| 3 | #292 : garde chambre robuste au NULL et limitée à l'établissement | `express-room-conflict-v1.PROPOSAL.sql` | `20261128122725` |
| 4 | B3 : occupants, fusions, permutations | `express-service-v2.PROPOSAL.sql` | `20261128140716` |
| 5 | RM-OPS-04 : clients installés, noms des passages | `installed-v1.PROPOSAL.sql` | `20261129202347` |
| 6 | RM-OPS-05.1 (#307) : contrat versionné `express_placement_v3`, capacité `express_operations`, confirmations liées au plan (60 s) | `rm-ops-05.1/placement-v3.PROPOSAL.sql` | activation DEV distincte, non tracée au 03/12 |
| 7 | Postconditions bloquantes (dont RLS forcée et fermeture anonyme de RM-OPS-05.1) | généré | — |

Aucune réservation, affectation, table, colonne, politique ni donnée client préexistante n'est modifiée. Seuls **4 objets préexistants** changent : `apply_smart_placement_v3`, `service_sync_state_v1`, `private.confirm_reservation`, et le droit interne sur `install_walkin_group_v4` (seulement s'il manque).

### Passages RM-005 : réconciliation avec l'archive #121

La PROD a reçu le 14/11 les phases RM-005 A, B et C (planning hebdomadaire, horaires serveur, **groupes de quatre tables**, nom extérieur) en versions PROD ciblées. Leur rejeu exact sur base jetable, à partir des scripts et des définitions PROD archivés, donne des fonctions de passage **identiques à DEV** (`install_walkin_group_v4` : à l'indentation près). La migration **ne remplace donc aucune fonction RM-005** : elle vérifie leur empreinte, PROD ou DEV, et s'arrête si elle est inconnue. Le constat « limité à 3 tables » du 29/11 venait d'une reconstruction incomplète et est retiré.

## Retour arrière : deux niveaux distincts

| | `DISABLE` (désactivation) | `RESTORE` (restauration complète) |
| --- | --- | --- |
| Capacités Coup de feu (dont `express_operations`), toutes les entrées `express_*` | retirées, fermées **côté serveur**, preuve en transaction | retirées, fermées **côté serveur**, preuve en transaction |
| `apply_smart_placement_v3`, `service_sync_state_v1` | rétablies, avec empreinte PROD vérifiée | rétablies, avec empreinte PROD vérifiée |
| `private.confirm_reservation` | **#292 conservé** (correctif de sécurité) | **définition PROD d'origine**, empreinte vérifiée : réintroduit les défauts NULL et le contrôle de chambre non limité à l'établissement |
| Droit interne sur `install_walkin_group_v4` | conservé | retiré s'il a été ajouté par la migration (marqueur) |
| Objets créés par le lot | conservés, fermés | conservés, fermés |
| Réservations, affectations, journaux, audits | conservés, contenu inchangé | conservés, contenu inchangé |
| Confirmations temporaires (05.1, RM-OPS-04, B3 : nom client, chambre) | **purgées** | **purgées** |
| Refus sur dérive | — | oui : toute définition inconnue arrête la restauration |

**Interrupteur de page et serveur.** L'interrupteur `restomanager-coupdefeu` masque seulement l'écran Coup de feu. Dès que le serveur annonce `express_operations`, l'installation et la permutation classiques passent aussi par `express_placement_v3`. La seule désactivation officielle est donc `DISABLE` (ou `RESTORE`), côté serveur ; un navigateur ancien ou un appel direct est alors refusé (testé).

**Confirmations temporaires.** Une confirmation expirée est refusée sans écriture. Une confirmation abandonnée reste stockée (une ligne au plus par membre et par établissement, schéma privé, RLS forcée) jusqu'à la prochaine action de ce membre, qui l'écrase ou la supprime. Le postflight en donne le nombre, sans en lire le contenu.

Recommandation : `DISABLE` en cas d'incident fonctionnel. `RESTORE` uniquement si l'on doit revenir exactement au catalogue PROD d'avant le lot.

## Procédure PROD (après autorisation écrite)

1. Contrôles en lecture seule de `CONTROLES-PROPRIETAIRE.md` : RM-012 en PROD, postflight sur DEV (`CONFORME`), préflight sur PROD (`GO`).
2. **Sauvegarde PROD** restaurable confirmée par le propriétaire, heure notée.
3. **Migration** : appliquer `RM-RELEASE-04.MIGRATION.sql` tel quel, en un seul appel, en dehors d'un service.
4. **Postflight PROD** : `CONFORME` obligatoire, sinon `DISABLE`.
5. Seulement ensuite : PR ciblées V3 puis MAIN avec le paquet frontend (`node scripts/build-rm-release-04-frontend.cjs --out <dossier vide>`), CI et `release-guard` verts, sauvegardes `backup/rm-release-04-*-before-AAAAMMJJ`, fusion sur autorisation.

## Activation frontend

Le Coup de feu ne se monte que si la page porte `<meta name="restomanager-coupdefeu" content="on">` **et** si le serveur annonce `express_service=1`. La simulation est absente du paquet, jamais mise en cache (cache `-main`) et refusée hors canal `dev`.

## Preuves (bases jetables, aucun réseau)

- `tests/postgres/rm-release-04.cjs` (CI `closeout`, PostgreSQL 17) utilise une base « catalogue PROD du 17/11 + fonctions de passage des phases A/B/C » (`tests/postgres/fixtures/prod-20261117/`). Il vérifie :
  - préflight `GO` ;
  - `NO-GO` et refus **sans aucun remplacement** sur une définition inconnue (placement v3, passage RM-005, garde de confirmation) ;
  - atomicité ;
  - migration appliquée deux fois ;
  - comportements B3 (groupes de 4 tables), RM-OPS-04 et RM-OPS-05.1 (modules DEV) ;
  - confirmation RM-OPS-05.1 expirée refusée sans écriture, une ligne au plus par membre ;
  - `DISABLE` deux fois : capacités retirées, appel direct refusé, confirmations purgées, réservations et historique identiques (contenu compris) ;
  - `RESTORE` deux fois, avec 100 % des fonctions préexistantes identiques à PROD (corps, droits, propriétaire, commentaire) ;
  - refus de restauration sur dérive ;
  - réinstallation.
- `.github/workflows/rm-release-04-package.yml` :
  - construit le paquet ;
  - vérifie que `release-guard` et les fichiers de routage PROD sont ceux de MAIN ;
  - rejoue `release-guard` sur le paquet ;
  - exécute `tests/browser/rm-release-04-package.cjs`, soit 8 parcours d'activation, dont 3 de routage selon `express_operations` (interrupteur éteint, capacité absente, serveur désactivé), et un parcours PWA réel (installation, cache `-main` unique, simulation absente, coquille hors ligne).

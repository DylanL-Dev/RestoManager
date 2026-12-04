# RM-RELEASE-04 — Préparation de la livraison officielle du mode Coup de feu

- **Ticket :** [#299](https://github.com/DylanL-Dev/RestoManager/issues/299) — agent `claude` — base DEV `ee6629a` (RM-OPS-04.1 incluse).
- **Périmètre :** préparation uniquement. Aucune fusion, aucune publication, aucune migration, aucun accès Supabase DEV ou PROD, aucune modification de MAIN ou V3. Aucun fichier applicatif DEV modifié : les fichiers réservés par Codex (#296) sont intacts.

## 1. Livrables

| Livrable | Emplacement |
| --- | --- |
| Migration consolidée (générée) | `supabase/release/rm-release-04/RM-RELEASE-04.MIGRATION.sql` |
| Retour arrière non destructif (généré) | `supabase/release/rm-release-04/RM-RELEASE-04.ROLLBACK.sql` |
| Préflight PROD, lecture seule | `supabase/release/rm-release-04/RM-RELEASE-04.PREFLIGHT.sql` |
| Postflight PROD ou DEV, lecture seule | `supabase/release/rm-release-04/RM-RELEASE-04.POSTFLIGHT.sql` |
| Procédure | `supabase/release/rm-release-04/README.md` |
| Générateur SQL | `scripts/prepare-rm-release-04.cjs` (`--write`, `--check`) |
| Générateur du paquet V3/MAIN | `scripts/build-rm-release-04-frontend.cjs` + `scripts/rm-release-04/rm-release-04-production.test.cjs` |
| Preuves | `tests/postgres/rm-release-04.cjs`, `tests/browser/rm-release-04-package.cjs`, `tests/rm-release-04-release.test.cjs` |

## 2. Provenance du SQL

- Les propositions B2, #292, B3 et RM-OPS-04 ont été figées **avant** leur application sur Supabase DEV (historique Git comparé aux horaires hébergés).
- Le SQL B2 régénéré a la SHA-256 `c893524e…66b3`, identique à l'activation DEV consignée dans `RM-RELEASE-03B2_ACTIVATION_COUP_DE_FEU_20261128.md`.
- **Équivalence de catalogue.** La chaîne DEV a été rejouée sur base jetable, puis comparée à la migration consolidée appliquée sur une base « catalogue PROD du 17/11 ». Les 28 fonctions créées ou modifiées sont identiques sur trois points : corps, `SECURITY DEFINER` et `search_path`. Les 57 éléments de relation (tables, colonnes, politiques RLS, triggers, droits) sont identiques, et aucun n'est retiré. Seule différence : les droits de `install_walkin_group_v4`, voulus (§3).

## 3. Écarts PROD découverts, et leur traitement

| Écart | Conséquence sans traitement | Traitement |
| --- | --- | --- |
| Garde chambre RM-005 écrite sur plusieurs lignes en PROD (correctif MAIN `20261111221500`), sur une seule ligne sur DEV | Le correctif #292 refuse de s'appliquer (protection voulue) | Normalisation des espaces uniquement, avec preuve en transaction (comparaison sans espaces) ; sans effet sur DEV |
| La PROD a le même défaut NULL que #292 a corrigé sur DEV | Contrôle de chambre contournable dans un cas limite | Corrigé par l'étape #292 de la migration |
| ~~Fonctions de passage limitées à 3 tables~~ **Constat retiré le 30/11 (§7)** | — | Reconstruction incomplète. La PROD a reçu les phases RM-005 A/B/C le 14/11 et ses fonctions de passage ont déjà la logique DEV. La migration ne les remplace plus |
| `install_walkin_group_v4` réservé à `authenticated` | B3 en échec si `resto_service_writer` n'hérite pas de `authenticated` | Droit interne explicite, seulement s'il manque. D'après `20261109210500`, la PROD a cette appartenance : le préflight l'indique et le droit est alors sans effet |
| Retours arrière DEV RM-OPS-04 et B3 destructifs (`drop`, `delete`) | Contraire à AGENTS.md §2 en PROD | Remplacés par `DISABLE` et `RESTORE`, non destructifs (§7) |

## 4. Activation frontend en production

- **Montage :** interrupteur de page `restomanager-coupdefeu=on` **et** capacité serveur `express_service=1`. Le nom d'hôte n'est plus utilisé.
- **Écritures :** même double condition, au lieu de la garde réservée à la simulation DEV.
- **Simulation :** fichier non livré ; jamais mise en cache, car le nom de cache se termine par `-main` ; refusée hors canal `dev`.
- **Conservé de MAIN :** CSP PROD, `restomanager-env.js`, connexion, pont Supabase, portail.
- **Versions figées dans les tests de MAIN :** mises à jour comme à chaque livraison, par nom de fichier exact. Manifeste `RMRELEASE04_RELEASE_MANIFEST` généré : un seul fichier protégé change (`service-v3-screens.js`), aucun actif promu n'est modifié.

## 5. Tests exécutés (résultats réels)

| Test | Environnement | Résultat |
| --- | --- | --- |
| `tests/postgres/rm-release-04.cjs` | PostgreSQL 16 local jetable, sans réseau | 12/12 PASS (33 s) |
| `tests/postgres/rm012.cjs` complet (chaîne CI) | idem | PASS (100 s) |
| `tests/postgres/rm-ops-quick-release.cjs` (chaîne DEV existante) | idem | 16/16 PASS |
| `tests/browser/rm-release-04-package.cjs` | Chromium, paquet servi sous `https://dylanl-dev.github.io`, Supabase fictif | 5/5 PASS (390 et 1440 px) |
| Suite unitaire de MAIN sur le paquet + `check-syntax` | Node 22 | 253/253, syntaxe 198/198 |
| `npm test` DEV | Node 22 | 504/506 : 2 échecs préexistants dus au module `qrcode-generator` absent de la session (réseau coupé), verts en CI |
| `tests/rm-release-04-release.test.cjs` | Node 22 | 4/4 |

**Non vérifié.** La CI n'utilise pas PostgreSQL 16 mais PostgreSQL 17 : ses résultats sur la PR font foi. Aucune exécution sur Supabase. Pas de recette sur deux appareils réels. Pas de service worker réel dans le test navigateur (bloqué, invariants couverts par les tests unitaires). Les fonctions de passage réelles de la PROD restent inconnues tant que le préflight n'a pas été exécuté.

## 6. Décisions attendues du propriétaire

1. Valider l'inclusion des passages RM-005 alignés sur DEV (groupes de 4 tables, horaires hebdomadaires, #93). Sans eux, les fusions de 4 tables du Coup de feu échouent en PROD.
2. Exécuter #298 (RM-012), puis le postflight sur DEV et le préflight sur PROD, tous en lecture seule.
3. Autoriser séparément : migration PROD, PR V3, PR MAIN.

## 7. Mise à jour du 30/11/2026, après contrôle ChatGPT et décision du propriétaire

**Réconciliation avec l'archive #121.**
- Les phases RM-005 A, B et C ont été appliquées en PROD le 14/11, la phase C couvrant les quatre tables, les fusions et le nom extérieur.
- Je les ai rejouées sur une base jetable à partir des scripts et des définitions PROD archivés (`release/rm005-main-preflight-20261113` @ `1656075`). Les 6 empreintes PROD d'avant la phase B sont reproduites à l'identique.
- Résultat : `private.install_walkin_v3` et `install_walkin_group_v3` sont identiques à DEV, `install_walkin_group_v4` l'est à l'indentation près. Les fonctions déjà présentes dans l'instantané du 17/11 sont identiques après ce rejeu.
- **La PROD gère déjà les groupes de 4 tables.** Mon constat du 29/11 venait d'une base de test qui ne contenait que le correctif MAIN `20261111221500` : il est retiré.
- Conséquences :
  - L'étape qui réappliquait `20261113153000` est **supprimée**. Elle aurait copié des fonctions DEV en bloc, contrairement à la politique RM-005 PROD, et **créé** `reception_update_reservation_with_table_v1`, volontairement absente de PROD.
  - La base de test « PROD » inclut désormais ces fonctions (`tests/postgres/fixtures/prod-20261117/rm005-phase-abc-walkins-20261114.sql`, provenance en tête de fichier).
  - B3 (groupes de 4 tables) et RM-OPS-04 passent sur ces fonctions PROD.

**Refus des définitions inconnues avant tout remplacement.** Le préflight, désormais généré, et la migration partagent une table unique d'empreintes autorisées pour les 7 fonctions modifiées ou appelées. Toute autre définition donne `NO-GO` et l'arrêt de la migration **avant la première instruction de modification**. C'est prouvé pour le placement v3, `install_walkin_group_v4` et `confirm_reservation`, avec un catalogue préexistant strictement inchangé.

**Portée du retour arrière.**
- `DISABLE` désactive le Coup de feu et conserve le correctif #292.
- `RESTORE` remet exactement les 4 objets préexistants modifiés dans leur définition PROD (100 % du catalogue préexistant identique : corps, droits, propriétaire, commentaire). Il réintroduit donc les défauts corrigés par #292, refuse toute dérive et ne supprime rien.

**CI.** Le nouveau workflow `rm-release-04-package.yml` exécute plusieurs vérifications :
- il construit le paquet ;
- il vérifie que `release-guard` et le routage PROD sont identiques à MAIN, puis rejoue `release-guard` sur le paquet (contre-épreuve : échec si le paquet vise DEV) ;
- il exécute 6 parcours navigateur, dont un contrôle PWA réel : un seul cache `-main` de 102 ressources, simulation absente, coquille servie hors ligne, aucune requête externe, y compris celles du service worker.

**Contrôles propriétaire.** `supabase/release/rm-release-04/CONTROLES-PROPRIETAIRE.md` donne l'ordre d'exécution et le résultat attendu des trois contrôles : RM-012 (copie exacte de #298), postflight DEV et préflight PROD.

## 8. Écart `confirm_reservation` : origine et correction (30/11/2026, soir)

**Données.** Définitions réelles DEV et PROD lues en lecture seule par ChatGPT avec l'autorisation du propriétaire. Elles sont conservées comme références de test dans `tests/postgres/fixtures/hosted-20261130/`. Les empreintes `md5(prosrc)` et `md5(pg_get_functiondef)` sont recalculées et identiques : DEV `17452a7f` / `b578d10e`, PROD `6d2361e6` / `43931c27`.

**Origine (vérifiée).** La migration RM-015 `20261118190351_rm015_secure_public_booking.sql` (DEV et PROD, 18/11) rend `table_holds.held_by` nullable pour les verrous web publics. Elle réécrit aussi, dans toutes les fonctions, `held_by<>` en `held_by IS DISTINCT FROM`. C'est la seule différence entre le relevé PROD du 17/11 et la PROD réelle. Les anciennes empreintes du lot étaient les textes réels avec `<>` :

| Ancienne | Réelle | État |
|---|---|---|
| `9ff8d7a9` | `6d2361e6` | PROD |
| `6fb2fa95` | `ee21d444` | DEV avant #292 |
| `2663cde9` | `17452a7f` | DEV après #292 |

Aucune autre migration après le 17/11 ne modifie cette fonction : la réécriture `auth.uid()` de `20261119085721` ne vise que les fonctions `rm015_*`.

**Chaîne prouvée octet pour octet :**
1. PROD réelle + mise en forme de la garde = `ee21d444`.
2. Puis #292 = `17452a7f`, soit la DEV réelle.
3. L'inverse redonne `6d2361e6`.

**Compatibilité RM-015.**
- Le lot ne contient aucune comparaison `held_by<>`. Ses contrôles de verrou bloquent tout verrou actif, y compris un verrou web dont `held_by` est `NULL`.
- `rm012_sync_api` (capacité `public_booking`) et `ranked_booking_sets` ne sont pas remplacées. `service_sync_state_v1` ajoute ses capacités par `jsonb_set`.

**Adaptation.**
- Empreintes réelles dans le générateur, puis préflight, migration et restauration régénérés. `DISABLE` est inchangé.
- Postflight épinglé sur `17452a7f`.
- La base PROD reconstituée rejoue les deux blocs `held_by` extraits à l'identique de la migration RM-015.
- Le test exige l'égalité exacte des définitions à chaque étape :
  - base = PROD réelle ;
  - après migration et après désactivation = DEV réelle ;
  - après restauration = PROD réelle.

**Comportement mesuré** (8 cas, transactions annulées) :

| Cas | PROD actuelle | Après lot |
|---|---|---|
| Chambre occupée, même établissement | Conflit | Conflit |
| Chambre libre | Acceptée | Acceptée |
| Chambre occupée dans un autre établissement | Acceptée (RLS forcée) | Acceptée (filtre explicite #292) |
| 2e occupant confirmé (`fb_admin`) | Accepté | Accepté |
| 2e occupant demandé par la réception | Conflit | Conflit |
| Marqueur 2e occupant sans confirmation (`fb_admin`) | **Acceptée — défaut** | Conflit |
| Notes `NULL` (`fb_admin`) | **Acceptée — défaut** | Conflit |
| Verrou web RM-015 (`held_by` NULL) | Conflit de table | Conflit de table |

En PROD actuelle, la logique `NULL` de la garde laisse un `fb_admin` réserver une chambre déjà occupée sur le même créneau. #292 corrige ce défaut ; la désactivation le conserve, la restauration complète le réintroduit volontairement (retour exact).

## 9. Intégration de RM-OPS-05 / 05.1 (#307) — 03/12/2026

**Décisions du propriétaire (03/12) :**
- inclure le correctif de disponibilité après minuit ;
- purger les seules confirmations temporaires à la désactivation ;
- garantir et tester une désactivation effective côté serveur.

**SQL.**
- Étape 6 de la migration : `rm-ops-05.1/placement-v3.PROPOSAL.sql`, texte inchangé pour rester identique à DEV.
- Nouvelle empreinte « lot » de `service_sync_state_v1` : `e40689a8`.
- Le préflight PROD contrôle toujours 7 empreintes et signale en plus l'absence attendue de `express_placement_v3` et de sa table.
- Postconditions : RLS forcée et fermeture anonyme de la table et du contrat.

**Désactivation.**
- Une étape 1 dérivée du retour arrière DEV remplace les `drop` par une fermeture des droits.
- Les trois tables de confirmations temporaires sont purgées : RM-OPS-05.1, RM-OPS-04 et B3.
- Un bloc de preuve en fin de transaction refuse de valider si une capacité Coup de feu est encore annoncée, si une entrée `express_*` reste exécutable par `anon`, `authenticated` ou `service_role`, ou si une confirmation subsiste.
- `RESTORE` porte la même preuve.

**Postflight.** 29 empreintes, droits, 6 tables avec RLS forcée, 5 capacités. Les confirmations temporaires sont comptées sans lire leur contenu.

**Confirmations expirées et minimisation (vérifié).**
- Une confirmation expirée est refusée sans aucune écriture.
- Une confirmation abandonnée reste stockée jusqu'à la prochaine action du même membre : au plus une ligne par membre et par établissement, en schéma privé, sous RLS forcée, sans accès client. La prochaine demande l'écrase, l'utilisation la supprime.
- **Recommandation DEV**, hors de ce lot pour ne pas faire diverger PROD et DEV : purger les lignes expirées à chaque appel. Elle relève du pilote #307.

**Interrupteur de page.** Les chemins classiques d'installation et de permutation suivent la capacité serveur `express_operations`, quel que soit l'interrupteur (vérifié dans le navigateur). La désactivation officielle est donc côté serveur. Côté base, un appel direct est refusé après `DISABLE` (vérifié).

**Paquet.**
- La version du module Express est lue depuis DEV (une seule occurrence exigée) au lieu d'être écrite en dur.
- `service-v3-table-pressure.js` est livré depuis DEV.
- La simulation reste exclue : 404, jamais en cache.

## 10. Intégration du correctif #308 et finalisation du paquet (04/12/2026)

**Source.** #308 (`507d7e3`, fusionnée en `1c05f84`, migration DEV `20261203184800`). Une réservation sans table reçoit jusqu'à deux propositions, puis est affectée et installée dans une seule transaction (`express_first_seat_v1`, capacité `express_first_seat`).

**SQL.**
- Étape 7 de la migration, texte DEV inchangé.
- Empreinte « lot » de `service_sync_state_v1` : `356a9087`. Empreintes du contrat : public `e0375cb1`, privé `570328d7`.
- Postconditions : propriétaire `resto_service_writer` (SECURITY DEFINER, ni superutilisateur ni contournement RLS), contrat fermé à `anon` et `service_role`.
- Préflight PROD : absence attendue du contrat signalée ; toujours 7 empreintes PROD.

**Retour arrière.**
- `DISABLE` commence par une étape dérivée du retour arrière DEV de #308 : fermeture des droits au lieu du `drop`.
- Son contrôle préalable accepte toutes les projections connues (PROD et lot), pour que `DISABLE` reste rejouable.
- La preuve de fin de transaction couvre `express_first_seat`. `RESTORE` en hérite.

**Frontend.**
- Moteur et passerelle identiques à DEV.
- `v3-supabase-booking.js` adapté comme auparavant : la capacité `express_first_seat` n'agit qu'à travers `operations()`, donc avec l'interrupteur et `express_service`.
- Cache `restomanager-shell-2026.12.04-rmrelease04-main`, manifeste du 04/12.
- Le mode complet n'est pas concerné : seule la passerelle du Coup de feu appelle `preview` du moteur (vérifié). Dans le Coup de feu, sans la capacité, une première affectation est refusée (`CAPABILITY_REQUIRED`) sans aucune écriture (testé sur le paquet).

**Candidats V3 et MAIN.** V3 (`144def6`) et MAIN (`8dcf484`) ont le même arbre (`42785682`). Les deux paquets construits sont identiques, au champ `baseMAIN` du manifeste près.


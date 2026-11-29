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
| Fonctions de passage absentes de l'instantané PROD : version réelle inconnue, à 3 tables selon le correctif MAIN | Échec des groupes de 4 tables du Coup de feu (« Sélection de tables invalide ») | Version DEV `20261113153000` incluse : groupes de 4 tables, horaires hebdomadaires, horaires par établissement (#93). Le préflight indique si la PROD l'a déjà |
| `install_walkin_group_v4` réservé à `authenticated` | B3 en échec si `resto_service_writer` n'hérite pas de `authenticated` | Droit interne explicite, seulement s'il manque. D'après `20261109210500`, la PROD a cette appartenance : le préflight l'indique et le droit est alors sans effet |
| Retours arrière DEV RM-OPS-04 et B3 destructifs (`drop`, `delete`) | Contraire à AGENTS.md §2 en PROD | Retour arrière consolidé : `revoke` uniquement, aucune suppression |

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

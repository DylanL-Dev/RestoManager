# RM-RELEASE-04 — Contrôles en lecture seule à exécuter par le propriétaire

Ces trois contrôles ne modifient rien : chaque script s'ouvre par `begin transaction read only;` et se termine par `rollback;`. PostgreSQL refuse donc toute écriture.

- Ils ne lisent aucune donnée client, seulement des noms d'objets, des droits, des compteurs et des empreintes.
- Aucun agent ne les exécute sur Supabase.
- Ils n'autorisent aucune migration.

## Avant de commencer

- Ouvre l'éditeur SQL Supabase du **bon projet**. L'identifiant se lit dans l'URL : DEV = `lykoybacslvmhtzftqsf`, PROD = `tnsrkargogckgtsxipwd`.
- Colle le fichier **en entier**, depuis la branche `claude/rm-release-04-coup-de-feu`, sans le modifier.
- Si l'éditeur signale `cannot execute … in a read-only transaction`, arrête-toi et transmets le message : un script ne doit jamais écrire.
- Transmets ensuite le résultat (capture ou copie). C'est sans risque : aucune ligne client.

## Ordre d'exécution

| # | Projet | Fichier | Résultat attendu | Si le résultat diffère |
| --- | --- | --- | --- | --- |
| 1 | **PROD** `tnsrkargogckgtsxipwd` | `RM-012-VERIF.sql` | Étape 2 : tous les objets à `t`, RLS `t/t`, `anon=f`. Exécuter ensuite les blocs 7 et 8 indiqués dans le fichier | Objets absents : RM-012 non installé. Arrêt de RM-RELEASE-04, décision séparée |
| 2 | **DEV** `lykoybacslvmhtzftqsf` | `RM-012-VERIF.sql` | Même résultat. Il sert de référence pour comparer les empreintes de l'étape 6 | — |
| 3 | **DEV** `lykoybacslvmhtzftqsf` | `RM-RELEASE-04.POSTFLIGHT.sql` | Ligne `9 synthèse` : **CONFORME**, **après** activation de RM-OPS-05.1 sur DEV (autorisation distincte). Avant cette activation, 3 écarts attendus : les deux `express_placement_v3` et `service_sync_state_v1`. C'est la preuve que le DEV recetté correspond exactement au dépôt | Me transmettre les lignes `ÉCART` : écart entre DEV hébergé et dépôt, à analyser avant toute production |
| 4 | **PROD** `tnsrkargogckgtsxipwd` | `RM-RELEASE-04.PREFLIGHT.sql` | Ligne `Z synthèse` : **GO**. Les 7 lignes `B définitions connues` doivent indiquer `PROD attendue` | `NO-GO` : aucune migration. Me transmettre les lignes `ARRÊT`. Une ligne `INCONNUE` signifie une fonction modifiée hors dépôt |

## Lecture du préflight PROD (étape 4)

- **`B définitions connues`** : les 7 fonctions que la migration modifie ou appelle. En PROD, l'état attendu est `PROD attendue` (catalogue PROD du 17/11, plus les fonctions de passage des phases RM-005 A/B/C appliquées le 14/11). `version DEV` ou `déjà modifiée par ce lot` sont acceptés, mais inattendus en PROD : à signaler.
- **`C rôle d'écriture · hérite de authenticated`** : réponse `oui` attendue (indiqué par `20261109210500`). Si `non`, la migration accordera un droit interne tracé, et la restauration complète le retirera.
- **`D objets du lot`** : tous `absent (attendu)`. Une ligne `INFO` signale un lot déjà partiellement présent : à signaler avant toute migration.
- **`E migrations`** : information à me transmettre (nombre et dernière version).

## Ce qui reste interdit après ces contrôles

Un `GO` du préflight est une condition **technique** nécessaire, pas une autorisation. Restent nécessaires, chacun avec une autorisation écrite distincte :
- une sauvegarde PROD restaurable ;
- la migration PROD ;
- la PR V3 ;
- la PR MAIN.

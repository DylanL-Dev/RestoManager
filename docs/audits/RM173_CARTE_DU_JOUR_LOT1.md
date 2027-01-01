# RM-173 — Carte du jour, lot 1, révision 4 : base de données (proposition non appliquée)

- **Base :** DEV `38eddf53e8209ebff03f57ac007361a9be1ab884`.
- **Statut :** proposition hors migrations, testée seulement sur PostgreSQL 17 jetable et données fictives. Rien n'est appliqué, activé ni raccordé.
- **Fichiers :** `supabase/proposals/rm-daily-menu/` (`PROPOSAL`, `EXPORT`, `ROLLBACK`, `IMPORT`, `PURGE`, `RETENTION`, `H0-CHECK`) et `tests/postgres/rm-daily-menu*.cjs`.

## Ce que fait le lot

| Sujet | Règle |
| --- | --- |
| Ordre d'affichage | portail fermé, service désactivé, clôture ou borne passée → rien ; sinon exception du service ; sinon suggestion publiée ; sinon rien |
| Après minuit | un service de la veille encore ouvert compte **seul** jusqu'à sa borne. S'il n'a rien à montrer, aucun encart. Les menus du jour arrivent à la borne. Une veille fermée ou clôturée ne retient rien |
| `validUntil` | prochaine fin de service, avec ou sans contenu, au plus tard minuit à Paris |
| Période | un service n'affiche une suggestion que si sa date est dans la période publiée. Réduire ou retirer efface les références, services terminés compris |
| Aperçu | annonce aussi les services terminés (`ended`), les plats épuisés gardés (`dishStatesKept`) ou perdus (`dishStatesLost`) |
| Rien à publier | motif distinct : `EMPTY` (aucun plat), `CLOSED` (période entièrement fermée : le brouillon reste prêt pour la réouverture), `KEPT` (tout est déjà pris), `ENDED` (tout est terminé) |
| Gestion | `state` : suggestions en ligne sur la période demandée, sans limite cachée, et `planId`/`publishedRev` de chaque service ; `plan` : contenu complet ; `plans` : historique par pages de 50 |
| Borne (D1) | dernière arrivée + `restaurant_hours.duration` (30 à 180 min), heure de Paris. **Estimation**, isolée dans `rm_menu_bound_v1`. `duration` n'est jamais modifiée |
| Révision (D5) | un compteur par date et service, jamais effacé ni reculé ; un compteur par plat (`dishRev`) ; une ancienne requête reçoit `STALE` |
| Identité d'un plat | type + nom + précision (casse et espaces ignorés). Prix ou allergènes modifiés : même plat. Texte modifié : refus `DISH_CHANGED`, l'écran doit créer un plat neuf (`id: null`) et redemander les allergènes |
| Allergènes | `null` (non renseignés) reste distinct de `[]` (aucun déclaré) jusqu'à la lecture publique |
| Publication | aperçu de 10 min à usage unique ; tout changement entre l'aperçu et la confirmation → `STALE`, rien n'est écrit |
| Retrait total | `keepOverrides: false` retire aussi les exceptions des services terminés de la suggestion. Réduire une période garde les exceptions, annoncées dans l'aperçu |
| Identité attendue (R4) | `rm_menu_staff_v1(p_action text, p_payload jsonb, p_expected_actor uuid, p_expected_restaurant uuid)`, seule signature, aucun paramètre facultatif. Les deux valeurs sont comparées à l'identité authentifiée ; elles ne donnent aucun droit. Nulles ou différentes → `CONTEXT` (42501) |
| Réponse (R4) | `{scope: {actorId, restaurantId}, data}` ; `scope` vient du serveur, l'écran le vérifie avant de lire `data` |
| Recherche d'un envoi (R4) | `lookup` `{operation}` : `done` avec le résultat, ou `none`. Lecture seule, même personne et même établissement. `none` vaut à cet instant |
| Audit | ajout seul ; auteur, action, dates, révisions ; aucun nom de plat |

## Droits

| Rôle (sans connexion, sans héritage, soumis à la RLS) | Possède | Peut |
| --- | --- | --- |
| `rm_menu_owner` | tables, séquence, fonctions internes | rien à l'exécution |
| `rm_menu_writer` | `rm_menu_staff_v1` | tables du menu de l'établissement du Responsable connecté |
| `rm_menu_reader` | `rm_menu_public_v1` | lecture, établissements au portail activé avec lien |
| `rm_menu_limiter` | `rm_menu_rate_v1` | ses deux tables d'appels |
| `rm_menu_runtime` (identité B) | rien | **rien** |

Seul `authenticated` peut exécuter `rm_menu_staff_v1`, qui exige ensuite un Responsable (`fb_admin`) actif. La lecture publique et la limite d'appels ne sont exécutables par **personne**, `service_role` compris.

Ajouts sur l'existant : lecture de 8 colonnes (`restaurant_hours`, `service_closures`, `rm015_settings`), 6 politiques `SELECT` réservées aux rôles du menu, exécution de `private.staff_restaurant()` et `private.current_staff_role()` par `rm_menu_writer`. Aucune fonction, table, politique ou déclencheur existant n'est modifié.

**Appartenances exactes, contrôlées à la pose et par les tests :** cinq lignes, une par rôle ; membre `postgres`, donnée par le superutilisateur d'amorçage, `ADMIN` seul, sans `INHERIT` ni `SET`. Aucune appartenance sortante. Aucun rôle applicatif n'est membre, même indirectement.

**Ce n'est pas une exclusivité absolue.** `postgres` est un administrateur de confiance : il peut se redonner ces rôles, comme le font l'export et le retrait le temps d'une transaction. Point accepté pour le local seulement.

**À confirmer en H0**, avec `H0-CHECK` (lecture seule) : seuls `authenticator` et les administrateurs peuvent devenir `authenticated`, et `authenticated` n'a aucune connexion directe. Une personne ayant un accès SQL direct pourrait sinon se présenter comme un Responsable.

## Delta R2 → R4 : compte réaffecté pendant que l'écran est ouvert

R3 verrouillait la ligne de profil et demandait pour cela deux droits sur `staff_profiles`. **R3 est abandonnée, jamais installée.** R4 n'ajoute aucun droit, aucune politique et aucun verrou sur les profils ; la pose échoue s'il en existe un, ou si une autre signature de `rm_menu_staff_v1` existe.

**Défaut de R2, reproduit** : un Responsable passé de A à B lisait et modifiait B sous l'écran de A.

Ordre de chaque appel :

1. l'établissement et la personne viennent du jeton et du profil actif. Ces valeurs **capturées**, qui servent ensuite au verrou et aux cibles, sont elles-mêmes comparées aux valeurs attendues (absentes → `FORBIDDEN`, différentes → `CONTEXT`) ;
2. verrou du menu de cet établissement (sauf lectures `state`, `plan`, `plans`), puis identité relue et comparée ;
3. travail dans `private.rm_menu_run_v1`, sans droit propre : toutes les cibles sont l'établissement de l'étape 1, et la RLS exige que ce soit encore celui du compte ;
4. identité relue et comparée avant la réponse, renvoi d'une opération déjà faite compris. Un écart annule tout.

**Corrigé en C3** : l'étape 1 relisait l'identité au lieu de comparer celle qui avait été capturée. Un compte passé de B à A entre ces deux lectures obtenait une réponse portant B sous un écran de A (reproduit ; l'écran C2 l'aurait refusée, la RLS cachait les plats de B). Le test « Premier intervalle » arrête réellement l'appel entre les deux lectures grâce à un instrument posé puis retiré par le banc.

**Ce qui n'est pas promis** : la révocation n'est pas atomique. Une réaffectation validée après l'étape 4 et avant le `COMMIT` n'est ni attendue ni bloquée ; l'appel aboutit, mais chez A seulement. Le test « Limite assumée » le montre. Coordonner la réaffectation elle-même est un sujet distinct.

Objets ajoutés à R2, tous retirés par `ROLLBACK` : `private.rm_menu_scope_v1`, `private.rm_menu_run_v1`, exécutables par `rm_menu_writer` seul. `EXPORT`, `IMPORT`, `PURGE`, `RETENTION` et `H0-CHECK` sont inchangés : ni table, ni rôle, ni appartenance ne change.

## Écarts par rapport au plan V2

1. `auth.uid()` est remplacé par la lecture directe du jeton : sur un projet hébergé, `postgres` ne peut pas donner l'accès au schéma `auth` à un nouveau rôle.
2. Propriétaire dédié (`rm_menu_owner`) au lieu de `postgres`.
3. Quatre tables ajoutées : `rm_menu_retired` (identifiants purgés) et, comme en R1, `rm_menu_dishes` (identité), `rm_menu_generations` et `rm_menu_dish_states` (révisions qui survivent au contenu).
4. Aucune clé étrangère vers `public.restaurants` : elle modifierait la suppression d'un établissement. Conséquence : un identifiant d'établissement ne doit **jamais être réutilisé**. `PURGE` efface le menu d'un établissement supprimé et interdit définitivement son identifiant au menu.

## Tests

```bash
node tests/postgres/rm-daily-menu.cjs
```

```bash
node tests/postgres/rm-daily-menu-auth.cjs
```

La première suite accepte `RM_MENU_PART=1/4` à `4/4` pour tourner en parallèle ; toutes les parts sont nécessaires.

## Ce qui bloque toujours l'activation

- **G-ID** : aucun moyen de connexion validé pour l'identité B ; aucun repli sur `service_role`.
- **G-IP** : l'adresse transmise par l'hébergeur n'est pas prouvée.
- **G-CHARGE** : aucun seuil choisi ; la fonction l'exige en paramètre.
- **H0** : contrôle des accès sur la base réelle, non fait.
- Écran Gestion, page client, cache et durée de rafraîchissement (D2) : lots suivants.
- Durée de conservation : à décider. `RETENTION` est prête et refuse moins de 90 jours.
- `PURGE` à relire et à rendre obligatoire après toute suppression d'établissement.

## Pour le futur lot Gestion

- Plat remplacé : redemander les allergènes et repartir de « disponible ». Ne jamais recopier en silence les anciennes valeurs ; le serveur refuse déjà l'ancien identifiant.
- Période entièrement fermée : proposer « brouillon prêt pour la réouverture », ne pas publier un menu vide.

## Retrait, reprise, purge

1. `EXPORT` donne deux lignes : le contenu (identifiants du personnel, **non public**) et son empreinte. **Conserver l'empreinte ailleurs que le fichier.** Elle se vérifie hors de la base avec `sha256sum`, sans saut de ligne final.
2. `set rm_menu.export_sha256='…'` puis `ROLLBACK`. Sans l'empreinte exacte, le retrait est refusé dès qu'une ligne existe. Aucun `CASCADE`.
3. `IMPORT` : contenu et empreinte passent en paramètres liés, jamais dans le texte SQL ni dans un réglage. L'empreinte est comparée avant toute lecture du contenu. Refus si le serveur journaliserait les paramètres, si une table n'est pas vide ou si le résultat diffère d'un octet. Les erreurs ne citent aucun contenu.
4. `PURGE` et `RETENTION` exigent l'empreinte d'un export fait juste avant.

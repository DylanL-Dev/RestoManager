# RM-RELEASE-05-EMPLOYEE-SERVER — socle serveur profils employés, droits par rang, PIN (17/12/2026)

**État : PROPOSITION DÉSACTIVÉE — ne pas activer.** Aucune base hébergée touchée, aucune migration ajoutée dans `supabase/migrations`.

## Fichiers (tous nouveaux)

| Fichier | Rôle |
| --- | --- |
| `supabase/proposals/rm-release-05-employee/employee-server-v1.PROPOSAL.sql` | Tables privées, fonctions serveur, façades RPC |
| `supabase/proposals/rm-release-05-employee/employee-server-v1.ROLLBACK.sql` | Retour arrière limité au module (rangs, réservations, comptes intacts) |
| `tests/postgres/rm-release-05-employee-server.cjs` | 17 scénarios sur cluster PostgreSQL jetable, données fictives |

Aucun fichier de #349, #350, des écrans, du cache (`sw.js`), de `package.json`, de `docs/RELEASE_TRACKER.md` ni des workflows n'est modifié. L'entrée du registre sera ajoutée quand #350 aura libéré `docs/RELEASE_TRACKER.md`.

## Modèle

- **Auth Supabase reste la seule authentification.** Toutes les fonctions exigent `auth.uid()` d'un compte `fb_admin` actif de l'établissement. Une session employé (PIN) ne fait que **restreindre** ce compte : elle est liée au compte Auth (poste), à l'établissement et au service ; un jeton utilisé depuis un autre compte ou établissement est refusé.
- **Réception hôtel** : compte `reception` refusé par le module (42501), ses droits et RPC existants ne sont pas modifiés.
- **Le serveur décide** établissement (`staff_restaurant()`), rôle (profil), rang (affectation + rangs persistés), service (heure de Paris), expiration et capacités. Le client ne transmet que l'identifiant de profil, le PIN puis le jeton.
- **Rangs réutilisés sans doublon** : nom, couleur et tables sont lus dans `public.live_floor_service_ranks` (RM-LIVEFLOOR-05) ; seule l'affectation `employé → rank_id` par service est stockée (`private.employee_rank_assignments`). Un rang supprimé du service ⇒ repli automatique.
- **Service après minuit** : 00:00–04:59 ⇒ dîner de la veille ; bascule déjeuner/dîner = `dinner_start − 1 h` (repli 16:00 si horaires absents/incohérents). Expiration de session = min(8 h, fin du service).

| Rôle | Portée | Capacités |
| --- | --- | --- |
| Responsable (`manager`) | `all` | portefeuille du service, administration des profils/rangs, accompagner, installer, passage, disposition |
| Accueil restaurant (`host`) | `all` | accompagner, installer, passage ; ni administration ni disposition |
| Serveur (`server`) avec rang | `mine` | dossiers et propositions de son rang uniquement ; ni passage, ni administration, ni disposition |
| Serveur sans rang (repli) | aucune | aucune donnée, aucune action |
| Réception hôtel | — | droits existants inchangés (hors module) |

## PIN

- 4 chiffres, codes triviaux refusés (`1111`, suites). Haché **bcrypt** (`extensions.crypt`, coût 10) dans `private.employee_profiles`, aucun droit `anon`/`authenticated` sur les tables privées.
- Vérification uniquement côté serveur ; échec ⇒ toujours `{"ok":false,"code":"denied"}` (PIN faux, profil inconnu/révoqué/verrouillé/autre établissement, format invalide, limite atteinte), coût bcrypt identique si profil inconnu. Pas d'exception pour un PIN faux (sinon le compteur serait annulé avec la transaction).
- Essais atomiques : verrou de ligne sur le profil + upsert verrouillé du compteur de poste. 5 échecs ⇒ profil verrouillé 15 min ; 10 échecs / 15 min par poste (compte Auth), tous profils confondus.
- Jeton : 256 bits aléatoires, remis une seule fois, stocké en SHA-256 ; révoqué à la fermeture, à la révocation du profil, au changement de rôle ou de code, à l'ouverture d'une nouvelle session du même employé sur le même poste, à la désactivation du compte Auth.
- Toutes les fonctions publiques sont `VOLATILE` : PostgREST refuse l'appel `GET`, PIN et jeton ne peuvent pas passer par une URL. Aucun message d'erreur ne contient le PIN ni le jeton. Côté client (#350) : jeton en mémoire uniquement, jamais en stockage navigateur.

## Contrat de réponse pour #350

`employee_open_session_v1(p_employee uuid, p_pin text)` (POST) :

```js
{ ok: false, code: 'denied' }                       // tout échec PIN, générique
{ ok: true, session: { token, expiresAt }, rights }  // token : en mémoire seulement
// rights (= employee_rights_v1(p_token)), compatible readServerRights() :
{ contract: 'rm-employee-rights/1', employeeId, displayName, role, roleLabel,
  rank: { id, name, color } | null, scopes: ['mine'] | ['all'] | [], defaultScope,
  can: { servicePortfolio, manageEmployees, accompany, install, walkIn, editLayout },
  service: { day: 'AAAA-MM-JJ', key: 'lunch'|'dinner' }, expiresAt }
```

- `employee_profiles_v1()` ⇒ `[{ id, displayName, roleLabel, rankName, rankColor }]` (sélecteur, aucun état d'essai).
- `employee_service_arrivals_v1(p_token, p_scope)` ⇒ arrivées au format de #350 (`id, name, pax, time, origin, room, state, rankIds, proposals`). Portée hors `scopes` ⇒ 42501. `proposals` est **vide** : les propositions de #349 devront être filtrées par `private.employee_scope_tables()` avant ajout.
- `employee_close_session_v1`, `employee_save_profile_v1`, `employee_revoke_v1`, `employee_assign_rank_v1` (session Responsable ; amorçage : un premier Responsable seulement tant qu'aucun n'existe).
- Codes : `42501` refus/ session invalide, `55000` module désactivé (le client garde alors le comportement actuel), `22023` saisie invalide.

## Chemins restant à protéger (raison de la désactivation)

Un poste « serveur » reste connecté avec un compte `fb_admin`. Hors de ce module, ce compte conserve (prouvé par le test « preuve », 4 réservations lues directement alors que la session employé n'en autorise aucune) :

1. **Lecture directe RLS** par établissement, sans notion de rang : `reservations`, `reservation_tables`, `restaurant_tables`, `restaurant_rooms`, `table_holds`, `live_floor_*`, `restaurant_hours`, `service_closures`, Realtime sur ces tables.
2. **RPC historiques** contrôlées seulement par `current_staff_role()='fb_admin'` : `install_walkin_v3`, `install_walkin_group_v3/v4`, `confirm_reservation(_v2/_v3)`, `apply_smart_placement_v3`, `change_reservation_status_v3`, `update_reservation_v3`, `cancel_reservation_v3`, `delete_cancelled_reservation_v3`, `acquire/release_table_hold(_v2)`, `change_fusion_link_v3`, `create_fusion_chain_v1`, `create/update_restaurant_table_v3`, `set_restaurant_table_active_v3`, `close_service_v3`, `rm012_*`, `booking_draft_v3`, `save_live_floor_draft_v1`, `publish_live_floor_v1`, `save_live_floor_ranks_v1`, `create_live_floor_rank_template_v1`, `rm015_staff_v1`, `service_sync_state_v1`.
3. **Actions de première installation de #349** (non fusionnées) : à brancher sur la session employé dès leur conception.
4. **Disposition / administration** dans l'interface actuelle : seul le rôle du compte Auth est vérifié.

Les borner exige soit de modifier ces RPC et politiques (fichiers et fonctions partagés avec #349 et les missions Live Floor : conflit), soit d'introduire des comptes Auth distincts par poste (« poste serveur » sans rôle `fb_admin`). Décision propriétaire requise ; le module ne doit pas être activé avant.

## Tests

Commande (PostgreSQL 15–17 local + `pg` via `NODE_PATH`) :
`NODE_PATH=<outils>/node_modules node tests/postgres/rm-release-05-employee-server.cjs`

Résultat réel : **17/17 PASS** — désactivation par défaut ; Réception et anonyme refusés ; amorçage unique, codes triviaux ; affectation de rang ; deux rangs (Léa : dossiers 1-2, Hugo : 3-4) ; accueil (4 dossiers, jamais l'établissement B) ; aucun droit admin sur poste serveur/accueil ; jeton lié au poste et à l'établissement (deux établissements) ; PIN erroné + verrouillage ; 7 essais concurrents comptés atomiquement ; limitation par poste ; repli sans rang / rang supprimé ; révocation, fermeture, expiration, compte Auth désactivé, changement de code ; service après minuit ; hachage non exposé, jeton jamais en clair, aucune fonction `GET`, aucun `EXECUTE` pour `anon` ; preuve du blocage ; retour arrière sans perte puis ré-application.

`npm run test:syntax` : 336 fichiers, 0 échec. `npm test` : 574 réussis, 2 échecs préexistants dus à l'absence de `node_modules` (`qrcode-generator`, `rm015-*`), sans lien avec ces fichiers.

## Non vérifié

Supabase réel (Auth, PostgREST, journaux `log_statement`), coût bcrypt sous charge, intégration client #350, propositions #349, Realtime. Le paramètre `log_statement` de l'hébergement doit rester désactivé pour ne jamais journaliser les arguments d'appel.

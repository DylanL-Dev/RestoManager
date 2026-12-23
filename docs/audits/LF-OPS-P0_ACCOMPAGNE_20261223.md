# LF-OPS-P0 — « Je l’accompagne » dans le Coup de feu du Restaurant partagé

- Ticket : [#404](https://github.com/DylanL-Dev/RestoManager/issues/404) (P0 avant pilote). Suivi : #247.
- Base de travail : #395 `6994004e699ceb14464fdd5cf9e884d7915a20bb` (lecture seule), DEV `29f3ce2`.
- Branche : `claude/lf-ops-p0-accompagne`. PR brouillon vers la branche de dépendance #395 pour isoler la différence.
- **Rien n’est activé** : proposition SQL non appliquée, capacité serveur `express_escort_hold` absente → aucun bouton
  nouveau en DEV tant que l’activation n’est pas autorisée. Aucun secret, workflow, Edge, MAIN/V3/PROD.

## 1. Cause démontrée

| Couche | Constat | Preuve |
|---|---|---|
| Frontend | `drawBooking` : branche `employee` → action `employee-record` (parcours PIN) ; branche `!demo` (Restaurant partagé) → **aucune** action de prise en charge ; branche simulation → `handoff`, un `Set` local à l’appareil. | `service-v3-express.mjs` (branches `if(employee)`, `if(!demo)`, `else`) ; `handoffs=new Set()`. |
| Contrat moteur | La façade `RestoPlacement` annonçait `escortHold:false` en dur : la garde serveur était explicitement « hors v1 ». | `placement-gateway.js` `capabilities()` ; audit RM-OPS 26/11 § 8. |
| Backend / identité | `employee_isolation_private.employee_claims.token_hash` est **non nul** et référence `employee_sessions` : seul un poste PIN ouvert peut tenir une prise en charge. Le Restaurant partagé (compte Supabase `fb_admin`, plusieurs appareils) n’a **aucune identité** dans ce contrat. | `employee-service-v1.PROPOSAL.sql` (table), `act()` (`join employee_sessions using(token_hash)`). |
| Concurrence | Les installations du Restaurant (`express_seat_v2`, `express_placement_v3`, `express_first_seat_v1`, `rm_release05_install_v1`) **ignorent** `employee_claims` : un manager peut installer un client qu’un poste PIN accompagne. La double installation reste impossible (statut + `edit_version` sous verrou de ligne), mais le refus de concurrence entre identités manque. | `express-service-v2.PROPOSAL.sql` `express_seat_v2` : aucun accès à `employee_claims`. |

Conclusion : réafficher le bouton aurait réintroduit un verrou purement local (le `Set` de la simulation),
invisible des autres postes. La correction exige un titulaire « Restaurant partagé » dans le contrat serveur existant.

## 2. Contrats d’identité et droits (constat)

| Identité | Authentification | Peut prendre en charge | Peut installer | Périmètre |
|---|---|---|---|---|
| Restaurant partagé (manager) | JWT Supabase, `staff_profiles.role='fb_admin'`, `private.staff_restaurant()` | **Non (avant)** → oui via `express_claim_v1` (proposé) | Oui (RPC express, `lock_express_service_v1`) | Établissement du profil |
| Accueil web (`reception`) | JWT, rôle `reception` | Non (`getState()` refuse, `lock_express_service_v1` refuse) | Non | — |
| Poste PIN Serveur | Poste appairé + session PIN, passerelle Edge `rm-employee` (rôle `rm_employee_isolation_service`, sans JWT) | Oui (`act('accompany')`, `can_accompany_at`) | Oui, table prévue seulement, après sa propre prise en charge | Tables de **son rang** (`work_scope`) |
| Poste PIN Accueil (`host`) | Idem | Oui | Oui | Tout l’établissement (`venue_section`) |

Isolation tenant : chaque chemin dérive l’établissement côté serveur (`staff_restaurant()` ou `work_scope`) ; aucun identifiant
d’établissement n’est accepté du client. La proposition conserve ce principe.

## 3. Correction préparée

### Serveur — `supabase/proposals/rm-lf-ops-p0-accompagne/shared-claims-v1.PROPOSAL.sql` (+ ROLLBACK), **non appliquée**

- **Un seul verrou métier** : la table existante `employee_claims` (clé primaire `reservation_id` = exclusivité atomique).
  Ajout d’un titulaire « Restaurant partagé » (`staff_user` + `staff_device`), contrainte « un seul type de titulaire ».
  Aucune table, aucun jeton partagé, aucune RPC technique pour les postes PIN.
- `express_claim_v1(revision, reservation, version, 'accompany'|'cancel-claim', device)` : même verrou restaurant et même
  contrôle de révision que les installations (`lock_express_service_v1`, `fb_admin` seulement), version de la réservation,
  statut en attente, fenêtre de service ; refus `CLAIMED_ELSEWHERE` si une autre identité tient une prise en charge vivante.
  Expiration 3 min, renouvelée par le titulaire. **Ni statut ni version modifiés** : pas d’étape « Arrivé » imposée.
- `express_claims_v1(revision, device)` : liste des prises en charge vivantes, titulaire `post|staff` et `own`, **sans nom
  ni poste** (aucune donnée privée inutile).
- Gardes structurantes (déclencheurs) :
  - `employee_claims` : une prise en charge vivante n’est jamais réécrite par une autre identité (couvre `act` du poste PIN,
    qui traduit déjà `check_violation` en `conflict`) ;
  - `reservations` : **une seule garde pour tous les chemins d’installation** — refus si une autre identité tient la prise en charge ;
  - libération automatique de la prise en charge quand le dossier quitte l’attente (installé, libéré, annulé) ;
  - toute prise en charge (PIN ou partagée) avance `restaurant_service_changes.revision` → synchronisation des postes par le bus existant.
- Activation (hors de ce lot) : ajouter `express_escort_hold: 1` aux capacités de `service_sync_state_v1` **dans la version
  intégrée après #395**.

### Client

- `placement-gateway.js` : capacité `escortHold` dérivée du serveur ; `claim()` (en ligne, rôle `fb_admin`, contexte et
  version rafraîchis, un seul appel en vol par dossier, relecture après résultat) ; `claims()`/`loadClaims()` liés à la
  révision (liste d’une autre révision = inconnue) et relus après 20 s (expiration PIN sans changement de révision) ;
  identifiant d’appareil par onglet (`sessionStorage`) ; erreur `CLAIMED_ELSEWHERE`.
- `placement-express-adapter.mjs` : `claimOf()` / `claim()` ; la garde « Coup de feu en consultation » bloque aussi la prise en charge.
- `service-v3-express.mjs` (branche `!demo` uniquement) : « Je l’accompagne » / « Je ne l’accompagne plus » **seulement si** le
  serveur annonce le contrat ; inactif si l’état est inconnu, hors ligne ou périmé ; « Un autre poste accompagne ce client. »
  et **aucune suggestion d’installation** quand une autre identité le tient ; sans contrat : mention explicative, aucun bouton.
  La simulation et le poste PIN sont inchangés.
- `v3-supabase-booking.js` : lecture de la capacité `express_escort_hold`. `service-v3-express.css` : bloc ambre (tokens existants, clair/sombre).

## 4. Preuves

| Contrôle | Résultat |
|---|---|
| `node --test tests/lf-ops-p0-accompagne.test.cjs` | 8/8 |
| Suite Node complète (`npm test`) | 719 réussis, 2 échecs **préexistants identiques sur `6994004`** (`rm015-publication`, sans lien) |
| `tests/browser/rm-ops-live-placement.cjs` (non-régression façade) | 7/7 |
| `tests/browser/lf-ops-p0-accompagne.cjs` (vraie page `v3-connected.html`, serveur fictif, 2 appareils) | 4/4 : sans contrat aucun bouton ; acquisition, visibilité sur l’autre appareil, refus concurrent, annulation, persistance après rechargement ; hors ligne sans écriture ; mobile sombre (cible ≥ 44 px), tablette, PC, plein écran 1920×1080 sombre |
| Proposition SQL sur PostgreSQL 16 jetable + catalogue minimal fictif (`tests/postgres/lf-ops-p0-accompagne-stub.sql` + `-scenarios.sql`) | 32/32 : exclusivité, révision/version périmées, poste PIN refusé (reprise et installation), annulation par le seul titulaire, expiration, liste sans identité, installation libérant la prise en charge, session PIN révoquée, autre compte staff refusé, Accueil web refusé, autre établissement refusé, `anon` et passerelle sans accès ; ROLLBACK restaure la table |
| Course réelle à deux connexions (`tests/postgres/lf-ops-p0-accompagne-race.sh`) | 4 exécutions : un seul appareil obtient la prise en charge |

Captures (fictives) : artefact `test-results/lf-ops-p0-accompagne/` du test navigateur.

## 5. Limites (honnêtes)

- **Aucune recette réelle** : rien n’est appliqué ni activé ; aucun test sur le catalogue DEV hébergé.
- Le harnais Docker/Supabase (`tests/postgres/rm-employee-service-support.cjs`) n’est pas disponible ici : la proposition a été
  exécutée sur un **catalogue minimal reproduisant les signatures**, avec un `act` simplifié. Le préflight et l’exécution sur le
  harnais complet (définitions exactes de `act`, `snapshot_at` #395) restent obligatoires.
- Deux appareils du **même** compte partagé : la prise en charge est exclusive côté serveur, mais l’installation par l’appareil
  non titulaire n’est refusée que par l’interface (les RPC d’installation ne transmettent pas l’appareil). Option structurante :
  en-tête d’appareil lu par la garde, après vérification CORS en DEV.
- `snapshot_at` (modifié par #395) ne montre pas encore aux postes PIN une prise en charge du Restaurant (jointure sur les sessions) :
  le poste PIN est **refusé côté serveur** mais voit le bouton. Adaptation à faire sur la version intégrée de #395.
- Clés de cache `?v=` non montées (fichiers partagés avec #395) : à faire au raccord.

## 6. Audit de parité simulation / réel

| Domaine | Simulation | Restaurant réel | Poste PIN | Verdict |
|---|---|---|---|---|
| Prise en charge | `Set` local, « À reprendre » | Absente → serveur (proposé, inactif) | Serveur (`employee_claims`) | **Anomalie P0** corrigée (proposition) |
| Installation | Locale | RPC versionnées sous verrou | `act('install')` table prévue | Attendu ; garde de prise en charge ajoutée |
| Suggestions | Moteur local | Même moteur + aperçu serveur | Table prévue | Attendu |
| Changement de table installé | Oui | `editInstalled` si capacité | Non | Attendu (droits) |
| Permutations | Oui | `operations` si capacité | Non (RM364 = changement libre du rang) | Attendu |
| Fusions | Oui | Contrat v2 | Non | Attendu |
| Passages | Oui | Capacité `walkIn` | Non | Attendu |
| Libération | Locale | `quick_release_v1` + annulation 8 s | `act('release')` | Attendu |
| Rangs | Non | Non (vue établissement) | Oui (`work_scope`) | Attendu |
| Synchronisation | Aucune (isolée) | Révision + instantané | Instantané PIN | Prises en charge désormais incluses dans la révision |
| Recherche | Autres dates | Autres dates | Masquée | Attendu |
| Droits | Tous (fictif) | `fb_admin` ; Accueil web refusé | Serveur/Accueil PIN | Attendu |
| Notifications | Fictives | Réelles | Compteur | Non modifié par ce lot |
| Accompagner → statut | Inchangé | Inchangé (proposé) | Passe à `arrived`, **non rétabli** après annulation | **Anomalie secondaire** : à corriger dans `act` après #395 |

## 7. Architecture recommandée avant activation

1. Raccorder #395 sur DEV, puis rebaser ce lot (seul `service-v3-express.mjs`/`v3-supabase-booking.js` se chevauchent).
2. Appliquer la proposition sur le harnais complet (Docker), puis adapter `snapshot_at` pour signaler `claimed` aux postes PIN
   quel que soit le titulaire (une seule fonction `live_claim_v1`).
3. Optionnel : en-tête d’appareil pour refuser côté serveur l’installation par un appareil non titulaire du même compte.
4. Corriger `act('cancel-claim')` pour rétablir le statut d’origine si `arrived` a été posé par la prise en charge.
5. Activation par capacité `express_escort_hold` uniquement, après recette.

## 8. Plan de recette réelle à deux postes (DEV, données fictives)

1. Deux appareils Restaurant (même compte) + un poste PIN Serveur (rang A) + un poste PIN Accueil.
2. A prend en charge R1 → B voit « Un autre poste accompagne ce client. » en < 5 s, sans suggestion ; poste PIN refusé.
3. Appui simultané A/B sur R2 → un seul titulaire.
4. A annule → libre partout ; A reprend, installe → prise en charge disparue, R1 installé une seule fois.
5. Poste PIN prend R3 → Restaurant : bouton absent, installation refusée (`CLAIMED_ELSEWHERE`).
6. Rechargement des deux appareils → état identique (serveur).
7. Hors ligne / service périmé → aucun bouton actif, aucune écriture.
8. Expiration : attendre 3 min sans action → reprise possible par B.
9. Libération au départ → table libre partout.
10. PC, tablette, téléphone ; clair/sombre ; plein écran. Captures et SHA consignés dans #247.

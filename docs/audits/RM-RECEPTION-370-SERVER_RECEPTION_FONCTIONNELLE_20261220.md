# RM-RECEPTION-370-SERVER — Réception fonctionnelle : raccord serveur

Mission RM-RECEPTION-370-SERVER (run Alfred `50616492886`). Reprend la PR [#370](https://github.com/DylanL-Dev/RestoManager/pull/370) (`300cb73`, qui succède à #362) et la complète. Base DEV : `6c7a648` (déjà intégrée par #370). Retour déposé dans #247.

Rien n’est appliqué, fusionné ni déployé. Aucune écriture Supabase hébergé, aucune notification réelle, aucun fichier de #365 / #367, du shell, de l’auth, du cache PWA, du moteur ou du code partagé n’est modifié.

## 1. Ce qui est livré

### Serveur — proposition additive, non appliquée

`supabase/proposals/rm-reception-370/reception-gateway-v1.PROPOSAL.sql` (+ `.ROLLBACK.sql`) :

| Objet | Rôle |
| --- | --- |
| `public.reception_availability_v1(guests, room, starts[], duration)` | Verdict pour ≤ 8 instants (créneau demandé + écarts du moteur) : `available`, `fully_booked`, `room_conflict`, `out_of_service`, `invalid`, `error`. **Aucun calcul dupliqué** : chaque instant rejoue le chemin de réservation existant `booking_draft_v3` (*hold* puis *confirm*) dans une sous-transaction annulée. Capacité, horaires, maintiens, seuils, conflits de chambre et clôtures (trigger `guard_closed_service_reservations`) sont donc ceux de la confirmation réelle, par établissement. Aucune écriture durable, aucune notification. |
| `public.reception_confirm_booking_v1(key, name, room, guests, start, duration, notes)` | Confirmation revalidée par le même chemin (`booking_draft_v3`), idempotente par clé de saisie (un réessai après coupure renvoie la même réservation). Renvoie `{ok, reservation}` ou `{ok:false, state}`. Identifiants de tables retirés ; marqueur Hôtel imposé dans les consignes. |
| `public.reception_reservations_v1(from, days)` | Suivi : réservations hôtel de l’établissement du compte (≤ 62 jours), projection sans tables/rangs/fusions, `timeChangedByRestaurant` dérivé du journal. |
| `public.reception_notifications_v1()` / `reception_mark_notifications_read_v1(ids)` | Flux interne des notifications essentielles (7 jours, ≤ 100) et accusé de lecture limité à l’établissement. |
| `private.rm_reception_events_v1` + trigger `rm_reception_journal_v1` | Journal Restaurant → Réception sur `public.reservations` (clients hôtel uniquement) : `created`, `cancelled`, `time_changed` (par un autre rôle que la Réception), `arrived` ; `reception_changed` interne (efface l’indication, jamais notifié). Table privée sans aucun droit navigateur. |
| `private.rm_reception_actor_v1()` | Garde unique : compte actif, rôle `reception`, établissement du profil ; sinon `42501 / FORBIDDEN`. |

Droits : les deux RPC qui touchent au chemin de réservation sont `SECURITY INVOKER` — elles s’exécutent avec les droits du compte appelant, déjà autorisé sur `booking_draft_v3` : **aucun élargissement**. Les RPC de lecture sont `SECURITY DEFINER`, filtrées par établissement et rôle Réception. Aucun nouveau système d’authentification : la session du poste existante est utilisée.

### Client — `ui/reception/`

| Fichier | Rôle |
| --- | --- |
| `server-gateway.mjs` (nouveau) | `createReceptionServerGateway({ rpc, parisInstant, duration })` : appels des 5 RPC, instants Europe/Paris via `ReservationEngine.parisInstant`, clé d’idempotence conservée jusqu’au succès, `PGRST202` → `RECEPTION_SERVER_MISSING`, refus `42501` transmis. `createReceptionServerAdapter(...)` : adaptateur prêt pour `createReceptionBookingFlow`. |
| `engine-adapter.mjs` (#370, complété) | Mode `evaluateSlots` : un seul aller-retour serveur pour le créneau et les candidats du moteur (`booking-availability.js` : mêmes écarts, `allowedAlternative`, jamais un créneau passé). Un refus de confirmation conserve son motif (chambre, service fermé) et recalcule les alternatives. Mode `evaluateSlot` de #370 conservé. |
| `reception-space.mjs` (nouveau) | `mountReceptionSpace(root, { gateway, availability, today, now, online, onAction })` : suivi (filtres, recherche), prise de réservation avec alternatives et revalidation, notifications (lecture, *Tout marquer comme lu*, *Voir la réservation*), bandeau de refus serveur (écran figé), hors connexion = consultation seule. |
| `reception.css` (complété) | Mise en page de l’espace sur les jetons `ui/tokens.css`, clair/sombre, cibles ≥ 44 px, 1 colonne mobile / 2 colonnes ≥ 1100 px. |

Les autres composants de #370 (`availability-panel`, `booking-flow`, `reservations-view`, `notifications`) sont réutilisés sans modification.

## 2. Preuves (environnement isolé, fixtures fictives)

| Commande | Résultat |
| --- | --- |
| `node tests/postgres/rm-reception-370.cjs --local` (PostgreSQL 16 jetable, socket Unix, sans réseau ; Docker par défaut sinon) | **7/7** : REC-01 droits (Restaurant A, Restaurant B, Réception inactive, sans profil, sans session, anonyme → `42501` sur les 5 RPC ; journal privé illisible) · REC-02 verdicts sans écriture durable (réservations, maintiens, brouillons, journal inchangés) · REC-03 capacité/alternatives/clôture · REC-04 confirmation revalidée, idempotente, refus chambre/hors service/complet sans maintien orphelin · REC-05 isolation (table libre de B jamais utilisée, réservations/notifications de B invisibles et non acquittables, client extérieur hors suivi) · REC-06 notifications (création, heure modifiée avec heure précédente, arrivée unique, annulation, lecture ; reprise par la Réception efface l’indication) · REC-07 repli puis réapplication. |
| `node --test tests/rm-reception-server-gateway.test.cjs tests/rm-reception-space.test.cjs tests/rm-reception-availability-panel.test.cjs` | **13/13** |
| `PW_CHROMIUM=/opt/pw-browsers/chromium node tests/browser/rm-reception-server.cjs` | **6/6** (390/834/1440 px × clair/sombre, tactile/souris) : chargement par RPC, établissement A seul, alternative → saisie conservée → confirmation → suivi et notifications actualisés → lecture ; hors connexion ; refus `42501` → bandeau, plus aucun appel ; cibles ≥ 44 px ; pas de défilement horizontal ; aucun vocabulaire de salle ; aucune erreur JS ; aucun trafic extérieur. |
| `node tests/browser/rm-reception-space.cjs` / `rm-reception-availability-panel.cjs` (#370) | 6/6 et 6/6 |
| `npm run test:syntax` / `npm test` | 369 fichiers, 0 échec / **625/625** |

Le schéma de test est celui des autres suites PostgreSQL : `fixture.sql` + scripts mission2/3 + export DEV 10/11 (`dev-snapshot-20261110.sql`), puis la proposition. Aucun script `package.json` n’est ajouté (fichier hors périmètre) : commandes ci-dessus à lancer directement, ou à inscrire lors de l’intégration.

## 3. Intégration après #367 (pour Alfred)

Ordre exact, chaque étape dans sa propre mission autorisée :

1. **Vérifier la proposition contre le DEV actuel** : l’export de test date du 10/11. Refaire un export lecture seule de `booking_draft_v3`, `guard_closed_service_reservations`, `private.booking_drafts_v3`, des triggers de `public.reservations` et des définitions RELEASE-05 (capacité) puis relancer `node tests/postgres/rm-reception-370.cjs` avec cet export. Les motifs de refus sont lus par `detail` (`ROOM_CONFLICT`, `OUTSIDE_SERVICE`, `NO_COMPATIBLE_TABLE`, `HOLD_EXPIRED`, `FORBIDDEN`…) ; un nouveau motif tomberait en `error`, jamais en `available`.
2. **Appliquer en Supabase DEV uniquement** (`reception-gateway-v1.PROPOSAL.sql` en migration `supabase/migrations/<horodatage>_rm_reception_gateway_dev.sql`), jamais PROD. Repli : `reception-gateway-v1.ROLLBACK.sql` (les réservations créées restent).
3. **Monter l’écran** (fichiers partagés, hors périmètre de cette mission) : dans la route Réception du shell (`window.RestoReception === true`, après les sessions personnelles #367), à la place des écrans Restaurant hérités :
   ```js
   import { createReceptionServerGateway } from './ui/reception/server-gateway.mjs?v=<release>';
   import { mountReceptionSpace } from './ui/reception/reception-space.mjs?v=<release>';
   const gateway = createReceptionServerGateway({
     rpc: (name, args) => supabase.rpc(name, args),          // client Supabase et session existants
     parisInstant: ReservationEngine.parisInstant,
     duration: () => ReservationEngine.getDefaultDuration(),
   });
   const space = mountReceptionSpace(container, {
     gateway, availability: window.RestoAvailability,
     today: () => <date Paris du poste>, now: () => <heure Paris HH:MM>,
     online: () => navigator.onLine !== false && window.RestoSupabaseReady && canWrite(window.RestoServiceCapabilities),
     onAction: (kind, id) => /* edit → reception_update_reservation_v4 ; cancel → cancel_reservation_v3 ; notify → canal existant */,
   });
   addEventListener('online', () => space.setOnline()); addEventListener('offline', () => space.setOnline());
   ```
   Feuilles : `ui/tokens.css`, `ui/reception/availability-panel.css`, `ui/reception/reception.css`. Ajouter les modules `ui/reception/*` au précache `sw.js`, versionner `app-release.json`, entrée `docs/RELEASE_TRACKER.md`, scripts `test:reception:*` dans `package.json`.
4. **Actions Modifier / Annuler / Prévenir** : contrat `onAction(kind, reservationId)` ; brancher sur les RPC existantes (`reception_update_reservation_v4`, `cancel_reservation_v3`) — non dupliquées ici.
5. **Recette authentifiée sur DEV** (après 1–4) : compte Réception de l’établissement A et compte Restaurant A, puis compte d’un établissement B.
   - Réception A : le suivi n’affiche que les clients hôtel de A ; aucune table/rang/fusion visible (vérifier aussi l’onglet Réseau : réponses RPC sans identifiant de table).
   - Créneau complet → alternatives ; choisir → saisie conservée ; confirmer → *Réservation confirmée*, notification *Réservation confirmée*.
   - Restaurant A décale l’heure → la Réception voit *Heure modifiée par le restaurant* (suivi et notification avec l’heure précédente) ; installation → *Client arrivé au restaurant* ; annulation → *Réservation annulée*.
   - Deux postes Réception sur le même dernier créneau : un seul confirme, l’autre reçoit des alternatives.
   - Restaurant A et compte B appellent `reception_notifications_v1` → refus `42501`. Réception A ne voit rien de B.
   - Coupure réseau pendant la confirmation puis réessai → une seule réservation.

## 4. Constats

- Le chemin existant `booking_draft_v3` renvoie au navigateur les identifiants de tables retenues (`tables`) même pour la Réception ; les nouvelles RPC les retirent. À retirer aussi de l’écran Réception hérité lors de son remplacement.
- Dans le chemin existant, la capacité est contrôlée avant le conflit de chambre : quand le service est complet, un conflit de chambre est signalé comme *complet*. Comportement conservé (pas de règle dupliquée).
- `private.ranked_booking_sets` ne filtre pas par établissement ; l’isolation vient de `booking_draft_v3` (vérifié REC-05). Point à conserver lors de toute évolution du moteur.
- *Service complet* (`service_full`) n’est pas produit côté serveur : il demanderait une veille de capacité. Le composant de notification le gère déjà ; source à définir.
- La vérification rejoue la confirmation dans une sous-transaction : elle prend brièvement le verrou d’écriture de l’établissement (`lock_restaurant_mutation_v1` si présent en DEV). Coût mesuré seulement sur base locale.

## 5. Non vérifié

Supabase hébergé (DEV à jour, RELEASE-05, horaires hebdomadaires postérieurs à l’export), comptes authentifiés réels, PostgREST/JWT réels, concurrence entre deux postes physiques, lecteurs d’écran, appareils physiques, charge. Aucun script `package.json`, aucune entrée de registre (fichiers partagés).

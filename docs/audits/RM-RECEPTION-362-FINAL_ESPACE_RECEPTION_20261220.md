# RM-RECEPTION-362-FINAL — Composants de l’espace Réception hôtel

Ticket [#360](https://github.com/DylanL-Dev/RestoManager/issues/360). Reprend [#362](https://github.com/DylanL-Dev/RestoManager/pull/362) (`f4d8c37`) et y intègre DEV `6c7a648` (#355 fusionnée). Maquette de référence : `docs/design/rm-reception-ux/` (#361). Données fictives uniquement. Aucun raccordement à un écran hébergé.

## Livré (fichiers propres à la Réception)

| Fichier | Rôle |
| --- | --- |
| `ui/reception/availability-panel.mjs` / `.css` | (#362, inchangé) traduit le verdict du moteur en messages Réception et présente les alternatives vérifiées. |
| `ui/reception/booking-flow.mjs` | Contrôleur de prise de réservation sans DOM : validation (chambre, 1–12 couverts, jour, heure), vérification, alternatives, choix d’une alternative en conservant la saisie, **revérification au moment de confirmer**, réponses tardives ignorées (révision + `AbortController`), aucune écriture hors connexion, refus serveur (`FORBIDDEN` / `42501`) → état `denied`. La requête ne contient que `name, room, guests, date, time, notes` : aucune table, aucun rang, aucune fusion. |
| `ui/reception/engine-adapter.mjs` | Raccord au moteur existant `booking-availability.js` (`evaluate`, `allowedAlternative`) : mêmes écarts que l’écran Restaurant (−60, −30, +30, +60, +90 min), 3 alternatives au plus, jamais un créneau passé, uniquement `{ date, time }`. Après un refus de confirmation, recalcule les alternatives. |
| `ui/reception/reservations-view.mjs` | Suivi : réservations hôtel groupées par jour et service, filtres *Aujourd’hui / Demain / À venir / Tout*, recherche sans accents par nom ou chambre, statuts Réception (*Confirmée, Arrivée attendue, Arrivée au restaurant, Heure modifiée par le restaurant, Terminée, Annulée, Non présentée*). Actions *Modifier / Prévenir le restaurant / Annuler* proposées seulement avant installation (même règle que `service-v3-reservations.js`), désactivées hors connexion. |
| `ui/reception/notifications.mjs` | Notifications essentielles : `created`, `cancelled`, `time_changed`, `arrived`, `service_full`. Tout autre type est écarté ; 7 jours ; non lues d’abord ; aucune donnée de salle. |
| `ui/reception/reception.css` | Styles des composants sur les jetons `ui/tokens.css` (clair/sombre), cibles ≥ 44 px, `prefers-reduced-motion`. |

Exclus : Live Floor, Coup de feu, rangs, tables, fusions. Les tests vérifient l’absence de ce vocabulaire et des identifiants de tables dans les sorties.

## Restrictions côté serveur (conservées, non modifiées)

Le contrôle reste côté serveur : `reception_booking_v3` et les permissions Réception (`20261106040000_reception_permissions.sql`), les alertes `20261106_reception_change_alerts.sql`, le socle de sessions #355. Masquer un bouton n’est pas un contrôle : les composants traitent le refus serveur comme décision finale.

## Raccords communs nécessaires (documentés, **non modifiés**)

1. **Chargement dans l’application** (`v3-connected.html`, `v3-connected-auth.js`, `service-v3-screens.js` — fichiers partagés/réservés) : monter les composants quand `window.RestoReception === true`, à la place des écrans Restaurant hérités, et versionner `sw.js` / `app-release.json`.
2. **`evaluateSlot`** : fournir le verdict du moteur pour un créneau. Aujourd’hui le verdict est calculé dans `service-v3.js` (`availability(at)`) avec le plan de salle ; pour la Réception, il faut l’exposer sans renvoyer les tables (fonction exportée ou RPC de lecture limitée au rôle et à l’établissement). Une RPC serait une **migration partagée** : hors périmètre.
3. **`confirmReservation`** : appeler `reception_booking_v3` et renvoyer `{ ok }` ; le refus de capacité doit être distinguable d’un refus de droits (`42501`).
4. **Flux de notifications Réception** : `service-v3-notification-model.js` renvoie `[]` pour le rôle `reception`. Il faut un flux serveur Restaurant → Réception (heure modifiée, arrivée, service complet), filtré par établissement, projeté vers `{ id, kind, createdAt, readAt, reservationId, reservation }`. Dépend d’une migration : hors périmètre.
5. **Champ `timeChangedByRestaurant`** dans les lignes de suivi : à dériver des changements enregistrés côté serveur.
6. **Registre** `docs/RELEASE_TRACKER.md` : entrée à ajouter lors du raccordement (fichier partagé, hors périmètre de cette mission).

## Recette

- `node --test tests/rm-reception-space.test.cjs tests/rm-reception-availability-panel.test.cjs` : 10/10.
- `PW_CHROMIUM=/opt/pw-browsers/chromium node tests/browser/rm-reception-space.cjs` : 390/834/1440 px × clair/sombre, tactile et souris — suivi, alternatives issues du moteur, conservation de la saisie, confirmation, hors connexion (écritures coupées), pas de défilement horizontal, cibles ≥ 44 px, aucun vocabulaire de salle, aucune erreur JS, aucun trafic extérieur : 6/6.
- `node tests/browser/rm-reception-availability-panel.cjs` : 6/6. `npm run test:syntax` : 364 fichiers, 0 échec. `npm test` : 622/622.

## Non vérifié

Raccordement réel, comptes Réception authentifiés, isolation entre établissements en base, concurrence sur deux postes réels, lecteurs d’écran, appareils physiques. Aucune migration, publication, ni accès Supabase. Repli : retirer `ui/reception/*` et les tests associés (aucune donnée ni migration).

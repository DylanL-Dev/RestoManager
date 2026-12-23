# RM-ADD-CLIENT-UX — Module intégrable « Ajouter un client » (Restaurant) — 23/12/2026

Suite des maquettes approuvées par Dylan (PR #398, `docs/audits/RM-ADD-CLIENT-UX_MAQUETTES_20261223.md`). Demande de Dylan du 23/12/2026 : fournir le code pour qu'Alfred, Codex ou Claude puisse l'intégrer.

**Ce lot ajoute un module autonome, non raccordé** : aucun fichier existant de l'application n'est modifié (ni `v3-connected.html`, ni `service-v3*.js`, ni `sw.js`, ni `package.json`). Le raccordement est un lot séparé, après #384 et #393. Base DEV `5df2f3aa74dfdece45b652a6f5fd295de714a559`.

## 1. Fichiers

| Fichier | Rôle |
|---|---|
| `ui/add-client/add-client-model.mjs` | Modèle sans DOM : états des créneaux, transitions, alerte unique, récapitulatif, requête validée (mêmes bornes que `ui/reception/booking-flow.mjs`) |
| `ui/add-client/add-client-view.mjs` | `mountAddClient(root, options)` : rendu, événements, chargement des créneaux et de la table, envoi |
| `ui/add-client/add-client.css` | Styles `rmac-*` sur les jetons `--rmds-*` (`ui/tokens.css`), clair et sombre via `data-theme` |
| `tests/rm-add-client-ux.test.cjs` | 6 tests unitaires (inclus dans `npm test`) |
| `tests/browser/rm-add-client-ux.cjs` | Montage réel Chromium, adaptateur fictif, 6 vues |

Réutilisation, sans modification : `ui/live-floor/lf-guest-mentions.mjs` et `lf-guest-mentions-ui.mjs` (même champ et même contrat de mentions que la Réception), `ui/live-floor/lf-icons.mjs`.

## 2. Contrat de l'adaptateur

Le module n'appelle aucune RPC et ne calcule aucune capacité.

```js
mountAddClient(root, {
  adapter: {
    services(date)            // → [{ key: 'lunch'|'dinner', label, enabled }]
    slotTimes(date, service)  // → ['19:00', …]
    evaluateSlots({ date, service, guests, room, times }, { signal })
                              // → Promise<[{ time, state, limited?, rush? }]>
    suggestTable?({ date, time, guests }, { signal })  // → Promise<{ label } | null>
    mentions?                 // → { available: boolean|null, reason: string }
    submit(request)           // → Promise<{ ok: true } | { ok: false, message }>
  },
  today: 'AAAA-MM-JJ',
  initial: { kind, guests, service, date, … },   // brouillon éventuel
  onDone(result, request), onCancel?, onBack?, onChangeTable?,
}) // → { state, refresh(), destroy() }
```

`state` d'un créneau : `available`, `full`, `closed`, `stale`, `unknown`, ou les états serveur de la Réception (`fully_booked`, `out_of_service`, `invalid`, `error`, `room_conflict`). `limited` et `rush` ne s'appliquent qu'à un créneau disponible ; Affluence prime sur Limité. Un créneau complet, fermé ou inconnu n'est jamais réservable.

`request` envoyé à `submit` : `{ kind: 'hotel'|'exterior', name, guests, date, time, notes, room? (hôtel), allergies?, mentions? }`. Aucune table, aucun rang, aucune capacité. `mentions` n'est présent que si `adapter.mentions.available === true` (aucune persistance simulée).

## 3. Raccordement proposé (à faire par l'intégrateur)

| Méthode | Source existante suggérée |
|---|---|
| `services`, `slotTimes` | `servicesForDate` / `serviceSlots` de `ui/reception/service-slots.mjs` (moteur `ReservationEngine`, pas de 15 min) |
| `evaluateSlots` | Côté Restaurant : disponibilités actuelles (`RestoAvailability`) → `available` / `full` ; `rush` = `RestoRush.evaluate(...).blocked` **uniquement si `invalid` est faux** (corrige au passage l'affichage « undefined », `service-v3.js:952`) ; `limited` = laisser absent tant que #384 ne fournit pas de capacité réelle. Variante serveur : `createSlotEvaluator` de `ui/reception/slot-board.mjs` |
| `suggestTable` | Recommandation existante du formulaire (« Table N recommandée ») |
| `mentions` | `createMentionsGateway` (`ui/reception/mentions-gateway.mjs`) : `available` reste faux tant que `guest-mentions-private-v1` n'est pas appliqué |
| `submit` | Chemin d'enregistrement actuel du formulaire Restaurant (brouillon `booking-draft.js`, maintien des tables, RPC de création) |

Intégration dans la page : charger `ui/add-client/add-client.css` après `ui/tokens.css`, monter dans le conteneur de `#reservationForm` (derrière un drapeau, pour garder l'ancien formulaire en repli), régler `--rmac-bottom` à la hauteur de la barre de navigation du téléphone, versionner les imports (`?v=`) et le cache du service worker, ajouter `"test:add-client:browser": "node tests/browser/rm-add-client-ux.cjs"` à `package.json`.

## 4. Comportements couverts

- Ordre : Qui → Quand / Combien → Créneau → Table proposée → Pour le service ; récapitulatif + bouton collés en bas (< 1024 px) ou colonne de droite (≥ 1024 px).
- Changer de jour, de service ou de couverts annule l'heure et relance l'évaluation (requête précédente annulée) ; une heure devenue non réservable est retirée.
- Téléphone : 9 créneaux puis « Voir N autres horaires », l'heure choisie restant visible.
- Une seule alerte, au-dessus du bouton : affluence sur l'heure choisie, avec « Proposer HH:MM au client » (créneau calme le plus proche) ; échec d'envoi ou hors connexion affichés au même endroit.
- « Pour le service » replié sur téléphone/tablette (résumé des choix dans le titre, défilement vers la section, réduction des animations respectée), ouvert sur PC.
- Erreurs liées aux champs (`aria-invalid`, message, focus sur le premier champ fautif) ; bouton désactivé pendant l'envoi.

## 5. Tests (résultats réels)

- `npm test` : 651 réussis, 2 échecs `RM015 Hotel link…` **identiques sur la base DEV** `5df2f3a`.
- `node tests/browser/rm-add-client-ux.cjs` : **6/6** (téléphone 390, tablette 820, PC 1440 × clair/sombre, réduction des animations) : ordre des étapes, Complet désactivé, Limité, alerte d'affluence et alternative en un geste, table proposée, recalcul aux couverts, 9 + 3 créneaux sur téléphone, section service, mentions désactivées avec motif, erreur chambre + focus, requête envoyée exacte sans table ni mention, 0 débordement horizontal, cibles ≥ 44 px, thème, 0 erreur console.

## 6. Limites

- Module non raccordé : aucun essai avec les vraies données, le vrai maintien des tables ni la vraie RPC d'enregistrement.
- Sélecteur « Autre » date : `showPicker()` natif ; sans ce support, saisie au clavier du champ date.
- Pas d'essai sur appareil physique, Safari ou Firefox.

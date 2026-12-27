# RM-UI-PILOT-PARALLELE — « Ajouter un client », prêt à raccorder (26/12/2026)

Base DEV `dbda9a8`, mise à jour avec `8af26aa` (#400). Reprend le module #399 (`deb5b9f`) et les maquettes #398. **Non raccordé, drapeau OFF.** Aucun fichier partagé n'est modifié, aucune RPC ni migration n'est ajoutée.

## 1. Fichiers

| Fichier | Rôle |
|---|---|
| `ui/add-client/add-client-model.mjs` | Saisie, bornes Restaurant, verdict obligatoire (`verdictFor`), requête |
| `ui/add-client/add-client-view.mjs`, `add-client.css` | Écran, réponses tardives, envoi unique |
| `ui/add-client/add-client-adapter.mjs` | Lien avec les moteurs existants |
| `ui/add-client/booking-form-bridge.mjs` | Lien avec `#bookingForm`, le maintien et la création existants |
| `ui/add-client/add-client-mount.mjs` | Drapeau, montage, session, repli |
| `tests/rm-add-client-ux.test.cjs`, `tests/rm-add-client-adapter.test.cjs` | 19 tests, inclus dans `npm test` |
| `tests/browser/rm-add-client-ux.cjs`, `rm-add-client-raccord.cjs` | Composant seul, puis vraie page |

## 2. Règles réutilisées

| Besoin | Source |
|---|---|
| Services et heures | `service-slots.mjs`, donc `ReservationEngine` |
| Disponibilité | `RestoAvailability.evaluate`, `ReservationEngine.validate`, maintiens des autres postes |
| Salles ouvertes | `rm384_room_states_v1` par `createRoomProjectionController` et `createRoomPlacementScope` |
| Affluence | `RestoRush.evaluate`, **seulement si le verdict est valide**, puis `RestoRush.confirm` |
| « Limité » | `RestoSlotCapacity.evaluate`, sur les tables des salles ouvertes |
| Maintien et création | `booking-draft.js` et `RestoCreateSharedBooking` |

L'ancien formulaire reste dans la page, masqué. Le nouvel écran y reporte la saisie, car `booking-draft.js` lit ces champs. Il n'existe donc qu'un seul maintien et qu'un seul chemin de création.

## 3. Garanties

- **Verdict** absent, en erreur, malformé, d'une autre saisie ou de plus de 60 s : aucun envoi. L'écran relit les créneaux et demande une nouvelle validation.
- L'adaptateur revérifie tout juste avant la création. Salle ou seuil inconnu : refus.
- **Changement de chambre ou de type** : l'heure reste affichée, mais son verdict ne vaut plus. Le commentaire du 24/12 proposait d'effacer l'heure. Je l'ai gardée, car une erreur de chambre après le choix du créneau obligerait à tout refaire.
- **Table** : « maintenue pour vous » seulement si `RestoBookingDraft.pinned()` le prouve, relu chaque seconde. Sinon « proposée ».
- **Textes** : nom 100, chambre `225` ou `225A`, allergies 500, notes 1000, couverts 1 à 50. Au-delà, refus avec le nombre de caractères. Rien n'est coupé.
- **Envoi unique** : double clic, puis verrou après succès. Résultat inconnu : tout nouvel envoi est bloqué jusqu'à la vérification existante.
- **Compte** : l'écran appartient au compte qui l'a ouvert. Si le compte change, rien ne reprend : ni création, ni libération de l'ancien maintien (il expire côté serveur), ni actualisation. Les textes du client quittent l'ancien formulaire, sauf si une confirmation reste à vérifier.
- **Mentions** (#393) : désactivées, avec le motif. Voir le point 3 ci-dessous.

## 4. Raccord, réservé à Alfred

```js
const m = await import('./ui/add-client/add-client-mount.mjs?v=rmac2');
const screen = m.mountAddClientScreen(window, {
  enabled: m.addClientEnabled(window, { approved: true }), // sans approved : null, rien ne change
  body: document.querySelector('#reservationForm .actionPanelBody'),
  plan: () => TableStore.get(), rpc: (name, args) => supabase.rpc(name, args),
  onSaved: booking => {}, onFallback: reason => {},
});
```

1. Charger `ui/tokens.css`, puis `ui/add-client/add-client.css`. Monter après `restomanager:supabase-snapshot`, quand `RestoBookingDraft` existe.
2. Ajouter les fichiers au cache de `sw.js`, avec leurs versions, et les scripts navigateur à `package.json`.
3. Pour les mentions, `RestoBookingDraft.confirm()` doit renvoyer l'identifiant créé. Aujourd'hui il ne renvoie rien, donc rien ne peut être écrit dans le stockage privé. Le port `mentions` est prêt.
4. `onSaved` doit afficher la confirmation actuelle (`showBookingSuccess`, interne à `service-v3.js`).
5. L'écran a son propre titre. Le résumé « Nouvelle réservation » du panneau fait doublon.

**Repli** : `?ajout=historique`, `screen.fallback()`, échec du montage ou changement de compte. L'ancien formulaire revient avec les textes saisis, vidé si le compte a changé.

## 5. Tests

- `npm test` : 876 tests, 874 réussis, 0 échec, 2 ignorés (déjà ignorés sans ce lot). Syntaxe : 469 fichiers, 0 erreur.
- Composant : 12 vues sur 12 (téléphone, tablette et PC, portrait et paysage, 1920 × 1080, clair et sombre, avec et sans mouvements réduits), plus les réponses tardives et le double envoi.
- Vraie page `v3-connected.html`, vrais moteurs, serveur fictif en mémoire : 6 parcours sur 6. Maintien, libération, expiration, une seule création, conflit de chambre, salle en réserve ou inconnue, réponse perdue, coupure, déconnexion, repli.
- Même parcours réussi après fusion locale jetable avec #412 (`08fa235`), puis avec #400 (`03bfb3d`).

Défauts trouvés et corrigés : un double clic envoyait deux fois si la réponse était immédiate ; les styles `.bookingTools` et du thème sombre cassaient l'écran dans la vraie page.

Corrigé après la relecture du 27/12 : une confirmation d'affluence pouvait créer la réservation sous un autre compte connecté entre-temps. Cas reproduit par un test avant correction.

| Téléphone | Tablette sombre |
|---|---|
| ![](RM-UI-PILOT_AJOUTER-CLIENT_assets/raccord-telephone-clair.jpg) | ![](RM-UI-PILOT_AJOUTER-CLIENT_assets/raccord-tablette-sombre.jpg) |

![Ordinateur](RM-UI-PILOT_AJOUTER-CLIENT_assets/raccord-pc-clair.jpg)

## 6. Risques et limites

- Jamais essayé avec Supabase, sur un appareil réel, dans Safari ou Firefox, ni avec un lecteur d'écran.
- Un changement de compte **pendant** la RPC de maintien ou de confirmation relève de `booking-draft.js`, réservé : à vérifier lors du raccord, avec le verdict du serveur.
- La case « Promettre les tables » (`rm_release05_first_install`) n'est pas reprise. Le module refuse donc de se monter si cette capacité est active ou non attestée, et rend l'ancien formulaire avec la saisie si elle s'active en cours de session.
- À couvrir en recette de raccord : changement de compte pendant un maintien, une libération ou une confirmation, avec deux établissements fictifs et une réponse tardive.
- `docs/RELEASE_TRACKER.md` est réservé par la mission : son entrée reste à ajouter.

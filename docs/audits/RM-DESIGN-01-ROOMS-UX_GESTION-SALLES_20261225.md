# RM-DESIGN-01-ROOMS-UX — Gestion → Salles (cartes, état du service, seuil d'arrivée) — 25/12/2026

- **Mission :** RM-DESIGN-01-ROOMS-UX (lot UX #317, complément Dylan du 25/12 12h16) — rapport #247.
- **Base DEV :** `feature/v3-supabase-full-clone` @ `585f1e6` (RM-RELEASE-05B, #395), vérifiée au lancement.
- **Branche :** `claude/rm-design-01-rooms-ux` — PR brouillon vers DEV.
- **Périmètre d'écriture respecté :** `ui/service-rooms/`, tests dédiés, ce rapport. Aucun fichier réservé #366/#405/#399/#400 modifié (service-v3.js, service-v3-express*, rm-livefloor*, ui/employee/, v3-connected*, placement*, sw.js, app-release.json, RELEASE_TRACKER, Auth/Edge/SQL, moteur `service-rooms/`). Aucun SQL, migration, workflow, fusion ni publication.
- **État :** composant prêt et testé sur fixture, **non raccordé** (le raccord passe par des fichiers réservés : patch ci-dessous, à appliquer séparément par Alfred).

## 1. Livré

| Fichier | Rôle |
| --- | --- |
| `ui/service-rooms/rooms-board-model.mjs` | Modèle pur des cartes : nom, tables actives, places réelles (catalogue), état serveur pour la date/le service, droits, motifs de blocage de suppression. Totaux **uniquement** issus du serveur. |
| `ui/service-rooms/rooms-board.mjs` | Vue cartes : filtres jour/service, totaux physique/ouvert, commandes Ouverte / En réserve / Fermée, menu « Plus d'options » (Renommer, Supprimer) selon droits, confirmations. `mountRoomsQuickAccess` = même composant, mode compact, sans actions de catalogue (Live Floor / Coup de feu). |
| `ui/service-rooms/rooms-board.css` | Styles scopés `.rmRoomsBoard`, jetons `ui/tokens.css` uniquement (clair/sombre, `forced-colors`, `prefers-reduced-motion`). |
| `ui/service-rooms/arrival-basis.mjs` | Raccord préparé du seuil d'arrivée : lecture de `capacity.open_seats` par date/service via la RPC #395, cache par (établissement, révision, jour, service), inconnu → `null`. `arrivalLimit()` = règle de `capacity.mjs` (arrondi supérieur, zéro possible). |
| `ui/service-rooms/room-manager-host.mjs` | + `connectRoomsBoardHost` : monte les cartes dans la section existante « Gestion des salles » (`#roomManagerList`), même garde fb_admin que `connectRoomManagerHost`. La liste historique est masquée seulement tant que le composant est monté, restaurée à la déconnexion/changement de rôle. Le formulaire « Nouvelle salle » est conservé. |
| `ui/service-rooms/room-manager.mjs` | + export `parseRoomStates` (alias du parseur strict existant, aucun changement de logique). |
| `tests/rm-design-01-rooms-ux.test.cjs` | 9 tests unitaires. |
| `tests/browser/rm-design-01-rooms-ux.cjs` | Recette Playwright sur serveur fixture local (aucune base, aucun identifiant). |

### Règles préservées (#395)
- Lecture/écriture exclusivement par `createRoomManager` (`rm384_room_states_v1`, `rm384_set_room_state_v1`) : révision attendue exacte, relecture serveur après écriture, une seule écriture à la fois, aucune mise à jour optimiste, aucun nouvel essai automatique.
- Refus `ROOM_COMMITMENTS` (réservations, occupants, maintiens) affiché, état inchangé. Conflit de révision (`40001`) : message + relecture.
- Hors connexion / rôle révoqué / autre établissement : fail-closed (aucun total, aucune commande), composant démonté et catalogue non exposé hors fb_admin. Aucun accès PIN/Réception ajouté.
- Renommer/Supprimer : mêmes fonctions métier que `service-v3-table-admin.js` (`RestoRenameRestaurantRoom`, `RestoDeactivateRestaurantRoom`, puis `RestoRefreshSharedService`), mêmes contraintes : nom 1–60 caractères unique, suppression impossible pour la salle principale ou une salle contenant des tables, suppression = retrait de la liste active (historique conservé), confirmation obligatoire.
- Confirmation pour « En réserve » et « Fermée » (avec date et service) ; réouverture sans confirmation. Sans `RestoDialog`, l'action sensible est refusée.
- Salle renvoyée par le serveur mais absente du catalogue de l'établissement : affichée « Salle non identifiée », inerte.
- Pendant une actualisation, l'état est « Actualisation… » (ni connu, ni inventé) ; données absentes → « — / Inconnu : aucune valeur n'est estimée ».

## 2. Contrôle du seuil d'arrivée (constat, lecture seule)

- `service-rooms/capacity.mjs` L21–23 : `limit = Math.ceil(openSeats * percent / 100)` sur les **places des salles ouvertes** ; zéro possible. **Correct**, couvert par `tests/rm-service-rooms.test.cjs`.
- `service-v3.js` (RestoRush, réservé — non modifié) :
  - L63 `capacity()` somme **toutes** les tables du `TableStore`, sans tenir compte de l'état des salles pour la date/le service ;
  - L68 (`evaluate`), L142 (`arrivalTimeline`), L420 (aperçu du curseur) : `Math.max(1, Math.ceil(max*percent/100))` → minimum artificiel de 1 ;
  - L274 et L443 reprennent `capacity()`.
  - Écart **confirmé dans le code**, pas encore en recette authentifiée. Exemple fictif : 100 places physiques, 60 ouvertes, 70 % → RestoRush 70, attendu **42** (test `arrival limit on open capacity`).
- `arrivalLimit()` est vérifiée identique au moteur `calculateServiceRoomCapacity` sur 3 configurations (aucune, une, deux salles fermées).

## 3. Patch de raccord séparé pour Alfred (fichiers réservés — non appliqué)

**a) Gestion → Salles** — `v3-connected-auth.js` L341–344, après recette hébergée :
```js
const {connectRoomsBoardHost,connectManagerRoomProjection}=await import('./ui/service-rooms/room-manager-host.mjs?v=rm-design-01-rooms');
await connectRoomsBoardHost({source:window,tableStore:TableStore,root:document.querySelector('[data-screen="administration"]'),rpc:(name,args)=>supabase.rpc(name,args),identity:{restaurantId:profile.restaurant_id,userId:authUser.id},enabled:RM384_ROOM_STATE_RACCORD});
connectManagerRoomProjection({...inchangé...});
```
Retirer l'appel `connectRoomManagerHost` (rubrique séparée « Salles du service ») **uniquement** quand la recette d'équivalence est validée. Ajouter `rooms-board*.mjs/.css` et `arrival-basis.mjs` à la liste de cache `sw.js` / `release-bundle` selon la procédure de publication.

**b) Seuil RestoRush** — `service-v3.js`, sans second calcul :
```js
// lecteur unique créé au démarrage authentifié (fb_admin ET Réception si le droit RPC est confirmé)
const basis=createArrivalBasisReader({rpc,authorized,online,scope:()=>JSON.stringify([restaurantId,userId]),revision:()=>window.RestoServiceRevision});
// L68/L142/L420 : remplacer capacity() + Math.max(1, …) par
const b=basis.peek(date,shiftKey); if(b.status!=='ready'){void basis.load(date,shiftKey).then(rerender); return {blocked:false,unknown:true};}
const limit=arrivalLimit(b,percent); // null → « Seuil indisponible », 0 → aucune arrivée proposée
```
À couvrir : changement de jour/service (clé date+service), réserve/fermeture/réouverture (nouvelle révision → cache invalidé), zéro place, seuil partagé Restaurant/Réception, actualisation entre postes (événement `restomanager:supabase-snapshot` → `basis.clear()`). Point à confirmer côté serveur : que `RestoServiceRevision` change à chaque modification d'état de salle ; sinon le cache est borné à 60 s et doit être vidé sur l'événement de synchronisation.

**c) Accès rapide Live Floor / Coup de feu** — `rm-livefloor*.js` / `rm-coupdefeu.js` : `mountRoomsQuickAccess(root,{rpc,authorized,online,plan,roomIds,initial,confirm,iconize})` avec le **même** `authorized` que l'hôte (fb_admin uniquement, jamais de profil PIN), dans un panneau ou une feuille existante.

## 4. Tests exécutés (résultats réels)

| Commande | Résultat |
| --- | --- |
| `npm run test:syntax` | `{"checked":438,"failed":0}` |
| `npm test` | 736 réussis, 0 échec (inclut les 9 nouveaux tests) |
| `node --test tests/rm-design-01-rooms-ux.test.cjs tests/rm384-*.test.cjs tests/rm-service-rooms.test.cjs` | 62 réussis, 0 échec |
| `PW_CHROMIUM=/opt/pw-browsers/chromium node tests/browser/rm-design-01-rooms-ux.cjs` | OK : 390×844, 844×390, 834×1194, 1194×834, 1440×900 × clair/sombre ; deux postes (révision obsolète refusée puis relue) |
| `node tests/browser/rm384-room-manager.cjs` | OK (non-régression #395 rubrique séparée) |
| `node tests/browser/rm384-room-manager-host.cjs` (navigateur pointé sur `/opt/pw-browsers/chromium` localement, fichier non modifié) | PASS |

La recette navigateur vérifie : confirmation annulée → aucune écriture ; réserve → 1 écriture + relecture (18/8) ; fermeture refusée par engagements ; fermeture → 0 place ouverte ; réouverture sans confirmation ; menu clavier (Échap rend le focus) ; renommage en doublon refusé puis renommage fictif ; suppression bloquée (principale / avec tables), annulée puis acceptée pour une salle vide fictive ; aucune barre de défilement horizontale ; cibles ≥ 44 px ; contraste ≥ 4,5:1 (badge, titre, méta, état actif, libellés) ; icônes Lucide locales ; hors connexion fail-closed ; rôle révoqué → démontage et liste historique restaurée ; aucune erreur JS.

## 5. Limites — non vérifié

- Pas de recette authentifiée sur DEV hébergé (aucun accès Supabase/Render dans cette mission) : intégration réelle dans l'accordéon Gestion, droits RPC Réception, et événement de révision restent à valider après raccord.
- Le composant n'est pas raccordé ; la rubrique séparée « Salles du service » reste en place.
- Pas de script `package.json` ajouté (hors périmètre d'écriture) ; lancer la recette avec la commande ci-dessus.
- `docs/RELEASE_TRACKER.md` est réservé pour cette mission : entrée de registre à ajouter par Alfred lors du raccord.
- Icônes : le registre Lucide local ne contient pas `door-open`/`door-closed` ; utilisation de `circle-check`, `circle-dot`, `circle-x`, `circle-help`, `ellipsis` (présents). L'icône `door-open` de la rubrique séparée existante n'est pas rendue (constat, non modifié).

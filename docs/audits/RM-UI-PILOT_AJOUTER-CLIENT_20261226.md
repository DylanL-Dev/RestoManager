# LF-UI-PILOT — « Ajouter un client » raccordé, drapeau OFF (26 et 27/12/2026)

Base DEV `1535b1d`. Reprend le module #399 (`deb5b9f`) et les maquettes #398. **L'écran est raccordé au vrai point d'entrée Restaurant, mais livré OFF** : sans changement de la balise du drapeau, l'application se comporte comme avant. Aucun moteur, SQL, RPC, permission, workflow ni secret n'est modifié.

## 1. Fichiers

| Fichier | Rôle |
|---|---|
| `ui/add-client/add-client-model.mjs` | Saisie, bornes Restaurant, verdict obligatoire (`verdictFor`), requête |
| `ui/add-client/add-client-view.mjs`, `add-client.css` | Écran, réponses tardives, envoi unique |
| `ui/add-client/add-client-adapter.mjs` | Lien avec les moteurs existants |
| `ui/add-client/booking-form-bridge.mjs` | Lien avec `#bookingForm`, le maintien et la création existants |
| `ui/add-client/add-client-entry.mjs` | Point d'entrée et drapeau. OFF : ne charge rien d'autre |
| `ui/add-client/add-client-connect.mjs` | Ouverture et fermeture avec l'écran « Ajouter un client » |
| `ui/add-client/booking-account-guard.mjs` | Frontière de compte autour des RPC de maintien et de confirmation |
| `ui/add-client/add-client-mount.mjs` | Montage dans le panneau, repli |
| `tests/rm-add-client-{ux,adapter,raccord}.test.cjs` | 24 tests, inclus dans `npm test` |
| `tests/browser/rm-add-client-{ux,raccord,connect}.cjs` | Composant, montage direct, vrai point d'entrée |

Fichiers partagés, ajouts seulement : `v3-connected.html` (balise du drapeau et script d'entrée), `sw.js` (9 fichiers versionnés, nom de cache), `package.json` (tests navigateur dans la CI existante), `docs/RELEASE_TRACKER.md`. `service-v3.js` et `app-release.json` n'ont pas eu besoin de changer.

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

- **Verdict** absent, en erreur, malformé, d'une autre saisie ou de plus de 60 s : aucun envoi sur ce verdict. Le clic attend une relecture, 8 s au plus, pendant laquelle la saisie est verrouillée. Créneau toujours disponible : un seul envoi. Sinon : motif du refus, rien d'envoyé.
  - Motifs : créneau devenu indisponible (complet, chambre déjà réservée…), seuil d'arrivées pas encore reçu, vérification impossible.
  - Écran quitté ou compte changé pendant l'attente : rien ne part.
- L'adaptateur revérifie tout juste avant la création. Salle ou seuil inconnu : refus.
- **Changement de chambre ou de type** : l'heure reste affichée, mais son verdict ne vaut plus. Le commentaire du 24/12 proposait d'effacer l'heure. Je l'ai gardée, car une erreur de chambre après le choix du créneau obligerait à tout refaire.
- **Table** : « maintenue pour vous » seulement si `RestoBookingDraft.pinned()` le prouve, relu chaque seconde. Sinon « proposée ».
- **Textes** : nom 100, chambre `225` ou `225A`, allergies 500, notes 1000, couverts 1 à 50. Au-delà, refus avec le nombre de caractères. Rien n'est coupé.
- **Envoi unique** : double clic, puis verrou après succès. Résultat inconnu : tout nouvel envoi est bloqué jusqu'à la vérification existante.
- **Compte et établissement** : une page appartient au compte qui l'a ouverte. La garde vérifie le compte, l'établissement et le jeton avant chaque `booking_draft_v3` ou `booking_draft_status_v1`, puis à la réponse. Après un changement : aucun envoi, réponse tardive ignorée même si c'est un succès, champs vidés, page révoquée jusqu'au rechargement. Le maintien de l'ancien compte expire côté serveur.
- **Confirmation incertaine** : avant l'envoi, la clé est rattachée à un reçu « établissement + utilisateur + clé » dans l'onglet, sans donnée client. L'entrée d'origine n'est retirée qu'après relecture du reçu, et un reçu n'en écrase jamais un autre. Un autre compte ne le lit pas et n'envoie rien, même après un rechargement brutal.
- **Retour du bon compte** : l'écran vérifie le reçu avant toute nouvelle saisie. Enregistrée : message et bouton « Commencer ». Rien de créé : message, saisie à refaire. Inconnue : nouvelle réservation bloquée jusqu'à la réponse.
- **Pas de preuve relue, pas d'envoi** : il faut le reçu de l'onglet et la trace durable qui survit à sa fermeture. Stockage plein, refus ou écriture sans effet, la confirmation (avec ou sans promesse de table) est refusée avant l'appel. La saisie reste et un message demande de contrôler la liste.
- **Clé sans propriétaire** : déplacée avant le démarrage de `booking-draft.js`, jamais envoyée ni effacée. Chaque compte de l'onglet est averti une fois. Si le déplacement échoue, l'original reste intact mais illisible pour `booking-draft.js` dans cette page ; ni maintien ni confirmation tant qu'il n'est pas protégé.
- **Clé d'un autre compte ou établissement** : aucune RPC, même de lecture ou de libération.
- **Onglet fermé ou stockage effacé pendant une confirmation inconnue** : au retour du même compte, contrôle de la liste demandé avant toute saisie. L'état n'est ni deviné ni rejoué. Une trace locale (identifiants d'établissement et d'utilisateur, clé opaque) le permet, sans donnée client.
- **`?ajout=historique`** : ancien écran, mêmes protections.
- **Drapeau OFF** : la garde n'est pas chargée. S'il reste un reçu ou une trace de ce compte, un message demande de contrôler la liste.
- **Limites** :
  - Drapeau OFF, `booking-draft.js` relit toujours une clé sans propriétaire, comme aujourd'hui sur DEV. L'empêcher demanderait de le modifier ; le serveur refuse déjà un autre compte.
  - Un navigateur qui interdit le stockage local ne peut plus enregistrer de réservation avec cet écran.
  - Si la personne efface elle-même les données du site, le reçu et la trace disparaissent.
  - Garde illisible : l'ancien formulaire n'envoie que si l'onglet et la trace durable s'enregistrent. La clé reste alors sans propriétaire.
- **Mentions** (#393) : désactivées, avec le motif. Voir le point 3 ci-dessous.

## 4. Raccord, activation et retour arrière

**Drapeau** : `<meta name="restomanager-add-client" content="off">` dans `v3-connected.html`. Seul `on`, sur le canal `dev`, active l'écran. Ni l'URL ni le stockage ne peuvent l'activer.

**L'ancien formulaire reste ou revient si** : drapeau OFF, `?ajout=historique`, service non synchronisé, saisie déjà commencée, « Promettre les tables » actif ou non attesté, confirmation à reprendre, guide ouvert, compte changé, fichier illisible.

**Avant d'activer, sur accord distinct** : recette authentifiée sur DEV avec deux établissements fictifs, puis passage de la balise à `on`, note dans `app-release.json` et `restomanager-version`.

**Retour arrière** :
1. Écran activé : remettre la balise à `off`. Rien d'autre à défaire, aucune donnée ni structure n'est créée.
2. Lot complet : annuler le commit de fusion. DEV revient à `1535b1d`. Les onglets ouverts gardent leur version jusqu'au rechargement.
3. Des clés `restomanager_pending_booking_v1:…` peuvent rester dans l'onglet, et une trace dans le navigateur après une confirmation incertaine. Elles ne contiennent aucune donnée client.

**Mentions** : pour les activer, la confirmation doit renvoyer l'identifiant créé. La RPC du dépôt le renvoie déjà (`booking`), mais `booking-draft.js` ne le transmet pas.

## 5. Tests

- `npm test` : 896 tests, 894 réussis, 0 échec, 2 ignorés (déjà ignorés sans ce lot). Syntaxe : 493 fichiers, 0 erreur.
- **Vrai point d'entrée : 43 sur 43.** Page livrée, seule la balise du drapeau est servie à `on`. Serveur fictif en mémoire, qui lie chaque maintien à l'utilisateur et à l'établissement.
  - OFF : un seul petit fichier lu, client Supabase intact, ancien formulaire inchangé.
  - Changement de compte pendant maintien, libération et confirmation, avec jeton changé avant l'événement et réponse tardive. Puis arrivée de l'autre établissement et retour du premier.
  - Rechargement brutal sous un autre compte avant tout événement ou réponse : aucun appel avec la clé du premier compte, qui retrouve ensuite sa confirmation, sans doublon. Reçus multiples et entrée sans propriétaire.
  - Quota plein et écriture sans effet, sur tout le stockage, sur le seul reçu ou sur la seule trace durable ; clé impossible à déplacer sous un autre compte ; `?ajout=historique` ; retour à OFF ; onglet perdu ; garde illisible.
  - Clic pendant la vérification : double clic et mise à jour partagée, créneau pris par un autre poste, compte ou jeton changé, seuil jamais reçu, écran quitté.
  - Même utilisateur dans un autre établissement, réponse perdue et rechargement, double envoi, changement manuel de table, « Promettre les tables », guide, fichier illisible.
  - Téléphone portrait et paysage, tablette, PC, clair et sombre.
- Composant : 12 vues sur 12. Montage direct : 6 parcours sur 6.
- Sans la garde de compte, les tests de maintien et de libération échouent : ils la vérifient bien. Sans rattachement avant l'envoi, trois tests unitaires des reçus échouent ; sans mise à l'écart, le test de l'entrée sans propriétaire échoue.

| Téléphone | Tablette sombre |
|---|---|
| ![](RM-UI-PILOT_AJOUTER-CLIENT_assets/raccord-telephone-clair.jpg) | ![](RM-UI-PILOT_AJOUTER-CLIENT_assets/raccord-tablette-sombre.jpg) |

![Ordinateur](RM-UI-PILOT_AJOUTER-CLIENT_assets/raccord-pc-clair.jpg)

## 6. Risques et limites

- Aucun essai avec Supabase, sur un appareil réel, dans Safari ou Firefox, ni avec un lecteur d'écran.
- La garde enveloppe `rpc` sur le client partagé, drapeau ON seulement, pour ne pas modifier `booking-draft.js`. À terme, sa place naturelle est l'argument passé à `setupBookingDraft` dans `v3-supabase-booking.js`.
- Entre la dernière vérification du jeton et l'envoi, il reste un instant que le navigateur ne peut pas couvrir. Le serveur refuse alors la clé d'un autre utilisateur (`42501`).
- Drapeau OFF, l'ancien formulaire garde son comportement actuel, sans cette garde.
- Le guide « Ajouter une réservation » utilise toujours l'ancien formulaire.
- Le panneau garde son résumé « Nouvelle réservation » au-dessus du nouvel écran.
- Sur la version précédente (`16f995c`), 12 des 13 nouveaux scénarios échouent ; le dernier était déjà arrêté par `booking-draft.js`. Sans la preuve du reçu ou sans la mise à l'écart, les scénarios correspondants échouent aussi. Sur `7c9d2cb`, les quatre scénarios de trace durable échouent.
- Les scénarios de clic pendant la vérification échouent sur `c6025ab`.
- **Recette authentifiée (Alfred), rejouée localement** avec PostgreSQL, Auth et PostgREST réels ; seul le canal temps réel était simulé. Sa base n'a pas la colonne `arrival_limit_percent` : le seuil d'arrivées reste inconnu et l'écran refuse, comme l'ancien formulaire. Avec cette colonne ajoutée à la base jetable, la recette passe entièrement. La recette n'est pas modifiée ici.

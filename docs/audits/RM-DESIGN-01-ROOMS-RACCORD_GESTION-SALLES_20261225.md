# RM-DESIGN-01-ROOMS-RACCORD — raccord Gestion → Salles, seuil d'arrivée et accès rapide — 25/12/2026

- **Mission :** RM-DESIGN-01-ROOMS-RACCORD (suite de #406, instructions Dylan/Alfred du 25/12 12h56, run 51781437982) — rapport #247.
- **Base DEV :** `feature/v3-supabase-full-clone` @ `585f1e6` (inchangée au lancement et avant publication). Branche `claude/rm-design-01-rooms-ux` (tête de départ `6e05548`).
- **Fichiers touchés (réservation temporaire de la mission) :** `ui/service-rooms/*`, `service-v3.js` (RestoRush uniquement, L63–L420), `v3-connected-auth.js` (montage salles uniquement), `scripts/live-floor/module/modes.js` → `rm-livefloor.js` régénéré (`build.py`), `sw.js` (cache), tests, registre, ce rapport.
- **Non touchés :** session/PIN #366, claims/accompagnement #405 (`service-v3-express*.mjs`, `placement*`), formulaire #399/#400 (`service-v3.js` L460+), SQL/Edge/Auth, workflows, `v3-connected.html`, `app-release.json` (voir §6).
- Aucune fusion, aucun déploiement, aucune donnée réelle, MAIN/V3/PROD intacts.

## 1. Échec CI Mission 3 — `testRushRoomFocus` L1618 (cause prouvée, assertion inchangée)

- Constat : run 51778742759 / job 160072935142, `TypeError: Cannot read properties of null (reading 'width')` à `rm-ops-express.cjs:1618:59`. La colonne 59 désigne **`all.width`**, mesure prise *avant* le plein écran, à 1024×768 (aucune ligne PASS avant l'erreur). Même échec déjà observé le 23/12 sur une autre branche (run 51424355301, job 158900754083, SHA `172e744`) : défaut préexistant, indépendant de #406.
- Base et candidat : `rm-livefloor*.js` et `tests/browser/rm-ops-express.cjs` sont **identiques** entre `585f1e6` et `6e05548` (`git diff --quiet`) ; le candidat ne charge aucun de ses fichiers dans ce test.
- Cause : `render()` (Live Floor) remplace tous les nœuds de `#scene` (`innerHTML`) à chaque événement de `refreshEvents` (instantané, projection, placement, express, mentions…). Le test lisait `boundingBox()` une seule fois : un nœud détaché entre résolution et mesure renvoie `null`. Au démarrage à froid d'un runner CI, ces événements arrivent juste après le libellé « Service réel · synchronisé » (attendu en `attached`).
- Preuve : en injectant les 7 événements réels de `refreshEvents` (3 tours, 15 ms) juste après `waitFloorSource`, le test d'origine échoue **4/4** avec la même erreur (col. 59) ; le test corrigé passe **4/4**. Sans injection : 3/3 dans les deux cas.
- Correctif (`1ad6743`) : `settledBox()` mesure la géométrie stabilisée (deux lectures identiques d'un nœud visible, délai 5 s, erreur explicite sinon). Les assertions (≥ 44 px, agrandissement, cadrage, aucune écriture) sont inchangées ; l'attente de 600 ms est conservée.

## 2. Lecteur `arrival-basis` — course de `clear()` corrigée

- Avant : `clear()` vidait `pending`, mais une réponse antérieure (même révision) pouvait repeupler le cache, et son `finally` supprimait le **nouvel** in-flight.
- Après : compteur de **génération** (incrémenté par `clear()`/`stop()`), **identité** du pending (`pending.get(id) === own` avant suppression), réponse d'une génération obsolète ignorée (ni cache, ni `onChange`), délai de 15 s après refus/forme invalide pour qu'un rendu ne boucle pas sur la RPC (`clear()` autorise un nouvel essai immédiat).
- Tests ajoutés : clear pendant une requête (rouge sur l'ancienne version, vert maintenant), clear/reload, déconnexion (`stop`) pendant une requête, zéro = 0, inconnu → `arrivalLimit` `null`, pas de boucle RPC.

## 3. Seuil RestoRush sur la capacité ouverte (date/service exacts)

- `window.RestoArrivalBasis` (installé par `ui/service-rooms/arrival-basis-host.mjs`, même verrou DEV #384) :
  - **fb_admin** → `rm384_room_states_v1` (`capacity.open_seats`) pour le jour et le service ;
  - **Réception** → uniquement le RPC agrégé `rm384_reception_slot_capacity_v1` (openSeats à l'heure de début du service, `status: known`, fraîcheur vérifiée par `readCapacityEntry`) ; jamais de RPC salles ni d'interface salles ;
  - autre rôle, autre établissement, déconnexion ou changement de rôle : rien d'installé / lecteur arrêté.
- `service-v3.js` (RestoRush, sans toucher le formulaire #400) : `evaluate`, tableau de bord et frise utilisent `ceil(places ouvertes × %)` ; **zéro réel = 0** (toute arrivée « bloquée », barre pleine) ; **inconnu = `blocked:true, invalid:true, reason:'capacity_pending'`**, aucune limite inventée, aucune alternative proposée, `confirm()` refuse sans écrire et l'explique (« Capacité ouverte en cours de vérification… »). Sans lecteur (mode autonome, canal hors DEV, drapeau désactivé) : base historique inchangée.
- Le cache est vidé à chaque synchronisation (`restomanager:supabase-snapshot`), reconnexion et écriture confirmée sur le poste (`restomanager:room-state-changed`) : un état modifié sur un autre poste n'est jamais servi depuis l'ancien cache, même à révision égale.
- Minuit : la clé reste celle de `windowFor` (jour du service) ; l'instant Réception est le début du service sur son propre jour.

## 4. Gestion → Salles et accès rapide responsable

- `v3-connected-auth.js` : `connectRoomsBoardHost` monte les cartes dans la section existante « Gestion des salles » (liste historique masquée tant que monté). **Repli** : `?salles=historique` (ou `localStorage['restomanager.rooms.board']='historique'`) remonte la rubrique historique « Salles du service » à l'identique. À supprimer après preuve d'équivalence (recette hébergée Alfred).
- Les cartes relisent le serveur à chaque synchronisation et après une écriture confirmée sur le poste (sauf pendant un renommage/suppression, qui ne change pas les états et garde son message).
- Salle **désactivée** renvoyée par le serveur et absente du catalogue : n'est plus affichée « Salle non identifiée » (constat du montage réel, test ajouté). Une salle active inconnue reste affichée, inerte.
- **Accès rapide** (`ui/service-rooms/rooms-quick-access.mjs`) : même garde fb_admin que Gestion, même composant compact et même contrôleur #395 (révision exacte, relecture, engagements, aucune action de catalogue).
  - Live Floor : entrée « Salles du service » du menu responsable (`S.role === 'resp'`, service réel ; absente des postes employés) ; dialogue modal **dans l'arbre du Live Floor** (shadow DOM, plein écran natif) ;
  - Coup de feu : bouton « Salles » dans `.rmExpressActions`, ajouté par le module (aucune modification de `service-v3-express.mjs`, réservé #405).
  - `RestoDialog` étant sous la couche Live Floor (z-index), la confirmation Réserve/Fermer est **intégrée au dialogue** (alertdialog, Annuler par défaut, Échap annule puis ferme, focus rendu). Icônes dessinées nœud par nœud (`lucide.createIcons()` ne parcourt pas le shadow DOM).

## 5. Tests exécutés (résultats réels, environnement local, Chromium headless)

| Commande | Résultat |
| --- | --- |
| `npm run test:syntax` | `{"checked":443,"failed":0}` |
| `npm test` | 750 tests : 748 réussis, 0 échec, 2 ignorés (skip) |
| `node --test tests/rm-design-01-rooms-ux.test.cjs tests/rm-design-01-rooms-raccord.test.cjs` | 21 réussis, 0 échec |
| `node tests/browser/rm-ops-express.cjs --lf-rush-focus` | PASS (et 4/4 sous injection d'événements ; original 0/4) |
| `node tests/browser/rm-design-01-rooms-raccord.cjs` (montage réel) | PASS ×6 (voir ci-dessous) |
| `node tests/browser/rm-design-01-rooms-ux.cjs` | PASS (5 formats × clair/sombre, deux postes) |
| `node tests/browser/rm384-room-manager.cjs`, `rm384-room-manager-host.cjs` | PASS |
| `node tests/browser/rm-mobile-account-menu.cjs` | PASS (DEV alias, contrats en lecture seule) |
| `director-slot-form.cjs`, `weekly-ui.cjs` | PASS |
| `npm run test:mission2:browser` | 13/13 |
| `npm run test:mission3:browser` | 113/113 |
| `npm run test:display` (Chromium complet, `CHROMIUM_PATH`) | table-display, Express et RM-OPS : PASS ; Live Floor : 1er passage, `testLiveFloor` 834 px intermittent (L1124, `#pop`), PASS isolé 2/2 sur base **et** candidat ; 2e passage complet `test:live-floor:browser` : **rc=0** |
| `testFullscreenServiceModes` avec le *headless shell* local | échec identique sur la base `585f1e6` (plein écran natif refusé par ce binaire) ; PASS avec le Chromium complet |
| `python3 scripts/live-floor/build.py --check` | OK |

Recette isolée du **montage réel** (`v3-connected.html` servi depuis le dépôt sur l'origine DEV exacte par routes locales, WebSocket fermés, serveur #395 fictif en mémoire) :
1. fb_admin : cartes montées dans Gestion → Salles, rubrique séparée absente, liste historique masquée ; seuil **61** (86 places ouvertes × 70 %) lu via #395 pour le jour/dîner ; « Salon » en réserve depuis les cartes (confirmation, révision `1`, relecture) → seuil **40** sur le même poste, tableau de bord identique ; toutes salles fermées → **0** et arrivée bloquée ; lecture refusée → `capacity_pending`, arrivée bloquée.
2. Repli `?salles=historique` : rubrique historique montée, cartes absentes, liste non masquée.
3. Accès rapide Live Floor : 390×844 clair, 844×390 sombre, 834×1194 sombre, 1194×834 clair, 1440×900 sombre — dialogue dans le shadow root, contenu dans l'écran, cibles ≥ 44 px, aucune action de catalogue, annulation sans écriture, fermeture confirmée, Échap rend le focus au menu, pas de débordement horizontal.
4. Coup de feu (1194×834 sombre) : bouton d'en-tête, dialogue, fermeture, focus rendu.
5. Réception (instantané partagé) : seuil **61** via `rm384_reception_slot_capacity_v1` uniquement ; aucun appel `rm384_room_states_v1`/`set_room_state`, aucune interface salles.
6. Deux postes : A met « Terrasse » en réserve depuis Live Floor (seuil 61 → 44), B garde 61 jusqu'à la synchronisation puis passe à 44 ; B rouvre depuis Gestion (révision `2` envoyée), les deux postes reviennent à 61.

Captures (non versionnées) : `test-results/rm-design-01-rooms-raccord/`.

## 6. Limites — non vérifié / à faire par Alfred

- Pas de recette authentifiée sur DEV hébergé (aucun accès Supabase/Render) : droits RPC réels, temps réel entre postes et révision serveur restent à valider en recette hébergée.
- La frise RestoRush garde **une** limite (service du créneau courant) pour ses 3 lignes ; si les lignes couvrent deux services, la limite affichée est celle du premier (comportement antérieur conservé).
- L'aperçu du curseur de réglage (`service-v3.js` L420/L443, « pour N places ») reste sur la capacité physique : réglage du pourcentage, non lié à une date/un service.
- Formulaire (#400) : avec `capacity_pending`, la ligne d'aide L952 affiche encore `undefined / undefined` (même défaut que l'état `shared_limit_pending` existant, corrigé par `describeLoad` dans #400). À intégrer dans #400 : traiter `reason:'capacity_pending'`. Non modifié ici.
- `app-release.json` non modifié : la version doit être identique à la balise `restomanager-version` de `v3-connected.html` (hors fichiers réservés, test `rm014`). Entrée de publication à ajouter lors de la publication.
- Le navigateur a tenté une connexion directe vers l'hôte DEV pendant la recette (refusée par le proxy de l'environnement, aucun contenu échangé) ; toutes les requêtes de page sont servies localement.


## Reprise Alfred — garde de capacité et livraison candidate (25/12)
- Fin effective du raccord confirmée par Dylan à 15h56. Base candidate exacte da914bc, DEV 585f1e6. Aucun conflit de session. Les propositions de revue (33 assertions isolées, cache simulé 24/24) sont consolidées : lecteur requis dans le shell connecté, instant Réception résolu avant pending, frise avec limite propre à chaque service, zéro distinct d’inconnu, retrait de la disponibilité périmée, réglage en % de capacité ouverte. Message de l’ancien formulaire uniquement rendu compatible avec état invalide, sans importer #400 ni #399.
- Versions nouvelles pour les entrées connectées et les dix modules/feuilles du lot ; cache interdit le repli du nouveau fichier vers un fichier non versionné. `app-release.json` et meta version candidat alignés. Rubrique historique conservée jusqu’à preuve d’équivalence.
- Tests de régression ajoutés : lecteur requis absent, instant invalide puis valide, limites par service, capacité inconnue/zéro, cache exact aux deux racines. Aucun SQL, Auth, Edge, workflow ou droit modifié. Recette authentifiée et contrôles du nouveau SHA restent requis ; **non publié sur Render DEV à ce stade**.

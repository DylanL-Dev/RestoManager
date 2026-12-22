# RM-RECEPTION-UX-FINAL — Espace Réception raccordé, fidèle à la maquette #361 (22/12/2026)

Ticket [#360](https://github.com/DylanL-Dev/RestoManager/issues/360) (P0, retour terrain du 22/12). Base DEV `9f55f7b` (revérifiée avant livraison). Branche `claude/rm-reception-ux-final`, PR brouillon vers DEV. **Aucune fusion, aucun déploiement, aucune migration hébergée, aucun accès à une base partagée.** MAIN, V3, Supabase PROD et DNS non touchés.

## 1. Ce qui change dans l’application réelle

| Exigence #360 | Livré | Source de vérité |
| --- | --- | --- |
| Quatre espaces #361 : Suivi, Nouvelle réservation, Disponibilités, Notifications | Navigation dédiée (colonne sur PC, onglets sur tablette et téléphone), badge des non lues, `Alt+N` | `ui/reception/reception-space.mjs` |
| Sélection jour / déjeuner / dîner | Pastilles *Aujourd’hui / Demain* + date ; services du jour avec leurs horaires réels, « Fermé » si le service n’ouvre pas | `ReservationEngine.getShiftsForDate` / `isServiceOpen` (moteur existant) |
| Créneaux intelligents cliquables, plus de champ horaire brut | Grille de créneaux au pas de 15 min de l’écran Restaurant, jamais passés ; `input[type=time]` supprimé en création **et** en modification | `service-slots.mjs` (énumération seule) + `RestoAvailability.allowedAlternative` |
| Créneaux réellement disponibles, jamais de capacité inventée | Chaque créneau porte l’état renvoyé par `reception_availability_v1` (#372) : Disponible, Complet, Chambre déjà réservée, Fermé, À vérifier / À revérifier. **Aucun nombre de places affiché** | `slot-board.mjs` → `gateway.evaluateSlots` (lots de 8) |
| État général distinct de la compatibilité d’un groupe | « État général » du service (vérification à 1 couvert, sans chambre) affiché dès l’ouverture, séparé de « Pour N couverts, chambre X : … » | idem, deux évaluations serveur |
| Alternatives automatiques vérifiées | Sur un créneau complet ou refusé à la confirmation : alternatives du moteur (`ALTERNATIVE_OFFSETS`) revérifiées par le serveur ; la saisie est conservée | `engine-adapter.mjs` (inchangé) |
| Confirmation atomique / idempotente, concurrence | Inchangé : clé de saisie stable jusqu’au succès, revalidation serveur ; refus → grille revérifiée + alternatives | `server-gateway.mjs`, `reception_confirm_booking_v1` |
| Hors connexion / états périmés | Bandeau « consultation seule » avec dernière synchronisation ; créneaux « À revérifier » hors ligne ou après 2 min ; écritures coupées ; reprise au retour réseau | `reception-space.mjs` |
| Allergies distinctes des notes | Champ « Allergies et intolérances » (prioritaire) distinct de « Consignes », en création et modification ; transmis par le contrat existant (`ALLERGIES À VÉRIFIER :` dans les consignes, lu par la fiche Restaurant, Live Floor et Coup de feu). Longueur bornée pour ne jamais tronquer l’allergie | `booking-flow.mjs`, `connected.mjs` (`encodeBookingDetails`) |
| VIP (Crown), Habitué (Star), Anniversaire (Cake), mariage (Heart), autre occasion (PartyPopper + précision), cumul VIP/Habitué | Champ « Informations optionnelles » et badges réutilisant `lf-guest-mentions*` (#377/#382) ; allergies toujours en premier ; libellés textuels | `mentions-gateway.mjs` + composants existants |
| Pas de persistance simulée | Tant que les RPC privées ne sont pas activées (`PGRST202`), le champ est **désactivé** avec « en attente d’activation » ; rien n’est gardé en mémoire ni en stockage local | `mentions-gateway.mjs` |
| La Réception ne voit ni ne pilote tables, rangs, fusions, Live Floor, Coup de feu | Lanceurs Live Floor / Coup de feu masqués dans l’espace Réception (CSS ciblé) ; `RestoScreens.request('live-floor')` reste refusé ; aucune donnée de table dans les réponses ni dans les arguments | `reception.css`, tests |
| PIN et droits serveur / établissement | Inchangés (socle #355/#367, RPC #372) ; tout refus `42501` fige l’espace et vide les données | — |

Fichiers : `ui/reception/` (réécriture de `reception-space.mjs`, `reception.css` ; ajouts `service-slots.mjs`, `slot-board.mjs`, `mentions-gateway.mjs` ; ajustements `booking-flow.mjs`, `server-gateway.mjs`, `availability-panel.mjs`, `reservations-view.mjs`, `connected.mjs`), `sw.js` (3 modules ajoutés au cache DEV, nom de cache renouvelé `-recux1`), tests dédiés, ce rapport, registre. **Non touchés** : moteur partagé, `service-rooms/` et propositions #384, permissions historiques, workflows, `ui/live-floor/*` (lus seulement), branding général.

## 2. Mentions client : proposition serveur séparée, NON activée

`supabase/proposals/rm-reception-ux-final/guest-mentions-private-v1.PROPOSAL.sql` (+ `ROLLBACK.sql`). Elle **remplace pour la Réception** la proposition historique publique `guest_mentions` (non appliquée, à ne pas appliquer telle quelle).

- Table `private.rm_guest_mentions_v1` (RLS active, aucun droit direct, hors publication Realtime) : une ligne par réservation, `revision` optimiste, suppression en cascade ; forme identique à `lf-guest-mentions.mjs` (v=1, aucune date de naissance, précision ≤ 80).
- `public.guest_mentions_read_v1(uuid[])` / `public.guest_mentions_write_v1(uuid, integer, jsonb)` (SECURITY DEFINER, `search_path=''`) : profil actif, établissement du compte ; Réception limitée aux réservations hôtel et à l’avant-installation ; Restaurant (`fb_admin`) sur tout son établissement jusqu’à l’installation. Révision périmée → `RM001` sans écriture. `public.reservations` n’est jamais modifiée.
- Repli : suppression des trois fonctions et de la table ; réservations conservées.

**Ce qui attend activation (décision Dylan/Alfred, DEV uniquement)** : appliquer la proposition sur Supabase DEV. Le client détecte l’activation seul (aucun redéploiement nécessaire côté Réception). **Synchronisation Live Floor / Coup de feu des mentions** : ces écrans lisent aujourd’hui `row.guestMentions` (colonne historique) ; leur raccord à `guest_mentions_read_v1` est une projection à faire après activation, dans une mission ciblée (non réalisée ici pour ne pas modifier les fichiers Live Floor gelés par #384/#377). Les **allergies**, elles, sont déjà synchronisées par le contrat existant.

## 3. Tests exécutés (résultats réels, données fictives, aucune base hébergée)

| Suite | Résultat |
| --- | --- |
| `npm run test:syntax` | 399 fichiers, 0 échec |
| `npm test` (unitaires, dont `tests/rm-reception-ux-final.test.cjs` nouveau) | 656/656 |
| `node tests/postgres/rm-reception-ux-final.cjs --local` (PostgreSQL 16 jetable, socket Unix, export DEV 10/11 + passerelle #372 + proposition) | 6/6 : droits et refus (anon, inactif, sans profil, autre établissement, client extérieur), création/modification/suppression versionnées et synchronisation Réception↔Restaurant, refus concurrent `RM001`, forme stricte (date de naissance, clés inconnues, précision), statuts, isolement Realtime/droits, cascade, repli puis ré-application |
| `node tests/postgres/rm-reception-370.cjs --local` (non-régression #372) | 9/9 |
| `tests/browser/rm-reception-connected.cjs` (**montage réel** dans `v3-connected.html`) | 10/10 : 390×844, 844×390, 834×1194, 1194×834, 1440×900 × clair/sombre, deux établissements (A avec mentions actives, B sans contrat). Disponibilités dès l’ouverture, service, créneau complet → alternative, allergies, VIP, réponse perdue puis réessai idempotent hors ligne, modification par créneaux (horaire actuel conservé, `p_start` nul), mentions Habitué + Autre occasion puis suppression, prévenir, annuler, notifications lues à l’ouverture, lanceurs Live Floor/Coup de feu absents, refus serveur qui fige l’espace, aucun argument table/établissement |
| `tests/browser/rm-reception-server.cjs` (espace sur RPC simulées) | 6/6 (3 supports × 2 thèmes) : 4 espaces + badge, état général sans couverts, créneaux passés absents, « Réserver » depuis Disponibilités, compatibilité groupe/chambre, **créneau pris depuis un autre poste entre vérification et confirmation** → refus, grille revérifiée, alternative, une seule réservation ; hors connexion « À revérifier » ; mentions désactivées sans contrat ; cibles ≥ 44 px ; pas de défilement horizontal ; aucune requête externe |
| `rm-reception-space.cjs`, `rm-reception-availability-panel.cjs` | 6/6 chacun |
| Non-régression Restaurant : `rm013a-management.cjs`, `rm-livefloor-final.cjs`, `rm-livefloor-persistence.cjs`, `rm-release-05-cache.test.cjs` | réussis |

## 4. Comparaison maquette #361 ↔ montage réel

Captures réelles : [`rm-reception-ux-final/captures/`](rm-reception-ux-final/captures/) (24 JPEG, `pc|tablette|telephone` × `clair|sombre` × `02-suivi`, `03-alternatives-complet`, `06-disponibilites`, `07-notifications`), régénérables avec `RM_CAPTURE_DIR=… node tests/browser/rm-reception-connected.cjs`. Maquette : [`../design/rm-reception-ux/captures/`](../design/rm-reception-ux/captures/) (mêmes suffixes).

Écarts volontaires :
- **Places restantes en couverts** (maquette) **non affichées** : le contrat serveur #372 ne renvoie qu’un état par créneau ; afficher un nombre serait inventer une capacité. Une lecture fiable des couverts restants relève de #384 (capacité réelle, réservée à Alfred) : dépendance signalée, aucun fichier #384 touché.
- Navigation téléphone en onglets en haut (et non en barre basse) : la barre basse du shell existe déjà ; deux barres basses se superposeraient.
- Barre de session (Verrouiller / Changer d’utilisateur) : fournie par le shell #367, non dupliquée.
- Bouton « Confirmer la réservation » (libellé existant) au lieu de « Vérifier et réserver » : la vérification a lieu au choix du créneau et à la confirmation.

## 5. Limites et non vérifié

- Supabase DEV hébergé non utilisé : l’état réel d’activation des RPC #372 sur DEV n’a pas été vérifié ici (repli historique conservé si absentes).
- Mentions : non persistantes tant que la proposition n’est pas appliquée ; projection Live Floor / Coup de feu à raccorder ensuite (§2).
- Charge serveur : une sélection de service déclenche deux évaluations (état général + groupe), soit 2 à 4 appels de 8 instants ; actualisation seulement à l’ouverture d’un espace, au changement de saisie, au retour réseau ou après péremption (2 min).
- Non vérifié : appareils physiques (Safari iPadOS, Android), lecteur d’écran, recette multi-postes réelle sur DEV.

Rapport destiné à Alfred (contrôle) et Dylan (approbation avant Render DEV). Suivi global : [#247](https://github.com/DylanL-Dev/RestoManager/issues/247).

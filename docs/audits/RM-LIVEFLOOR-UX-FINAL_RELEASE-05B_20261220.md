# RM-LIVEFLOOR-UX-FINAL · RM-RELEASE-05B — Barre plein écran, Réservations attendues, Passage dans Live Floor, informations client

- Ticket : [#371](https://github.com/DylanL-Dev/RestoManager/issues/371) (complément du 20/12, commentaire 7885982785). Coordination : [#247](https://github.com/DylanL-Dev/RestoManager/issues/247).
- Base DEV : `6d9ba4d` (#374). PR brouillon indépendante vers `feature/v3-supabase-full-clone`.
- Agent : Claude Code. Aucune fusion, aucun déploiement, aucune donnée réelle, aucun changement Supabase hébergé, aucune modification V3 / MAIN / PROD. Ne bloque pas 05A.1.

## 1. Ce qui est livré (modules Live Floor dédiés, non raccordés)

Tous les fichiers sont **nouveaux** ; aucun fichier existant n'est modifié.

| Fichier | Rôle |
| --- | --- |
| `ui/live-floor/lf-toolbar.mjs` | Barre plein écran : [Quitter, Plan/Planning] · **recherche centrée** · [Salle, zoom −/+, Accueillir]. Dispositions `phone-portrait` (2 rangées), `phone-landscape` (1 rangée basse, recherche repliable), `tablet-portrait`, `tablet-landscape`, `desktop`. `searchFloor` (numéro « 12 / T12 », nom sans accents), `clampZoom` (50–300 %). |
| `ui/live-floor/lf-expected-panel.mjs` | Panneau **« Réservations attendues »** séparé de **« Clients sans réservation »** ; commande autonome **« Accueillir un client sans réservation »** (Lucide `UserPlus`) en tête de panneau, jamais dans une fiche. Alertes (arrivé sans table, retard, attendu maintenant, imminent), rangs, prévisions conservés ; filtre « Mon rang » (les arrivées sans table restent visibles). Sans droit : commande désactivée avec sa raison. |
| `ui/live-floor/lf-passage.mjs` | **Passage embarqué** : contrôleur + feuille. Réutilise l'adaptateur existant `createLiveAdapter` (`walkAvailability`, `walkOptions`, `previewWalk`, `walkIn`) au-dessus de `RestoPlacement` / `placement-gateway.js`. Pas de bascule Coup de feu, pas de reprovisionnement ni de duplication du moteur. Aperçu moteur relu juste avant l'écriture (aucune installation sans capacité réelle), révision/périmètre revérifiés par la passerelle. Salle, zoom, cadrage et plein écran capturés à l'ouverture et **restaurés après validation, échec ou annulation, y compris après la resynchronisation**. Droits : `rights.canWelcome` (serveur), tables du rang uniquement en « Mon rang ». Changement de poste pendant la saisie → abandon sans écriture. |
| `ui/live-floor/lf-guest-mentions.mjs` | Modèle et **contrat lecture/écriture** : VIP (Crown dorée) et Habitué (Star bleue) indépendants et cumulables ; une occasion parmi Anniversaire (Cake), Anniversaire de mariage (Heart), Autre occasion (PartyPopper, précision facultative ≤ 80 car.). Aucune date de naissance (toute clé de date est ignorée). Allergies toujours en premier. `createMentionsStore` **refuse d'écrire** sans persistance serveur déclarée (`MENTIONS_NOT_PERSISTED`). |
| `ui/live-floor/lf-guest-mentions-ui.mjs` | Badges (fiche, attendus, Coup de feu, détails), pastilles de plan en coin (ne masquent ni numéro, ni rang, ni état, ni alerte ; « +n » au-delà de 2), champ « Informations optionnelles » (bascules `aria-pressed`, groupe radio). |
| `ui/live-floor/lf-icons.mjs` | Tracés Lucide. `crown`, `cake`, `heart`, `party-popper`, `maximize`, `minimize`, `zoom-in`, `zoom-out`, `map`, `triangle-alert`, `clock`, `shield-alert` **manquent** dans `lucide-local.js` (1.79.0) : tracés publics Lucide (ISC) repris ici, à ajouter au registre au raccord. |
| `ui/live-floor/lf-final.css` | Styles `lfx-*` sur jetons `--rmds-*`, clair/sombre, cibles ≥ 44 px, mouvement réduit. |
| `supabase/proposals/rm-livefloor-ux-final/guest-mentions-v1.{PROPOSAL,ROLLBACK}.sql` | **Migration minimale proposée, non appliquée** (voir § 4). |
| `tests/rm-livefloor-final.test.cjs`, `tests/browser/rm-livefloor-final.cjs`, `tests/browser/fixtures/rm-livefloor-final.html`, `tests/fixtures/rm-livefloor-final.fixtures.mjs` | Tests sur données fictives. |

## 2. Vérification des champs existants (avant VIP / Habitué / occasions)

- `public.reservations` : aucune colonne VIP, habitué, occasion ni date de naissance (migrations DEV parcourues). Les seules informations client libres sont `notes` (avec encodage `ALLERGIES À VÉRIFIER :` et balises hôtel/extérieur dans `reservation-details.js`) et `guest_request_notes` (web).
- `rm-livefloor-data.mjs` lit `row.vip` / `row.isVip`, mais `service-snapshot.js` ne les produit jamais : l'affichage VIP actuel de Live Floor n'apparaît qu'en simulation.
- Conclusion : **aucun champ n'existe**. Pas de détournement de `notes` (risque d'altérer l'historique et la règle « allergies »), pas de persistance simulée. Les composants et le contrat sont prêts ; la persistance attend la migration § 4.

## 3. Cartographie des fichiers partagés (vérifiée au démarrage et avant push)

| PR | État | Fichiers communs avec cette PR |
| --- | --- | --- |
| #367 Codex/Claude — sessions personnelles | ouverte | **aucun** (touche `v3-connected.html`, `sw.js`, `v3-connected-auth.js`, `ui/employee/*`, `package.json`, `docs/RELEASE_TRACKER.md`…) |
| #365 — changement de table dans le rang | ouverte | **aucun** (`ui/employee/*`, `rm-employee-gateway`, `employee-station.html`…) |
| #372 — Réception raccord serveur | ouverte | **aucun** (`ui/reception/*`) |
| #373 05A.1 / #374 RM-DESIGN-03 | fusionnées dans la base `6d9ba4d` | — |

Conséquence : `docs/RELEASE_TRACKER.md` et `package.json` (modifiés par #367) **ne sont pas touchés** ; l'entrée de registre et la commande de test à ajouter sont fournies ci-dessous pour intégration séquentielle par Alfred.

## 4. Migration minimale éventuelle (non appliquée)

`supabase/proposals/rm-livefloor-ux-final/guest-mentions-v1.PROPOSAL.sql` :

- `alter table public.reservations add column if not exists guest_mentions jsonb` — nullable, sans défaut, aucune réécriture de ligne ;
- contrainte de forme `{v:1, vip:bool, regular:bool, occasion:null|'birthday'|'wedding'|'other', occasion_note?:1–80 car. si 'other'}`, aucune autre clé (donc aucune date) ;
- RPC `public.set_guest_mentions_v1(p_revision, p_id, p_version, p_mentions)` → `private.…` (`security definer`, verrou `private.lock_express_service_v1`, contrôle `edit_version`, n'écrit que `guest_mentions` + nouvelle version). Propriétaire de la fonction privée à aligner sur le motif `rm-ops-04` (`resto_service_writer`). Droits par rang à brancher après #367/#365.
- Retour arrière : `guest-mentions-v1.ROLLBACK.sql` (perte des seules mentions saisies).
- **Non testé sur PostgreSQL** dans cette mission (proposition uniquement) : à valider sur conteneur isolé (`tests/postgres/*`) avant toute autorisation.

## 5. Raccord séquentiel à faire (après #367, sur autorisation)

1. **Lucide** : ajouter les 12 tracés listés au § 1 à `lucide-local.js`.
2. **Live Floor (`scripts/live-floor/prototype` + `build.py` → `rm-livefloor.js`)** :
   - remplacer la barre plein écran par `toolbarHTML` (injection de `lf-final.css` dans le Shadow DOM) ; brancher `data-lfx-*` sur `roomF`, `view`, zoom (`setZoom` existant), plein écran (`planFull`/`fullExit`) et la recherche (`searchFloor` → surbrillance `.tb[data-id]`) ;
   - remplacer le panneau Arrivées par `expectedPanelHTML(splitArrivals(floorReservations(...)))` ; garder `serviceTableActions` / alertes actuelles ;
   - remplacer `openService(null…)` du bouton Passage (aujourd'hui `bridge.service` → `RestoExpressFloor.open` → `ui.showExpress(true)`, c.-à-d. bascule Coup de feu) par `createPassageFlow` ; `view.get/set` = `{room: roomF, zoom, panX, panY, fullscreen: planFull}`.
3. **`rm-livefloor-connection.mjs`** : exposer au composant `bridge.passage = {adapter: createLiveAdapter({read: readLive}), read: readLive, synchronize}` où `readLive` est l'instantané Express existant et `synchronize` la synchronisation déjà utilisée par `leave()`. `rights.canWelcome` : aujourd'hui `!bridge.employee` (fb_admin) ; demain les droits serveur de #367/#365. `scopeKey` : `scope()` existant + identifiant de poste (#367).
4. **Badges Coup de feu / détails** : `badgesHTML` dans `rm-coupdefeu.js` et la fiche réservation — fichiers partagés, à faire **après** accord (hors périmètre de cette étape).
5. **Lecture des mentions** : après migration, `service-snapshot.js` mappe `guest_mentions` → `guestMentions` ; `rm-livefloor-data.mjs` passe `mentions: readGuestMentions(row).mentions` (et retire la lecture morte `row.vip`).
6. **Cache** : nouvelles URL versionnées dans `sw.js` / `v3-connected.html` (fichiers #367) — à faire au moment du raccord.
7. **Registre** (`docs/RELEASE_TRACKER.md`, entrée à insérer sous le titre) :

   > ### RM-LIVEFLOOR-UX-FINAL — Barre plein écran, Réservations attendues, Passage Live Floor, informations client — CANDIDAT DEV (20/12/2026)
   > - [#371](https://github.com/DylanL-Dev/RestoManager/issues/371), base DEV `6d9ba4d`. Modules isolés `ui/live-floor/*` non raccordés ; Passage sur l'adaptateur et le moteur existants sans Coup de feu ; mentions VIP/Habitué/occasions prêtes, persistance en attente de la proposition `guest-mentions-v1` (non appliquée). [Rapport](audits/RM-LIVEFLOOR-UX-FINAL_RELEASE-05B_20261220.md).

8. **Script npm** (dans `package.json`, après #367) : `"test:live-floor-final:browser": "node tests/browser/rm-livefloor-final.cjs"`.

## 6. Tests exécutés (résultats réels, environnement cloud, 20/12/2026)

| Commande | Résultat |
| --- | --- |
| `node --test tests/rm-livefloor-final.test.cjs` | **14/14** |
| `npm run test:syntax` | 365 fichiers, 0 échec |
| `npm test` | **626/626** |
| `CHROMIUM_PATH=/opt/pw-browsers/chromium node tests/browser/rm-livefloor-final.cjs` | **13 scénarios OK** (6 formats × clair/sombre + fiche/droits) |

Couverture :

- **Moteur réel** (smart-placement-engine + placement-gateway + createLiveAdapter) sur le service chargé fictif de **192 couverts** (`tests/fixtures/rm-ops-05.cjs`) : parcours complet (RPC existante `express_named_walkin_v1`, aucune nouvelle API), options limitées à la salle affichée et validées par l'aperçu, annulation sans écriture, table prise entre aperçu et validation → `STALE` sans écriture, service fermé pendant la relecture → `OUT_OF_SERVICE`, données périmées → aucune option, rôle non autorisé → `FORBIDDEN` sans écriture, « Mon rang » limité au rang, changement de poste → abandon sans écriture ; contexte (salle, zoom, cadrage, plein écran) restauré après synchro.
- **Mentions** : création, modification, suppression (→ `NULL`), cumul VIP/Habitué, occasion unique, précision bornée, date de naissance ignorée, allergies en premier, échappement HTML, refus d'écriture sans persistance.
- **Navigateur** (390×844, 844×390, 768×1024, 1024×768, 1280×800, 1440×900 ; clair/sombre ; tactile < 1280) : pas de défilement horizontal, zones de barre sans chevauchement, recherche centrée à ±2 px (tablette paysage/PC), barre ≤ 64 px (≤ 60 px en paysage téléphone), plan prioritaire, cibles ≥ 38 px (boutons de barre 44 px), recherche → surbrillance T12, 48 lignes de service chargé, commande UserPlus unique et hors fiche, allergie en premier, pastilles hors numéro de table, axe-core WCAG 2.1 AA sans violation sérieuse/critique (plan et feuille Passage), Passage → +1 client sans réservation et contexte conservé, annulation sans ajout, aucune erreur console. Fiche : modification puis suppression des mentions (persistance **de test** explicite `?persist=fictif`), Enregistrer désactivé sans persistance, Réception sans droit, serveur·se rang A limité à T1–T8.

Captures : `docs/audits/assets/rm-livefloor-ux-final/` (plan PC clair, tablette paysage sombre, téléphone portrait clair, téléphone paysage sombre, Passage téléphone sombre et tablette clair).

## 7. Points ouverts à la livraison des composants isolés

- Raccord réel dans `rm-livefloor.js` / `rm-livefloor-connection.mjs` (§ 5) puis recette sur DEV hébergé : gestes tactiles de zoom/pan réels, plein écran natif (API Fullscreen) sur iPad/Android, synchro Realtime multi-appareils.
- Persistance et synchronisation multi-appareils des mentions : dépend de la migration § 4 (non appliquée) et de son test PostgreSQL.
- Badges dans Coup de feu et la fiche détaillée (fichiers partagés, étape suivante).
- Droits par rang côté serveur pour le Passage : dépend de #367/#365.
- La suite existante `tests/browser/rm-livefloor-persistence.cjs` n'a pas été relancée ici (elle ne lit pas `CHROMIUM_PATH` et aucun fichier qu'elle couvre n'est modifié).

## 8. Candidat de raccordement DEV

La branche `codex/rm-release-05b-livefloor` part de DEV `18b8cb7`, avec #367, #380 et #381. Elle reprend le commit `c2afcc0` de #377. La réservation des fichiers et la réponse d’Alfred sont consignées sur [#377](https://github.com/DylanL-Dev/RestoManager/pull/377#issuecomment-7890929603).

- La barre reprend la disposition de #377 et déplace le champ de recherche existant. Les résultats, le raccourci clavier, le zoom, le cadrage, la sortie native et le repli restent disponibles. Le panneau affiche les attendus et les passages séparément. La recherche, le plan et ses plateaux SVG restent compatibles avec #380. Le traitement de la seconde d’installation de #381 est conservé.
- En plein écran, la commande autonome de la barre et du panneau ouvre une feuille Live Floor. Elle utilise `createLiveAdapter`, l’aperçu du moteur et sa confirmation serveur, avec la limite de 40 couverts de Coup de feu. Un résultat réseau incertain demande une vérification du plan avant une nouvelle saisie. Le panneau hors plein écran conserve le parcours « Passage sans réservation » et sa consultation du premier créneau. Les actions existantes de la fiche de table restent disponibles, dont le Passage par chambre du parcours historique.
- Les mentions sont disponibles sur le plan, dans le panneau, dans les fiches Live Floor et dans Coup de feu. L’instantané partagé lit la colonne lorsqu’elle est présente. La version effective retournée par la base et la révision serveur protègent l’écriture concurrente. Le signal de révision existant propage les modifications. Hors schéma activé, la saisie des mentions est fermée ; les notes et les allergies gardent leur stockage actuel.
- Le Passage et l’écriture des mentions exigent les droits Restaurant existants. Un affichage « Mon rang » sans tables autorisées n’ouvre aucune action. Le socle employé #367 et la réaffectation #365 restent indépendants. Les mentions sur poste employé demanderont une projection filtrée par la session du poste. La simple présence des droits #365 ne doit activer ni le Passage ni l’écriture des mentions.

### Proposition Supabase

Lire `guest-mentions-v1.PROPOSAL.sql` avec son `ROLLBACK`. La proposition verrouille la révision du service, contrôle l’établissement et la journée de service, vérifie les quatre champs JSON obligatoires et renvoie la version issue du déclencheur existant. Le repli retire la colonne et ses valeurs. Il conserve les réservations, l’affectation des tables et les allergies. Un export des mentions est à prévoir si leurs valeurs doivent être conservées avant un repli approuvé.

Vérification du catalogue Supabase DEV en lecture seule : verrou du service, RPC de Passage nommé et contrôle des horaires hebdomadaires présents. La colonne et la RPC des mentions sont absentes du catalogue hébergé. Les applications et retours arrière ont lieu uniquement dans les suites PostgreSQL jetables.

### Fichiers réservés à Alfred

1. Après l’intégration séquentielle des travaux sur le shell, versionner l’import `rm-livefloor-connection.mjs` de `v3-connected.html` et son import de `rm-livefloor.js`. Coordonner le suffixe de `rm-livefloor-data.mjs`, de `service-v3-express-data.mjs`, de `service-v3-express.mjs` et de `service-snapshot.js` avec leurs importeurs (`service-v3-screens.js`, `v3-connected-auth.js` et les points d’entrée poste concernés). Conserver les suffixes et entrées des correctifs précédents jusqu’à la bascule du service worker.
2. Dans `sw.js`, faire correspondre les URL exactes des modules versionnés au shell. Précacher aussi `lf-toolbar.mjs`, `lf-expected-panel.mjs`, `lf-passage.mjs`, `lf-guest-mentions.mjs`, `lf-guest-mentions-ui.mjs`, `lf-icons.mjs` et `lf-final.css` sous `ui/live-floor/`. L’injection Shadow DOM est construite par `scripts/live-floor/build.py`. Le CSS autonome sert aux badges Coup de feu. Incrémenter la clé du cache après coordination avec #372 et contrôler un démarrage à froid puis une mise à jour avec cache chaud.
3. Registre proposé : **RM-RELEASE-05B — Barre plein écran, Passage et mentions Live Floor — CANDIDAT DEV**, lié à ce rapport et à #377. Alfred garde la publication et la recette du SHA servi par Render DEV.

### Commandes de recette

```sh
python3 scripts/live-floor/build.py --check
npm run test:syntax
npm test
node tests/postgres/rm-livefloor-guest-mentions.cjs
node tests/browser/rm-livefloor-final.cjs
node tests/browser/rm-05b-fullscreen-forms.cjs --lf377
npm run test:rm05b:browser
npm run test:live-floor:browser
```

La recette du shell utilise deux contextes authentifiés fictifs et une frontière serveur simulée pour le navigateur. Les essais SQL vérifient les rôles, la projection entre établissements, les versions, la forme JSON, le signal de révision et le repli. La validation sur appareils physiques et sur Realtime DEV suit l’activation autorisée.

La génération, la syntaxe (374 fichiers) et les 634 tests unitaires passent. Les 13 scénarios des composants isolés et les 7 formats du shell passent sur Chromium, du PC au téléphone de 320 px. Les essais vérifient aussi la création et l’effacement d’une mention entre deux sessions, sa persistance après rechargement et son absence dans un autre établissement. La suite de persistance du plan et les suites PostgreSQL locales passent. La réaffectation #365 passe sur un arbre de vérification local combiné, obtenu sans fusion des branches. Le lanceur Realtime local a reçu une réponse HTTP 403 au téléchargement de `wal2json` avant le démarrage de la pile. L’essai des nouvelles mentions via Realtime reste à faire lors de la recette DEV.

## 9. Raccord après Réception et changement de table

- Base DEV exacte `91806c3` (#365, Réception #372 et Assistance #386 conservées). Fusion calculée localement sans conflit ; reprise des imports de Live Floor, Coup de feu et de l’instantané, et précache DEV de leurs URL exactes. L'installeur conserve les versions Réception et refuse de dépanner un module du nouveau lot hors connexion avec une version non versionnée. L'identifiant de version du shell correspond au manifeste.
- Contrôles locaux : génération Live Floor reproductible, tests PWA sur deux chemins (racine et préfixe, ancien cache simulé), 650 tests unitaires avec dépendances du verrou et 394 fichiers de syntaxe vérifiés. Chromium : 13 scénarios Live Floor, 6 vues plein écran et synchronisation simulée à deux postes, 10 vues Réception sur données fictives. Pas de preuve de publication, de recette sur un appareil physique ni de synchronisation hébergée à ce stade.
- **Mentions client persistantes : ne pas appliquer la proposition initiale.** Le contrat de lecture doit rester réservé aux responsables Restaurant de l’établissement. La proposition ajoute les mentions à une collection déjà partagée par des profils distincts et ne suffit donc pas à garantir cette restriction. Le futur repli doit désactiver les interfaces sans supprimer les mentions saisies. Aucun changement de schéma DEV n’a été réalisé pour ce lot.
- Recette à conduire : passage fictif de dix couverts depuis un poste Responsable, occupation sur un second poste et libération sans quitter le plein écran ; refus de double installation ; Réception et poste Serveur conservent leurs droits et parcours. Une fois le contrat serveur des mentions validé, vérifier saisie et retrait sur deux postes Restaurant distincts et absence côté Réception. Le changement de table dans son rang appartient au parcours Serveur #365.

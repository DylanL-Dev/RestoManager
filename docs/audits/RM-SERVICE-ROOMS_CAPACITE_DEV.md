# RM-SERVICE-ROOMS — Salles du service et capacité réelle

Socle préparatoire pour [#383](https://github.com/DylanL-Dev/RestoManager/issues/383), sur DEV `18b8cb7`. Les deux modules sont autonomes et les tests utilisent des établissements fictifs.

## État des salles

| État de la salle pour le service | Capacité nouvelle | Dossiers existants |
| --- | --- | --- |
| `open` (ouverte) | Tables actives éligibles au calcul | Les affectations et les occupations continuent de protéger leurs tables |
| `closed` (fermée) | Zéro | Consultation, accompagnement et libération à conserver dans leurs parcours existants |
| `reserve` (en réserve) | Zéro jusqu’à une ouverture explicite | Même protection que pour une salle fermée, avec un état distinct visible lors du raccordement |

La clé métier est **établissement, date de début du service en Europe/Paris, déjeuner ou dîner, UUID de la salle**. Un dîner qui franchit minuit garde la clé de la veille. L’état d’un déjeuner ne se transmet pas au dîner. Une salle active sans état explicite suit le catalogue existant, donc ouverte. Le pilote doit fournir l’état `reserve` de Prestige pour les services concernés. Le nom de la salle n’a aucun effet métier. Une salle désactivée dans le catalogue reste indisponible même si elle porte un état `open`.

`proposeRoomState` vérifie la provenance et la fraîcheur de l’instantané, le rôle Restaurant existant (`fb_admin`) et la révision attendue. Il renvoie une proposition de changement ou les motifs de refus. Une fermeture ou mise en réserve signale les tables occupées ou affectées, les engagements sans table résolue et les blocages actifs qui touchent le service. Une occupation reste reconnue après minuit et après sa durée théorique jusqu’à libération. Tant que le dossier est bloquant, une affectation existante protège sa salle sur la durée du service, y compris si l’heure prévue est passée. Une fermeture proposée ne libère aucune table, ne modifie aucune réservation et n’envoie aucune notification. Si une salle est déjà fermée ou en réserve, ses affectations continuent de compter pour le service et redeviennent des contraintes du moteur lors d’une ouverture.

La gestion des exceptions métier reste à arbitrer. Il faut une décision explicite pour déplacer ou maintenir un dossier lors d’une fermeture forcée, et pour définir un éventuel retour automatique d’une salle à l’état `reserve` après service. Le socle renvoie les conflits à résoudre et conserve les droits existants dans ces cas.

## Calcul et contrats réutilisés

Le calcul lit un instantané authentifié et complet pour un établissement. Les séances Restaurant et Réception obtiennent le même résultat à révision, créneau et taille de groupe identiques. Une session désactivée, un contexte de poste employé ou un établissement différent reçoit un refus. Le socle est une protection de projection en lecture et un calcul de proposition. Les contrôles d’identité et d’autorisation des mutations restent côté serveur au raccordement.

- `serviceFrame` de `service-v3-express-data.mjs` et `ReservationEngine.parisInstant` résolvent le service. L’hôte fournit les horaires réellement ouverts, par date locale, après résolution de l’horaire hebdomadaire, de la règle de week-end et des fermetures applicables. Il fournit le jour interrogé et celui qui précède pour reconnaître un dîner traversant minuit. Il utilise un instant absolu pour le créneau.
- `RestoSmartPlacement.walkInGroups` évalue les tables libres pendant toute la durée du repas. Il reçoit uniquement les tables actives des salles ouvertes, les réservations bloquantes de l’établissement et ses maintiens en cours. Les maintiens qui expirent au moment de lecture ne bloquent plus. Les créneaux contigus se touchent sans se chevaucher. Un engagement révisable ou sans table résolue laisse la disponibilité inconnue lorsque son intervalle chevauche le créneau. Une assignation indicative ou partiellement résolue ne crée pas de capacité.
- `RestoSmartPlacement.fusionGroups` vérifie les minima individuels et la compatibilité des fusions autorisées. Les fusions entre salles restent exclues par le moteur. Chaque table physique n’est comptée qu’une fois même si plusieurs options de fusion l’utilisent.
- Le seuil d’arrivée reprend la valeur partagée `arrivalLimitPercent` issue de `restaurant_hours`, la fenêtre horaire bornée par les heures d’arrivée du service et l’arrondi de `RestoRush`. Les arrivées restent à la charge de l’ensemble du service, y compris celles déjà promises en réserve. L’heure réelle d’installation est utilisée lorsqu’elle existe. Un seuil partagé manquant suspend l’estimation vendable. Aucune valeur de `localStorage` ne vient le remplacer. Une capacité ouverte nulle donne un seuil de zéro.

`physicalSeats` compte les places des tables actives des salles actives au catalogue, réserve et fermeture de service comprises. `openSeats` retire les salles fermées et en réserve. `freeSeats` retranche les tables prises ou promises sur le créneau, ainsi que les maintiens. `sellableSeats` borne ces places par le nombre d’arrivées encore admissibles selon le seuil. Pour la taille de groupe demandée, `compatible` signifie que le moteur a trouvé une table ou une fusion adaptée, et `canPropose` tient aussi compte du seuil. Ces valeurs sont des estimations pour un créneau et demandent une nouvelle validation lors de la confirmation. `null` indique une information inconnue.

### Forme des données d’entrée

- Contexte `actor` obtenu de la session authentifiée, avec `active`, `role` et `restaurantId`. Instantané `snapshot` avec `restaurantId`, `fresh`, `revision`, `observedAt` en millisecondes, `duration` en minutes et `arrivalLimitPercent`.
- Chaque ligne porte `restaurantId`. `rooms` expose un `id` permanent et l’état catalogue `active`. `tables` expose `id`, `roomId`, `number`, `active`, `capacity` et `capacityMin` si configuré. Les références aux tables passent par UUID. Les numéros sont traduits seulement à l’entrée du moteur après filtrage de l’établissement.
- `shifts` expose `day`, `lunch` et `dinner`, chacun avec `enabled` et, quand ouvert, `start` et `end` au format `HH:mm`. `roomStates` expose `day`, `key`, `roomId` et `state`. Les états de la salle sont saisis explicitement par service.
- `reservations` utilise les statuts historiques du moteur, `startsAt` ou `date` et `time`, la `duration`, les `guests`, `seatedAt` et `tableIds`. Les affectations `capacityRevisable` restent indicatives. `holds` expose `tableId`, `start`, `end` et `expiry` en millisecondes. `fusionLinks` expose `leftTableId` et `rightTableId`. Les collections peuvent être vides après autorisation et filtrage.

### Raccordements à coordonner avec Alfred

1. Alimenter un instantané cohérent depuis la révision partagée. Résoudre les ouvertures hebdomadaires et fermetures avant de passer les dates au socle. Conserver un lien UUID stable vers les salles et les tables. Vérifier les numéros, les références et les versions avant toute confirmation côté serveur.
2. À la Gestion des salles, afficher les trois états par service, permettre au rôle Restaurant d’ouvrir Prestige explicitement et présenter les conflits avant fermeture. La définition d’une persistence et de son retour arrière fait partie d’un lot ultérieur, ainsi que l’autorisation serveur, le verrou de révision par établissement et un contrôle concurrent du catalogue et des réservations.
3. Raccorder Live Floor #382 et Réception #372 au même résultat autorisé. Laisser les clients déjà installés et les dossiers promis accessibles dans leurs parcours. #365 continue d’appliquer ses droits et son périmètre de rang. Toute ouverture depuis un poste employé demande une décision produit et une autorisation serveur dédiées. Garder les couleurs d’état au niveau présentation, sans utiliser le nom de la salle comme clé.
4. Soumettre séparément la projection des tables admissibles aux parcours de réservation, de Passage et de changement de table, ainsi qu’au calcul partagé des seuils. Vérifier l’égalité entre l’aperçu et le contrôle serveur avant activation. Après coordination, aligner les imports et le cache dans le shell et ajouter l’entrée de registre. Ces fichiers restent réservés aux intégrations en cours.

Entrée de registre proposée : **RM-SERVICE-ROOMS — Salles ouvertes, fermées et en réserve — SOCLE DEV**, liée à #383 et au présent rapport.

## Vérification isolée

```sh
npm ci
npm run test:syntax
node --test tests/rm-service-rooms.test.cjs
node --test tests/booking-slot-capacity.test.cjs tests/reservation-engine.test.js tests/smart-placement.test.js tests/weekly-restaurant-hours.test.cjs
npm test
```

La matrice fictive couvre déjeuner, dîner, minuit, ouverture de Prestige, salle fermée, seuil d’arrivée, fusions, installations de la veille, promesses, maintiens, données périmées, droits et établissements partageant les mêmes numéros de table. La recette hébergée et la validation de la future écriture serveur dépendent du raccordement. Ce lot ne contient ni migration ni changement de workflow.

Résultats locaux sur DEV `18b8cb7` : 15 scénarios dédiés, 29 tests ciblés avec les suites existantes et 635 tests unitaires au total. Contrôle de syntaxe sur 366 fichiers, sans erreur.

## Reprise Alfred — contrat serveur isolé, 22 décembre 2026

Sur le dernier DEV `9f55f7b`, l'intégration locale du socle est sans conflit. Le nouveau contrat SQL est une **proposition non activable en l'état**, sous `supabase/proposals/rm-service-rooms/`. Il isole l'état par établissement/salle/service/date de début, détermine les horaires en Europe/Paris (minuit et changement d'heure), sépare capacité physique et ouverte et détecte les engagements et maintiens qui interdisent une fermeture. RLS activée, aucun droit direct ni RPC public. Le retour arrière refuse de supprimer un contrat peuplé. Aucune réservation ni donnée réelle consultée, aucune base hébergée touchée.

Vérification : PostgreSQL 17.5 en mémoire (PGlite 0.3.14, installé temporairement hors dépôt), 39 contrôles réussis, échec initial confirmé sur le contrat manquant et sur le contrôle de fermeture manquant. Ces essais ne testent ni la concurrence multi-connexions ni les droits effectifs des propriétaires existants sur Supabase DEV. Reproduction dans un environnement isolé :

```sh
npm install --prefix /tmp/rm384-pg17 --ignore-scripts --no-audit --no-fund --save-exact @electric-sql/pglite@0.3.14
RM384_PGLITE_MODULE=/tmp/rm384-pg17/node_modules/@electric-sql/pglite node tests/postgres/rm384-room-state-contract.cjs
```

**Reste indispensable avant toute activation** : assembler une mutation Responsable idempotente et révisionnée sous le verrou commun par établissement ; reprendre les gardes de sélection et confirmation des chemins historiques, du portail, de Passage, de Réception et des employés (sans déplacer les engagements existants ni élargir les privilèges) ; vérifier les propriétaires, droits RLS et la concurrence sur une copie isolée fidèle ; raccorder les écrans et le cache, puis recette protégée et autorisation DEV. Ce contrat n'ouvre ni ne ferme une salle réelle et ne change pas encore la capacité proposée par le moteur.

### Deuxième étape — changement Responsable et portail, toujours isolés

Le contrat comprend maintenant `rm384_set_room_state_v1` (interne, aucun droit d'exécution direct), qui dérive l'établissement de l'identité authentifiée existante, exige `fb_admin`, acquiert le verrou commun avant les lectures d'état, contrôle la révision partagée, protège les engagements et réutilise le signal existant. Une action identique ne réécrit rien ; une révision obsolète ou un dossier promis bloque. La projection unique des tables ouvertes est utilisée par le calcul de capacité et le filtre des **nouvelles** réservations sur le classement existant : aucune fusion amputée, aucun changement de l'ordre des candidats.

`service-rooms/portal-raccord.mjs` construit la proposition de modification ciblée de `private.rm015_slot` à partir de la définition d'origine (rejet si écart textuel). Il conserve les arrivées, maintiens, seuil, règles de créneaux et occupation existants. La vraie fonction historique du portail et le classement historique ont été exécutés en PostgreSQL 17.5 isolé : l'ancien portail accepte cinq couverts malgré Prestige en réserve ; le candidat refuse avec le seuil recalculé, accepte un groupe compatible de quatre, puis accepte cinq après ouverture. **81 contrôles SQL** et le test Node du raccord portail passent. Les identités et la révision sont simulées dans ce banc ; il ne valide pas les propriétaires réels, la concurrence entre connexions ni une publication.

Le transformateur n'est importé par aucun écran. Pour activation : contrôler l'empreinte actuelle de chaque fonction, les propriétaires et ACL, introduire les seuls droits privés nécessaires avec politique d'établissement, terminer le raccordement des autres confirmations explicites et anciennes fonctions, puis la mutation exposée, les vues et la recette hébergée. Ne jamais activer le portail seul.

### Troisième étape — gardes de confirmation, place physique et accès

Les fonctions privées `rm384_assert_new_booking_tables_v1`, `rm384_assert_existing_tables_v1` et `rm384_assert_edit_tables_v1` protègent respectivement les nouvelles demandes/maintiens, les déplacements ou installations d'un dossier existant et les modifications de réservation. Une fusion mixte est refusée en entier. L'installation utilise la date du service du dossier réservé, pas son heure d'installation ; une promesse/occupation historique conservée n'est pas expulsée. Une attribution indicative non installée et une nouvelle destination doivent être ouvertes. Une modification de métadonnées seule ne change pas la table, un changement d'horaire/durée/couverts doit revérifier la capacité.

`service-rooms/server-raccord.mjs` prépare 12 raccords ciblés (maintiens historique et v2, confirmation classique, brouillon et promesse, édition v4, garde Express partagée par Passage et employés, placements v3/v4, déplacement, installation héritée et #349, portail). Le verrou établissement précède les verrous tables dans les chemins historiques. Le générateur exige l'empreinte MD5 exacte de la définition et son propriétaire ; toute dérive refuse la génération. Les 12 définitions DEV de catalogue (sans lecture de données) ont été transformées, compilées sur PostgreSQL 17.5 isolé, et restaurées exactement. Le corps d'origine de `rm015_slot`, le classement et les autres contrôles existants restent préservés hors des insertions ciblées.

La proposition `room-state-access.PROPOSAL.sql` ajoute les seules lectures/écritures requises sur la **nouvelle** table privée aux propriétaires techniques existants. `resto_service_writer` est le seul écrivain, avec politiques RLS établissement + Responsable ; `rm015_public_writer` lit seulement ses états. `authenticated` ne reçoit aucun accès direct à la table ; les deux fonctions publiques proposées gardent le Responsable seul. La Réception ne peut pas recevoir les identifiants de salles ni muter. Les rôles du poste employé ne reçoivent aucun grant ; leurs fonctions sécurisées existantes appartiennent à postgres et contrôlent déjà le poste et le rang. Les nouveaux wrappers reprennent le verrou et la révision partagés. La permission CREATE temporaire, si requise pour le transfert de propriétaire, est supprimée dans la transaction avant commit. Le rollback des accès préserve les états configurés.

**Recette isolée : 142 contrôles avec les définitions de catalogue**, dont 24 sur la compilation canonique et le retour arrière des 12 fonctions. Sans ces définitions temporaires, 118 contrôles indépendants ; tests Node du transformateur 2/2 avec métadonnées, le test contractuel normal est exécuté par CI. L'authentification est simulée dans le banc, mais les droits/roles et RLS sur la nouvelle table sont exercés réellement dans PostgreSQL. Vérifier encore sur copie fidèle multi-connexions, notamment fermeture/maintien/confirmation simultanés et les appels rôle employé réels. Aucun changement de base hébergée ni de fonction active.

**Avant la livraison :** générer et éprouver l'enveloppe de migration transactionnelle avec empreintes et repli sous les propriétaires existants (ne jamais rétablir les anciennes fonctions tant que des salles restent explicitement en réserve/fermées), compléter la projection des tables admissibles dans les écrans et le raccord de l'interface Gestion/Live Floor/Coup de feu ; vérifier les routes héritées restantes, la synchronisation entre appareils, puis l'autorisation et la recette DEV. Les propositions restent non activées.


### Raccord transactionnel — 22 décembre, 21 h 45 (isolé, non activé)

`service-rooms/routing-transaction.mjs` construit à partir des 12 définitions historiques DEV exactes (hashes et propriétaires de `server-raccord.mjs`) deux fichiers `room-state-routing.PROPOSAL.sql` et `room-state-routing.ROLLBACK.sql`. Le script pré-vérifie toutes les signatures, propriétaires et hashes, exige les privilèges **déjà existants** de l'exécuteur et ne modifie aucun droit. Il remplace les corps en une transaction, puis vérifie OID, propriétaire, ACL historique, `SECURITY DEFINER`, configuration/search_path, ACL de schéma et hash canonique. Le retour arrière refuse toute salle explicitement fermée/en réserve ; aucune réouverture silencieuse. Les phases contrat, accès, raccord ne doivent pas être appliquées isolément sur DEV : assembler et valider le lot entier, obtenir l'autorisation dédiée et tester sur environnement isolé fidèle, puis refaire le contrôle de dérive juste avant application.

Preuves isolées : PostgreSQL 17.5 en mémoire (PGlite 0.3.14), **160 contrôles** dont 12 définitions exactes et leur remplacement/repli, dérive volontaire bloquant toutes les routes, refus de repli quand une salle est en réserve et égalité des OID/propriétaires/ACL ; **4 tests Node** ciblés, y compris le manifeste exact des scripts. Les ACL de test sont fictives avec les propriétaires historiques, pas un contrôle d'écriture sur Supabase DEV. Les privilèges effectifs de l'exécuteur hébergé n'ont pas été vérifiés à cette étape (la lecture demandée a été annulée) ; le preflight échouera sans effet si insuffisants. Pas de test multi-connexions réel, pas de migration hébergée, pas de nouvel écran. Prochain raccord : API de capacité agrégée Réception sans identifiants de tables/salles, état de service et capacité protégée par les mêmes verrous ; aucune disponibilité fictive.


### Contrat agrégé Réception — 22 décembre, 21 h 48 (NON ACTIVÉ)

`reception-slot-capacity.PROPOSAL.sql` propose la RPC `rm384_reception_slot_capacity_v1(p_starts timestamptz[])` (1 à 8 instants). Le tenant est déduit de l'identité authentifiée et du verrou commun ; Réception/Responsable seuls ; durée du service existante. Réponse [{start,status,openSeats,freeSeats,observedAt}], aucun identifiant de salle/table/client. Les places libres physiques sont issues des tables unitaires réellement proposées par le ranking existant, dans les salles ouvertes ; les maintiens et les clients toujours installés sont exclus. Un dossier chevauchant sans table rend le nombre inconnu (null, **ne jamais rendre un zéro ou une jauge inventée**). Fermeture/horaire passé → statut unavailable et nombres null. Les verdicts commerciaux/compatibilité de groupe/chambre et le plafond d'arrivées sont soumis séparément au moteur existant `reception_availability_v1` : un nombre de places physiques libres n'est pas une garantie de réservation. Libellé UI attendu « Places libres sur tables ouvertes », sans promesse de groupe. `observedAt` permet d'écarter une valeur périmée ; aucune table n'est déplacée ni réservée par cette lecture.

Recette PostgreSQL isolée : **175 contrôles** au total, dont accord Responsable/Réception, autre établissement isolé, absence d'IDs, maintiens, réservation sans table, client toujours installé, limite de 8, refus autres rôles et repli. Aucun appel hébergé ni activation ; vérifier permissions effectives et tests multi-postes avant publication. Le contrat est prêt à être consommé par l'animation Claude en attente conditionnelle.

### Composant Gestion « Salles du service » — 22 décembre 22h14 (non monté, aucune activation)

Alfred réserve `ui/service-rooms/room-manager.mjs` et `.css`, `tests/rm384-room-manager.test.cjs`, `tests/browser/rm384-room-manager.cjs` ; fichiers indépendants de la session Claude #360. Le contrôleur ne calcule aucun chiffre et appelle exclusivement `rm384_room_states_v1` / `rm384_set_room_state_v1` avec jour et service explicites, ID salle provenant de la projection serveur et révision exacte. Le shell authentifié Responsable doit fournir son contrôle dynamique de rôle, client RPC, nom des salles déjà autorisé, jour/service et déclencheur d'actualisation existant. L'absence du contrat, l'accès refusé, la coupure réseau, projection invalide, état inconnu ou salle inactive empêchent toute écriture ; pas d'optimisme ni de réessai automatique, un seul appel durant la mutation même si perte réseau. Fermeture/réserve protégée par le serveur ; erreur engagements ou révision périmée affichée et état relu. Une sélection suivie d’une action Appliquer explicite sans déplacement de client. Capacité physique et places ouvertes proviennent de la projection serveur. Responsive, cibles tactiles ≥44 px, focus clavier et reduced-motion.

Preuves isolées : 6 tests Node (dont régression verrou réseau rouge puis verte), 15 tests socle précédents, 10 vues Chromium PC/tablette/mobile portrait/paysage clair/sombre et conflit de révision sur deux postes **fixtures uniquement**. Aucun fichier commun modifié, aucun montage dans l’application, aucune recette authentifiée hébergée. Reste intégration après coordination Claude, projection Live Floor/Coup de feu et recette réelle, puis éventuelle activation SQL DEV autorisée distinctement.

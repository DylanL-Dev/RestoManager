# LF366 — Réserver, modifier et annuler avec le PIN Réception Hôtel

Suite de [l’identité et la consultation au PIN](LF366_PIN_RECEPTION_HOTEL_20261230.md) (#447, `a4265490`), réalignée sur DEV `8859eceb`. Révisée après relectures indépendantes des commits `8ec9bba2`, `5b6c6f02`, `16b74c7c`, `ab50720c` et `5fca8f2d`. **Proposition inactive** : rien n’est appliqué, déployé ni activé. Aucune migration, aucune fonction partagée ni aucun écran existant modifiés.

## Pourquoi le moteur actuel refuse le PIN

| Point vérifié | Constat |
|---|---|
| `auth.uid()` | `lock_restaurant_mutation_v1`, `booking_draft_v3`, `confirm_reservation`, `update_reservation_v4` et `cancel_reservation_v3` exigent un compte `staff_profiles`. Une session PIN n’en a pas. |
| FK `auth.users` | `reservations.created_by` accepte une valeur nulle. `booking_drafts_v3.staff` est obligatoire. `table_holds` impose un compte ou une demande Web. |
| RLS | `ranked_booking_sets` ne filtre pas l’établissement : elle compte sur la RLS. Exécutée par le propriétaire des tables, elle proposerait celles d’un autre établissement. |
| Effets liés au compte | Alertes Restaurant et journal Réception déduisent l’auteur de `auth.uid()`. Sans lui : aucune alerte, et une heure changée au PIN serait attribuée au Restaurant. |
| Table promise | Le contrôle différé `rm_release05_keep_promise` est sans effet sans compte. |

## Choix d’architecture

| Option | Portée | Avis |
|---|---|---|
| A. Ouvrir les fonctions partagées à un acteur non Auth | Réécrit le moteur commun au Restaurant, au Web et à la Réception | Écartée : risque trop large pour ce besoin |
| **B. Port dédié, additif, sur le modèle de RM015** | Rôle sans connexion borné par RLS, moteur de placement réutilisé en lecture | **Retenue** |
| C. Compte fantôme ou claims posés en SQL | Aucun code moteur, mais identité empruntée | Exclue par la mission |

B a un précédent dans le dépôt : la réservation Web écrit déjà avec `rm015_public_writer`, `created_by` nul et des politiques par établissement.

## Contrat

Fichiers : `supabase/proposals/lf366-hotel-reception-pin/hotel-reception-booking-v1.{PROPOSAL,ARM.PROPOSAL,ROLLBACK,PURGE.PROPOSAL}.sql` et `edge.mjs`.

- **Preuves.** `desk_booking_v1` reçoit les empreintes du poste et de la session. Elle revérifie poste, salarié, session, échéance et trois armements, sous les verrous de #447. Une révocation attend l’écriture en cours, ou la précède et la bloque. L’établissement vient du poste, jamais du navigateur.
- **Droits personnels.** `create`, `edit`, `cancel`, par salarié. Aucun par défaut. Seul le responsable `fb_admin` de l’établissement les donne, avec la même session Auth vérifiée que #447.
- **Disponibilité.** Horaires, clôtures, salles RM384, maintiens, fusions et capacité viennent des fonctions existantes. Affichage et écriture partagent le même calcul. Aucune table ne sort du serveur.
- **Concurrence.** Même verrou d’établissement que les autres parcours, puis verrous de tables et de chambre. Vérification et écriture sont atomiques : aucun maintien durable n’est créé.
- **Clé délivrée par le serveur.** Avant chaque écriture, le poste demande un ticket : une clé aléatoire, datée, liée au salarié et au poste. Elle permet d’écrire pendant 5 minutes au plus, heure du serveur. Une clé inventée, périmée ou purgée n’écrit jamais.
- **Rejeu.** Même clé, même salarié, même poste et même contenu : même réponse. Sinon : refus.
- **Issue inconnue.** `settle` répond au seul auteur de l’opération, depuis n’importe lequel de ses postes : enregistrée, ou refermée. Une clé refermée ne peut plus rien écrire, même si la demande arrive en retard. Pour un collègue, un voisin ou une clé sans ticket, la réponse est toujours « inconnue » : rien n’est refermé et rien n’indique si la clé existe. Un salarié sans aucun droit d’écriture est refusé.
- **Audit.** `booking_operations` garde identifiants, salarié, poste, opération, révisions et statuts avant et après, noms des champs changés et horodatage, dans la même transaction que la réservation. **Aucun nom, chambre, consigne ni allergie.** Si l’audit échoue, rien n’est écrit. `created_by` reste nul. Le reçu est relu dans la réservation, jamais copié.
- **Droits SQL.** La passerelle n’a accès à aucune table. `rm_hotel_reception_writer` ne peut ni se connecter, ni lire `staff_profiles`, ni modifier tables et salles, ni supprimer une réservation, ni renseigner `created_by`. Sans établissement prouvé, il ne voit aucune ligne.
- **Surface partagée.** Deux politiques RLS sur chacune des neuf relations et des droits, réservés à ce nouveau rôle. La seconde politique est restrictive : une politique plus large ajoutée plus tard ne ferait pas sortir de l’établissement.
- **Hôtel ou Extérieur.** Un marqueur Extérieur dans les consignes est refusé. Un dossier déjà contradictoire n’est ni montré ni modifiable au PIN. La projection de #447 est harmonisée **dans cette branche seulement**.

## Contrôle du catalogue

`booking_contract_v1()` liste les écarts entre la base et le contrat relu. L’installation, `ARM` et l’activation de chaque établissement échouent au premier écart. Il vérifie :

- le corps (md5), le propriétaire, le mode d’exécution, le `search_path` et les droits des 11 fonctions utilisées, dont `ranked_booking_sets` et RM384 ;
- les deux rôles : sans connexion, sans `BYPASSRLS`, sans héritage ni appartenance ; personne d’autre que le propriétaire ne peut prendre le rôle d’écriture ;
- les neuf relations : propriétaire, RLS active, politiques exactes, aucune politique permissive plus large ;
- les droits exacts des deux rôles sur toute la base, et ceux de chaque table et fonction du module.

Les empreintes viennent du dépôt, migration #416 comprise (`20261228140000_lfops_deterministic_conflicts.sql`). La base de test rejoue cette migration entière et retrouve les deux empreintes que Victor a relevées sur DEV :

| Fonction | Après #416 |
|---|---|
| `private.rm_reception_state_v1` (contrôlée) | `ced02694dd8a491ab20ec68545f93270` |
| `public.booking_draft_v3` (parcours Restaurant, non utilisée par le PIN) | `67be78a8589afe3230d910d9740541e1` |

Les 11 empreintes contrôlées, `private.rm_reception_notes_v1` comprise (`e66e582aa7d680f2a40c1450635fb459`), sont conformes sur DEV selon la mesure en lecture seule d’Alfred du 30/12/2026 ([commentaire](https://github.com/DylanL-Dev/RestoManager/pull/455#issuecomment-8236120248)). Le contrôle des droits transitifs reste distinct. Je n’ai pas consulté la base DEV : si elle diffère, l’installation refuse et nomme l’écart, à relire avant toute correction.

**Reste à vérifier séparément sur DEV, avant activation.** Le contrôle ne calcule pas les droits effectifs de toute la base :

- droits transitifs des autres rôles (membres de `authenticated`, `resto_service_writer`, rôles de plateforme) ;
- fonctions `SECURITY DEFINER` hors des 11 contrôlées, dont celles ouvertes à `PUBLIC`, et droits par défaut appliqués aux futurs objets ;
- autres déclencheurs des neuf relations et fonctions qu’ils appellent : seul le journal Réception est comparé ;
- extensions, déclencheurs d’événements, réplication et tâches planifiées.

Modifiable au PIN : réservation Hôtel `reserved`, `confirmed` ou `late`, non terminée, créée par l’équipe. Une réservation Web ou Extérieur est refusée. Une table promise n’est jamais remplacée.

## Écran

La maquette n’est pas modifiée. `hotel-reception-booking.mjs` traduit le contrat vers la passerelle Réception existante. Les actions apparaissent selon les droits renvoyés par le serveur. Si le module est absent ou désarmé, ou si le salarié n’a aucun droit, l’écran reste la consultation de #447.

| Situation sur un poste ouvert | Comportement |
|---|---|
| Désarmement ou droit retiré | Rien n’est annoncé enregistré. L’écran se vide, la session se ferme, et la réouverture donne la consultation |
| Réservations en panne (503) | Le suivi reste lisible, toutes les actions disparaissent, puis reviennent d’elles-mêmes |
| Réponse perdue | Issue demandée au serveur avant toute nouvelle écriture. La demande n’est jamais renvoyée sans cette vérification |
| Page rechargée, nouvelle association | Le salarié qui a lancé l’opération voit « Vérifié : … enregistrée » ou « … n’a pas été enregistrée ». Un collègue est prévenu, sans pouvoir la vérifier |
| Deux onglets | Un seul écrit ou vérifie à la fois. Un onglet attend l’écriture en vol dans l’autre, et une demande déjà vérifiée n’est pas renvoyée |
| Vérification impossible (serveur injoignable) | Aucune écriture, état incertain affiché, nouvelle vérification ensuite |
| Preuve disparue du serveur | L’opération a peut-être été enregistrée. Toutes les écritures de ce profil sont bloquées sur ce navigateur, même après rechargement et dans les autres onglets. Seul ce salarié peut débloquer, avec « Contrôle fait avec le restaurant : reprendre » |

Le navigateur garde seulement, par opération, une clé aléatoire et un repère opaque du profil, jusqu’à la vérification. Si la preuve a disparu, la mention `unknown` s’y ajoute, jusqu’à l’acquittement. Le journal n’est cru qu’après deux lectures identiques : un autre profil qui modifie ses traces pendant la lecture ne peut pas masquer une opération. S’il reste instable, aucune écriture ne part. Aucune preuve, aucun PIN, aucune donnée client. Chaque clé a son entrée : deux onglets ne peuvent pas s’effacer une trace. Si ce stockage ou le verrou entre onglets (Web Locks) manque, le poste reste en consultation.
 « Prévenir » et l’accusé de lecture restent fermés.

## Dépendances

1. #447 : identité et consultation, encore en brouillon. Cette branche la contient ; #447 est à intégrer d’abord.
2. #372 : journal et traduction des refus.
3. RM384 : états de salles. Le registre les indique installés sur DEV ; **à reconfirmer sur le catalogue réel**, non consulté ici. L’installation s’arrête si une dépendance manque.
4. #445 (Extérieur) : non utilisé, aucune RPC présumée active. Si son déclencheur de nom obligatoire arrive, il ne concerne pas les dossiers Hôtel créés ici.

## Preuves locales

| Suite | Résultat |
|---|---|
| `tests/postgres/lf366-hotel-booking.cjs` : PostgreSQL 17 sans réseau, catalogue proche de DEV, vrai gestionnaire Edge | 25 groupes réussis |
| `tests/supabase/lf366-hotel-pin-real-auth.cjs` : GoTrue réel, deux responsables, deux postes, deux salariés | Réussi |
| `tests/browser/lf366-hotel-reception-desk.cjs` : 390 et 1280 px, réponse perdue, rechargement, panne, désarmement, deux onglets, preuve disparue, replis du suivi et de l’identité, changement de salarié | 4 parcours réussis, y compris avec un serveur simulé ralenti jusqu’à 400 ms |
| `lf366-hotel-reception-pin`, `lf366-optional-ranks`, `rm-reception-370` (PostgreSQL) | 4, 12 et 9 groupes réussis |
| `npm test` | 1023 réussis, 2 ignorés, 0 échec |

Couvert : 26 dérives du catalogue (dont le corps d’avant #416), conflits `PT409` et `40001`, établissement voisin, rôles non habilités, portail Web réel contre PIN, mauvaise preuve, preuves croisées, révocations, accès directs, deux postes sur la dernière table, PIN contre `booking_draft_v3`, même clé envoyée deux fois, panne d’audit, repli.

L’installation et le contrôle du catalogue ont aussi été vérifiés une fois avec un `postgres` non superutilisateur, comme sur un hébergement Supabase, sur base jetable.

## Limites

- Aucun essai sur Supabase hébergé, Edge déployée, pilote `postgres.js` réel ni appareil physique.
- **Aucun écran Responsable** pour créer les profils Hôtel ou donner ces droits : opérations Edge seulement.
- La dernière attribution de droits est tracée, pas son historique complet.
- Les alertes Restaurant existantes (`fb_reservation_alerts`, `reservation_change_alerts`) contiennent toujours nom et chambre, comme pour toute réservation. Ce lot ne les change pas.
- L’empreinte de la demande est salée par sa clé, mais reste une donnée dérivée : la purge proposée l’efface en premier.
- Le seuil d’arrivées du portail Web ne s’applique pas au PIN, comme pour la Réception actuelle.
- Les replis globaux du suivi et de l’identité restent dans la branche #447, non modifiée. Ils sont remplacés ici : **ne pas utiliser ni fusionner #447 séparément**.
- Un repli refuse un catalogue inattendu. Toute évolution d’une fonction du port, ou un nouveau module activable, demande donc de mettre à jour les scripts de repli.
- Après un repli du suivi ou de l’identité, le poste affiche « Code incorrect » : le serveur ne dit pas à un poste si son établissement est fermé.
- Une réservation au PIN n’est pas enregistrée comme « révisable » dans l’essai RM-RELEASE-05 : elle garde sa table, ce qui est prudent mais moins souple.
- Un dossier dont les consignes dépassent 2000 caractères ne peut pas voir ses consignes changées au PIN.
- Une opération sans réponse dont l’auteur ne revient jamais laisse un avertissement sur ce navigateur, jusqu’à l’effacement de ses données de site.
- Un ticket demandé sans suite reste une ligne technique jusqu’à la purge.
- Un rechargement de la page demande une nouvelle association, comme dans #447.

## Conservation : proposition à décider

`PURGE.PROPOSAL.sql` n’est ni planifié ni exécuté. Il exige un établissement et deux dates, sans valeur par défaut : effacement des empreintes, puis suppression des reçus avec leurs tickets. **Anti-rejeu :** une clé purgée n’a plus de ticket, elle est donc refusée pour toujours. Testé avec une ancienne création dont la réservation a été annulée. Seul plancher fixé, technique : 48 heures, pour qu’une réponse perdue reste vérifiable. Les durées relèvent du propriétaire et de son responsable du traitement.

## Repli

Un seul établissement à la fois : `set lf366.rollback_venue = '<uuid>';`, puis le script voulu dans la même session.

| Script `…ROLLBACK.sql` | Désarmé pour cet établissement | Reste actif |
|---|---|---|
| `hotel-reception-booking-v1` | Réservations au PIN | Consultation, identité |
| `hotel-reception-desk-v1` | Suivi et réservations au PIN | Identité, sessions |
| `hotel-reception-pin-v1` | Identité, suivi et réservations ; sessions et codes d’association expirés | — |

- **Conservé dans tous les cas :** profils, postes et leurs preuves, réservations, reçus, audit, droits personnels et droits SQL partagés. Aucun `REVOKE`.
- **Réactivation :** réarmer l’identité ou le suivi ne rallume jamais les modules qui en dépendent.
- **Refus sans effet :** établissement absent, invalide, inconnu ou déjà désarmé (une seconde exécution est donc refusée), plus de 5 s d’attente. Les scripts suivi et identité refusent aussi un catalogue inattendu : fonction, propriétaire, droit, RLS, déclencheur ou module inconnu.
- **Déclencheur d’activation :** les trois scripts exigent le seul déclencheur attendu sur `booking_venues`, sa fonction exacte (`dfd128408f661611d9a373b5b8ff1456`, mesurée par PostgreSQL), son mode, son propriétaire et ses droits. Il s’exécute pendant le repli : modifié, il pourrait écrire chez un autre établissement. 17 dérives refusées avant toute écriture. Sans module de réservation, les replis du suivi et de l’identité restent possibles.
- **Concurrence :** même verrou que l’association, l’ouverture, le suivi et l’écriture. Une écriture commencée aboutit ; une demande arrivée ensuite est refusée.
- **Coupure générale :** décision distincte, par les interrupteurs de l’Edge (`bookingEnabled`, `deskEnabled`, `enabled`).

## Recette proposée, après autorisation séparée

1. Intégrer #447, puis cette branche. Relire sur DEV le catalogue, les propriétaires et les ACL des dépendances.
2. Sur DEV, avec données fictives : appliquer `PROPOSAL`. Vérifier que rien ne change à l’écran.
3. Appliquer `ARM`, activer `bookingEnabled` et **un seul** établissement dans `booking_venues`.
4. Donner `create,edit,cancel` à un salarié fictif et `create` à un second.
5. Sur deux postes : créer, modifier l’heure et les couverts, annuler. Contrôler Suivi, écran Restaurant et alertes.
6. Couper le réseau pendant une confirmation, recharger, associer de nouveau : l’issue est affichée, une seule réservation.
7. Fermer une salle, puis tenter la même dernière table depuis le Restaurant et le poste.
8. Retirer un droit, révoquer un salarié, puis un poste : refus immédiat.
9. Poste ouvert, appliquer `ROLLBACK` à ce seul établissement : le poste se verrouille puis rouvre en consultation, l’autre établissement continue.

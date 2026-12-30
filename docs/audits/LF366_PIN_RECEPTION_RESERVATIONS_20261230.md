# LF366 — Réserver, modifier et annuler avec le PIN Réception Hôtel

Suite de [l’identité et la consultation au PIN](LF366_PIN_RECEPTION_HOTEL_20261230.md) (#447, `a4265490`), réalignée sur DEV `84549990`. **Proposition inactive** : rien n’est appliqué, déployé ni activé. Aucune migration, aucune fonction partagée ni aucun écran existant modifiés.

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

Fichiers : `supabase/proposals/lf366-hotel-reception-pin/hotel-reception-booking-v1.{PROPOSAL,ARM.PROPOSAL,ROLLBACK}.sql` et `edge.mjs`.

- **Preuves.** `desk_booking_v1` reçoit les empreintes du poste et de la session. Elle revérifie poste, salarié, session, échéance et trois armements, sous les verrous de #447. Une révocation attend l’écriture en cours, ou la précède et la bloque. L’établissement vient du poste, jamais du navigateur.
- **Droits personnels.** `create`, `edit`, `cancel`, par salarié. Aucun par défaut. Seul le responsable `fb_admin` de l’établissement les donne, avec la même session Auth vérifiée que #447.
- **Disponibilité.** Horaires, clôtures, salles RM384, maintiens, fusions et capacité viennent des fonctions existantes. Affichage et écriture partagent le même calcul. Aucune table ne sort du serveur.
- **Concurrence.** Même verrou d’établissement que les autres parcours, puis verrous de tables et de chambre. Vérification et écriture sont atomiques : aucun maintien durable n’est créé.
- **Rejeu.** Une clé par opération, liée au salarié, au poste et au contenu. Même demande : même réponse. Demande différente : refus.
- **Audit.** `booking_operations` garde établissement, salarié, poste, opération, état avant et après, dans la même transaction que la réservation. Si l’audit échoue, rien n’est écrit. `created_by` reste nul.
- **Droits SQL.** La passerelle n’a accès à aucune table. `rm_hotel_reception_writer` ne peut ni se connecter, ni lire `staff_profiles`, ni modifier tables et salles, ni supprimer une réservation, ni renseigner `created_by`. Sans établissement prouvé, il ne voit aucune ligne.
- **Surface partagée.** Neuf politiques RLS et des droits, réservés à ce nouveau rôle.

Modifiable au PIN : réservation Hôtel `reserved`, `confirmed` ou `late`, non terminée, créée par l’équipe. Une réservation Web ou Extérieur est refusée. Une table promise n’est jamais remplacée.

## Écran

La maquette n’est pas modifiée. `hotel-reception-booking.mjs` traduit le contrat vers la passerelle Réception existante. Les actions apparaissent selon les droits renvoyés par le serveur. Si le module est absent ou désarmé, ou si le salarié n’a aucun droit, l’écran reste la consultation de #447. « Prévenir » et l’accusé de lecture restent fermés.

## Dépendances

1. #447 : identité et consultation, encore en brouillon. Cette branche la contient ; #447 est à intégrer d’abord.
2. #372 : journal et traduction des refus.
3. RM384 : états de salles. Le registre les indique installés sur DEV ; **à reconfirmer sur le catalogue réel**, non consulté ici. L’installation s’arrête si une dépendance manque.
4. #445 (Extérieur) : non utilisé, aucune RPC présumée active. Si son déclencheur de nom obligatoire arrive, il ne concerne pas les dossiers Hôtel créés ici.

## Preuves locales

| Suite | Résultat |
|---|---|
| `tests/postgres/lf366-hotel-booking.cjs` : PostgreSQL 17 sans réseau, catalogue proche de DEV, vrai gestionnaire Edge | 11 groupes réussis |
| `tests/supabase/lf366-hotel-pin-real-auth.cjs` : GoTrue réel, deux responsables, deux postes, deux salariés | Réussi |
| `tests/browser/lf366-hotel-reception-desk.cjs` : 390 et 1280 px, réponse perdue, droits partiels, repli | 4 parcours réussis |
| `npm test` | 1016 réussis, 2 ignorés, 0 échec |

Couvert : établissement voisin, mauvaise preuve, preuves croisées, révocations, accès directs, deux postes sur la dernière table, PIN contre `booking_draft_v3`, même clé envoyée deux fois, panne d’audit, repli.

L’installation a aussi été vérifiée une fois avec un rôle non superutilisateur, sur base jetable.

## Limites

- Aucun essai sur Supabase hébergé, Edge déployée, pilote `postgres.js` réel ni appareil physique.
- **Aucun écran Responsable** pour créer les profils Hôtel ou donner ces droits : opérations Edge seulement.
- La dernière attribution de droits est tracée, pas son historique complet.
- L’audit contient nom, chambre et consignes. Durée de conservation à décider avant activation.
- Une réservation au PIN n’est pas enregistrée comme « révisable » dans l’essai RM-RELEASE-05 : elle garde sa table, ce qui est prudent mais moins souple.
- Un dossier dont les consignes dépassent 2000 caractères ne peut pas voir ses consignes changées au PIN.
- Un rechargement de la page demande une nouvelle association, comme dans #447.

## Recette proposée, après autorisation séparée

1. Intégrer #447, puis cette branche. Relire sur DEV le catalogue, les propriétaires et les ACL des dépendances.
2. Sur DEV, avec données fictives : appliquer `PROPOSAL`. Vérifier que rien ne change à l’écran.
3. Appliquer `ARM`, activer `bookingEnabled` et **un seul** établissement dans `booking_venues`.
4. Donner `create,edit,cancel` à un salarié fictif et `create` à un second.
5. Sur deux postes : créer, modifier l’heure et les couverts, annuler. Contrôler Suivi, écran Restaurant et alertes.
6. Couper le réseau pendant une confirmation, puis réessayer : une seule réservation.
7. Fermer une salle, puis tenter la même dernière table depuis le Restaurant et le poste.
8. Retirer un droit, révoquer un salarié, puis un poste : refus immédiat.
9. Appliquer `ROLLBACK` : la consultation continue, les réservations et l’audit restent.

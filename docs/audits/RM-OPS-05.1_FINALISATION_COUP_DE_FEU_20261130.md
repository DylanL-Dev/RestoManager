# RM-OPS-05.1 — Finalisation du mode Coup de feu

Candidat isolé sur DEV `0e18018`, dans la [PR brouillon #307](https://github.com/DylanL-Dev/RestoManager/pull/307). La recette réutilise le service fictif de RM-OPS-05 avec 192 couverts, 49 dossiers, 24 tables, trois salles actives et une salle fermée.

## Parcours en salle

- Pour installer un client, choisir une table puis confirmer le récapitulatif. « Permuter et installer » installe le client choisi et réaffecte les autres réservations annoncées. Le bouton « Préparer une permutation » utilise le créneau de réservation et conserve les statuts ainsi que les heures d'installation vides. [Permutation sans installation](assets/rm-ops-05-1/rm-ops-05-1-permutation-sans-installer-1440.png) · [Permuter et installer](assets/rm-ops-05-1/rm-ops-05-1-permuter-et-installer-834.png)
- Pour un passage, les deux choix prioritaires favorisent une table libre. « Toutes les tables » montre les autres choix, le motif des exclusions et les fusions disponibles. Le récapitulatif annonce chaque déplacement et chaque changement de salle avant « Réaffecter et installer ». Une chambre en conflit demande la confirmation existante d'un occupant distinct. Le serveur lie ce second accord au plan et au compte Restaurant. [Toutes les tables sur mobile](assets/rm-ops-05-1/rm-ops-05-1-toutes-les-tables-390.png) · [Thème sombre](assets/rm-ops-05-1/rm-ops-05-1-toutes-les-tables-sombre-390.png) · [Réaffecter et installer](assets/rm-ops-05-1/rm-ops-05-1-passage-reaffectation-390.png)
- Le moteur protège toute installation déclarée, y compris si le repas devait être terminé. La fiche de déplacement volontaire utilise l'heure d'installation et la durée du repas. T20 est éligible pour le client installé à 18 h 55 dont le repas se termine à 20 h 25, avant la réservation de 20 h 45. Annuler la confirmation préserve la fiche et la table actuelles. Confirmer conserve l'heure d'installation. [Fiche tablette](assets/rm-ops-05-1/rm-ops-05-1-deplacement-explicite-834.png)
- La simulation et le client connecté partagent le solveur. Les chaînes déplacent les réservations réaffectables sur une table. Les réservations déjà fusionnées gardent leur groupe, et un passage peut utiliser un groupe lié de deux à quatre tables. Les maintiens, l'occupation déclarée et les créneaux futurs restent protégés. La prévision classique compare désormais aussi les créneaux qui commencent la veille et finissent après minuit. [Simulation sur tablette](assets/rm-ops-05-1/rm-ops-05-1-simulation-834.png)

## Résultat par table à 20 h

Passage d'un couvert pour 90 minutes. « Réaffectable » signifie que le moteur a trouvé un plan explicite à confirmer. Pour T6, la réservation de 21 h 15 est réaffectée à T8, ce qui demande un seul mouvement. La liste sous « Toutes les tables » affiche aussi les groupes fusionnés. Le relevé JSON contient les mouvements proposés et la comparaison simulation, moteur et classique. [Relevé complet](assets/rm-ops-05-1/tables.json)

| Décision | Tables et motifs |
| --- | --- |
| Disponibles immédiatement | T7 (créneau suivant à 21 h 30), T8 (départ déclaré), T10 (maintien expiré), T14, T16, T18, T21, T22 |
| Réaffectables sous confirmation | T1, T2, T3, T6, T13, T17, T19, T20. Pour T2, le plan de passage réaffecte les dossiers concernés sans valider le chevauchement existant. |
| Installations protégées | T4 et T5 |
| Maintien actif | T9 |
| Fusion protégée | T11 et T12 |
| Réservation incompatible | T15, client déjà déclaré arrivé |
| Plan désactivé | T23, table désactivée. T24, salle fermée. |

À sept couverts, T16 expose une capacité insuffisante et le groupe T21+T22 reste disponible. Sans la capacité serveur `express_operations`, les passages connectés restent limités aux places directement disponibles selon le contrat B3. Le catalogue et le déplacement volontaire restent consultables selon les capacités déjà activées.

## Contrat et protection SQL

- Le contrat `express_placement_v3` contrôle le rôle Restaurant, l'établissement, la révision du service, les statuts, les versions et les tables d'origine. Le plan doit rejoindre la cible par des réservations qui recoupent les créneaux concernés. Le serveur relit capacité, salle, fusion, maintiens et occupations sous les verrous existants. La permutation, le passage et l'audit sont dans une transaction. Une demande de confirmation pour une chambre en conflit laisse les tables et la révision telles quelles. Réception garde les droits de lecture de son établissement.
- Les points d'entrée classiques mis à jour envoient la table attendue ou le plan au contrat versionné dès activation. Cela couvre la course entre permutation et installation et le contrôle de l'occupation immédiate. Les signatures SQL v3 historiques restent disponibles pour le lot antérieur. Un ancien navigateur qui continue d'appeler directement ces signatures après activation garde leurs limites documentées dans RM-OPS-05. Le changement de cache PWA accompagne les clients mis à jour.
- Le préflight en lecture seule vérifie B3, RM-OPS-04, le rôle interne, la capacité précédente et le verrou commun au contrat historique. Le candidat SQL réitère ces contrôles avant d'ouvrir la capacité. Le retour arrière retire seulement le nouveau contrat et ses jetons temporaires. Il rétablit exactement la projection RM-OPS-04 et conserve réservations, affectations et historiques. [Préflight](../../supabase/proposals/rm-ops-05.1/placement-v3.PREFLIGHT.sql) · [Proposition](../../supabase/proposals/rm-ops-05.1/placement-v3.PROPOSAL.sql) · [Retour arrière](../../supabase/proposals/rm-ops-05.1/placement-v3.ROLLBACK.sql)

## Vérification

| Contrôle | Couverture |
| --- | --- |
| `npm run test:syntax` et `npm test` | Syntaxe et 104 entrées du lanceur local réussies |
| Audit RM-OPS-05.1 | 24 décisions pour un passage et une réservation, réaffectations détaillées, capacité, fusion et passage de minuit |
| Chromium ciblé | 390, 834 et 1440 px, 192 couverts, arrivées, deux choix prioritaires, toutes les tables, confirmations, déplacement volontaire, libération, deux sessions indépendantes et contrôles axe. L’astuce clavier se masque pendant le retour d’action pour éviter une superposition, avec contrôle du contraste pendant l’animation. |
| PostgreSQL jetable | Rôles, versions, deux confirmations concurrentes, refus des installés, fusions, double occupant lié au plan, garde du classique et retour arrière |
| CI Supabase isolée | Suite Auth, PostgREST et Realtime avec comptes fictifs, y compris le scénario de permutation sans installation visible par la Réception. Le lancement local a été bloqué par le stockage Docker, avant scénario. |
| CI de la PR | [Résultats au commit de tête](https://github.com/DylanL-Dev/RestoManager/pull/307/checks) |

Aucune migration hébergée, fusion ou publication. La proposition SQL est destinée à une activation DEV distincte, sous validation du propriétaire.

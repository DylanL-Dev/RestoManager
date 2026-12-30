# LF391 — Réservations Hôtel et Extérieur en Réception

Base DEV vérifiée `b244c9fac2d750a9b65ed8b14fce3850cd177790`. Proposition SQL inerte et test PostgreSQL jetable. Rattachement #391 et #366.

## Contrat proposé

| RPC | Entrée et réponse |
| --- | --- |
| `reception_availability_v2(p_type, p_guests, p_room, p_starts, p_duration_minutes)` | `hotel` exige une chambre, `exterieur` exige une chambre nulle ou vide. De 1 à 8 instants. Verdict par instant. Le moteur existant exécute maintien et confirmation en sous-transaction annulée. Le nom fictif de sonde reste dans la transaction annulée. |
| `reception_confirm_booking_v2(p_key, p_type, p_name, p_room, p_guests, p_start, p_duration_minutes, p_notes)` | Hôtel exige une chambre (`ROOM_REQUIRED`). Extérieur exige un nom (`NAME_REQUIRED`) et une chambre nulle ou vide. Réponse `{ok:true,reservation:{id,type}}` ou verdict métier normalisé. L'établissement et l'acteur découlent du profil Réception actif. |
| `reception_reservations_v2(p_from, p_days)` | Vue Hôtel v1 et Extérieurs confirmés via la v2 dans l'établissement du profil actif. Les Extérieurs Restaurant nécessitent une décision de périmètre séparée. L'historique Hôtel sans chambre reste lisible. |

Les nouvelles signatures ne prennent ni table ni établissement. Le moteur affecte les tables. Le reçu privé conserve l'acteur, le tenant, le type, une empreinte de la demande canonique et la réservation. La confirmation tient le verrou du moteur, puis celui de la clé. Le reçu et la création sont atomiques. Un rejeu identique rend le même résultat, une réutilisation avec changement répond `PT409/COMMAND_CHANGED`, et une clé détenue par un autre acteur ou un autre établissement répond `42501`. Les sérialisations natives PostgreSQL traversent les RPC. Les v1, l'édition, l'annulation, les notifications et les anciens accès directs continuent sur leur contrat. La revue des anciens RPC directs qui exposent encore des tables relève d'un lot de permissions distinct.

Le retour retire les droits d'exécution v2 et préserve les reçus et les réservations. Après évolution autorisée du catalogue et contrôle des empreintes, un réarmement repose sur les trois GRANT ciblés de la proposition. Cette proposition neuve n'est pas un script de réarmement.

## Recette et prévol

`node tests/postgres/lf391-reception-booking-v2.cjs` réutilise le PostgreSQL jetable sans réseau du dépôt. Le test pose les prérequis v1 sur une fixture. Il vérifie les refus de rôle et d'établissement, l'absence de paramètre table, l'annulation des sondes, les règles de type et de chambre, le rejeu, la concurrence sur une clé et sur la dernière table, le suivi filtré et le repli avec conservation des reçus. La fixture ne remplace pas le catalogue DEV réel. Avant une décision d'activation, comparer les définitions, ACL, RLS et triggers du moteur et de la passerelle au catalogue DEV, puis rejouer sur un clone jetable, notamment la capacité, les horaires, la fermeture de salle, la clôture et les erreurs déterministes. Vérifier aussi le raccord typé du futur écran et ses capacités. Le banc Cloud de cette mission manque d'espace et ne lance plus le shell. La suite d'exécution est à lancer sur un banc autorisé en état.

## Livraisons futures séparées

- **PIN Réception Hôtel (#366).** Créer un périmètre de poste et de profil distinct d'Accueil Restaurant `host`. Réutiliser les protections existantes d'association, de PIN et de révocation. Fixer une fenêtre de travail Hôtel indépendante des rangs Restaurant. Le serveur déduit l'employé et son établissement du poste associé et de la session vérifiée. Prévoir des entrées privées à capacité Réception uniquement et un audit personnel. Tester révocation, changement de poste, frontière de service et accès croisé avec deux établissements et deux profils.
- **Notifications personnelles (#391).** Garder l'événement source et le dossier. Stocker lecture, archivage et masquage par établissement, employé et événement. Les anciens accusés partagés ne déterminent pas le nouveau compteur. Tester deux employés et deux appareils, les actions idempotentes, la restauration des choix personnels et le refus d'une notification hors tenant. Fixer le périmètre des événements Extérieur avant d'élargir le flux.

Le raccord UI #442, l'interface station, la configuration Auth/Edge et la démo hébergée font l'objet d'autorisations distinctes.

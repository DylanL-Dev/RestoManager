# LF391 — Réservations Hôtel et Extérieur en Réception

Base réconciliée avec DEV publié `73e38ea3c206df3a6f4b6e27d033e3c1bde3b79a`. Proposition SQL inerte et test PostgreSQL jetable. Rattachement #391 et #366.

## Contrat proposé

| RPC | Entrée et réponse |
| --- | --- |
| `reception_availability_v2(p_type, p_guests, p_room, p_starts, p_duration_minutes)` | `hotel` exige une chambre, `exterieur` exige une chambre nulle ou vide. De 1 à 8 instants. Verdict par instant. Le moteur existant exécute maintien et confirmation en sous-transaction annulée. Le nom fictif de sonde reste dans la transaction annulée. |
| `reception_confirm_booking_v2(p_key, p_type, p_name, p_room, p_guests, p_start, p_duration_minutes, p_notes)` | Hôtel exige une chambre (`ROOM_REQUIRED`). Extérieur exige un nom (`NAME_REQUIRED`) et une chambre nulle ou vide. Réponse `{ok:true,reservation:{id,type}}` ou verdict métier normalisé. L'établissement et l'acteur découlent du profil Réception actif. |
| `reception_reservations_v3(p_from, p_days)` | Vue Hôtel v1 et Extérieurs confirmés via la v2 dans l'établissement du profil actif. Les Extérieurs Restaurant nécessitent une décision de périmètre séparée. L'historique Hôtel sans chambre reste lisible. |

Les nouvelles signatures ne prennent ni table ni établissement. Le moteur affecte les tables. Le reçu privé conserve l'acteur, le tenant, le type, une empreinte de la demande canonique et la réservation. La confirmation tient le verrou du moteur, puis celui de la clé. Le reçu et la création sont atomiques. Un rejeu identique rend le même résultat, une réutilisation avec changement répond `PT409/COMMAND_CHANGED`, et une clé détenue par un autre acteur ou un autre établissement répond `42501`. Les sérialisations natives PostgreSQL traversent les RPC. Les v1, l'édition, l'annulation, les notifications et les anciens accès directs continuent sur leur contrat. La revue des anciens RPC directs qui exposent encore des tables relève d'un lot de permissions distinct.

Le SQL d’installation laisse les RPC et helpers désarmés. Les autorisations sont dans `reception-booking-v2.ARM.PROPOSAL.sql`. Le repli retire ces accès et conserve les commandes, les reçus et les réservations. Un réarmement contrôlé ne rejoue que les droits du fichier ARM.

## Raccord et réconciliation

Hôtel conserve v1. Après vérification du suivi v2 et du nouveau RPC, l’option Extérieur devient disponible. Le serveur attribue la clé, enregistre une seule commande ouverte par compte et établissement, puis conserve le reçu dans la transaction de confirmation. Toute confirmation Extérieur sans commande ouverte correspondante échoue. Les opérations `begin`, `status`, `ack` et `abandon` utilisent les verrous serveur du même établissement. Un compte distinct ne récupère ni ne clôture la commande d’un autre compte.

Une page rechargée relit l’état serveur. Une demande confirmée reste visible avant ouverture d’une nouvelle demande. « J’ai vérifié la réservation » acquitte le reçu sans changer la réservation. Une demande encore non confirmée ne peut être abandonnée qu’explicitement et sous contrôle atomique du serveur. La page d’origine peut rejouer son reçu avec la même clé. Le navigateur n’enregistre ni la saisie ni la clé dans un stockage persistant. Le backend ne rapproche pas deux commandes volontairement distinctes ou saisies sous deux comptes en se fondant sur des données client. La v1 Hôtel et la gestion Restaurant conservent leurs contrats.

Le marqueur de cache `lf391desk3` isole les nouveaux modules du bundle antérieur. Une ancienne interface ne connaît pas le RPC de commande. Le serveur refusera sa confirmation Extérieur.

`reception-manage-exterior-v1.PROPOSAL.sql` est une option séparée sans grant ni action exposée par l’interface. Elle limite modification et annulation aux dossiers Extérieur créés par cette passerelle dans l’établissement, sous profil Réception actif, version attendue et statut pré-installation. Elle utilise les opérations métier existantes et retire les données d’affectation de sa réponse. L’ancienne v1 refuse ces dossiers. L’activation de ce contrat demande sa propre revue, son grant ciblé et une capacité typée explicite avant d’afficher les commandes.

## Recette et prévol

`node tests/postgres/lf391-reception-booking-v2.cjs` réutilise le PostgreSQL jetable sans réseau du dépôt. Le test pose les prérequis v1 sur une fixture. Il vérifie les refus de rôle et d'établissement, l'absence de paramètre table, l'annulation des sondes, les règles de type et de chambre, le rejeu, la concurrence sur une clé et sur la dernière table, le suivi filtré et le repli avec conservation des reçus. La fixture ne remplace pas le catalogue DEV réel. Avant une décision d'activation, comparer les définitions, ACL, RLS et triggers du moteur et de la passerelle au catalogue DEV, puis rejouer sur un clone jetable, notamment la capacité, les horaires, la fermeture de salle, la clôture et les erreurs déterministes. Le prévol catalogue joint est en lecture seule et porte sur les signatures, ACL, propriétaires, empreintes, politiques et triggers. Il ne consulte ni réservations ni profils. Il reste à exécuter sur le catalogue DEV autorisé. Le banc Cloud de cette mission manque d'espace et ne lance plus le shell. La suite d'exécution est à lancer sur un banc autorisé en état.

## Livraisons futures séparées

- **PIN Réception Hôtel (#366).** Créer un périmètre de poste et de profil distinct d'Accueil Restaurant `host`. Réutiliser les protections existantes d'association, de PIN et de révocation. Fixer une fenêtre de travail Hôtel indépendante des rangs Restaurant. Le serveur déduit l'employé et son établissement du poste associé et de la session vérifiée. Prévoir des entrées privées à capacité Réception uniquement et un audit personnel. Tester révocation, changement de poste, frontière de service et accès croisé avec deux établissements et deux profils.
- **Notifications personnelles (#391).** Garder l'événement source et le dossier. Stocker lecture, archivage et masquage par établissement, employé et événement. Les anciens accusés partagés ne déterminent pas le nouveau compteur. Tester deux employés et deux appareils, les actions idempotentes, la restauration des choix personnels et le refus d'une notification hors tenant. Fixer le périmètre des événements Extérieur avant d'élargir le flux.

Le raccord UI #442, l'interface station, la configuration Auth/Edge et la démo hébergée font l'objet d'autorisations distinctes.

## Protection de l'ancienne interface

L'installation se fait dans le schéma private (API absente et EXECUTE révoqué). Le client publié antérieur utilise reception_reservations_v2 : ce nom doit rester absent de public, même pendant la recette de la version actuelle. Le nouveau candidat négocie reception_reservations_v3. ARM déplace les quatre fonctions vers public et accorde EXECUTE dans une transaction ; ROLLBACK retire les droits et les replace dans private, sans effacer les tables/reçus. Si la première proposition a déjà été installée et replacée dans private, UPGRADE renomme uniquement le point de négociation v2 vers v3, après contrôles de catalogue. Aucun changement hébergé n'est implicite.

# RM-TABLES-UX — Écran Tables, maquettes V2

**Statut : PROPOSITION, à relire par Alfred.** Issue #409, PR #410. Base DEV `a232c08`. Maquettes et documentation uniquement. La V2 répond aux recommandations transmises par Dylan le 26/12/2026 et remplace la V1.

**Aucune intégration n'est demandée avant le pilote Mercure du 30 décembre.** Ce dossier ne modifie aucun fichier applicatif et ne réserve aucun fichier partagé.

Maquette à essayer : [`docs/design/rm-tables-ux/`](../design/rm-tables-ux/README.md).

## 1. Pourquoi changer

| Support | Première table aujourd'hui | Première table en V2 |
| --- | --- | --- |
| PC 1440 × 900 | 2 357 px, après environ 2,5 écrans | 318 px |
| Téléphone 390 × 844 | 3 040 px, après environ 3,5 écrans | 511 px |

L'écran actuel est visible en entier ici : [PC](RM-TABLES-UX_assets/actuel-pc-page-entiere.jpg), [téléphone](RM-TABLES-UX_assets/actuel-telephone-page-entiere.jpg).

![Ordinateur](../design/rm-tables-ux/captures/responsable-pc-clair.jpg)

## 2. Correction de la V1

La V1 passait une table en « À vérifier » **avant** la fin prévue. C'était faux. La V2 suit `state()` de `rm-livefloor.js` :

| État affiché | Règle existante | Action rapide |
| --- | --- | --- |
| Libre | Aucun client ni réservation proche | Passage |
| Libre jusqu'à 20:45 | Réservation dans plus de 15 min, contour en pointillés | Ouvrir la fiche |
| Attendus | Réservation dans 15 min ou moins | Je l'accompagne, puis Installer |
| Présence ? | Retard d'au moins `PRESENCE_MINUTES` (20 min) | Vérifier, puis accompagner ou marquer absent |
| Présents | Repas en cours, jauge sur la durée de la réservation | Ouvrir la fiche |
| À vérifier | Fin prévue atteinte ou dépassée | Vérifier le départ |

Une table « À vérifier » reste occupée. Seule une confirmation la libère.

## 3. Parcours en service

1. **Arrivées simultanées.** Le bandeau regroupe les clients de la même heure : nombre, couverts, délai. Sur téléphone, deux lignes puis « Voir les 3 ».
2. **Je l'accompagne.** Le client est pris en charge. Les autres postes voient « Noé l'accompagne » et n'ont pas de bouton d'installation.
3. **Installer.** La table est dite « proposée » jusqu'à ce moment. La personne confirme ou en choisit une autre.
4. **Départ.** « Les clients sont partis », puis « Oui, libérer la table 6 ».

La carte entière ouvre la fiche. Le bouton de la carte fait l'action la plus probable.

| Attendu | Installer | Départ | Présence |
| --- | --- | --- | --- |
| ![](../design/rm-tables-ux/captures/parcours-1-attendu-telephone.jpg) | ![](../design/rm-tables-ux/captures/parcours-2-installer-telephone.jpg) | ![](../design/rm-tables-ux/captures/parcours-4-confirmer-liberation-telephone.jpg) | ![](../design/rm-tables-ux/captures/parcours-5-presence-telephone.jpg) |

## 4. Informations sur les cartes

- **Allergie** : pastille rouge avec le texte, toujours en premier.
- **VIP** couronne dorée, **Habitué** étoile bleue, **Anniversaire** gâteau, **Anniversaire de mariage** cœur, **Autre occasion** fête. Mêmes icônes, couleurs et ordre que `lf-guest-mentions.mjs`.
- **Rang et serveur** : point de couleur et nom, en petit au bas de la carte. Absents de la vue Serveur, qui n'affiche que son rang.
- **Tables fusionnées** : une seule carte double, « 21 » et « 22 » reliées par un maillon ([image](../design/rm-tables-ux/captures/fusion-telephone-clair.jpg)).

## 5. Quatre vues

| Vue | Voit | Ne voit pas |
| --- | --- | --- |
| Responsable Restaurant | Tout le service, capacité, suivi, statistiques, Gestion | |
| Accueil Restaurant | Tout le service, arrivées, tables | Gestion, capacité, statistiques |
| Serveur (PIN) | Les tables et arrivées de son rang | Les autres rangs, Gestion, statistiques |
| Réception hôtel | Réservations de l'hôtel, disponibilités, notifications | Tables, rangs, fusions, Live Floor, Coup de feu |

La Réception garde ses quatre espaces livrés par #391. La maquette aligne seulement leur présentation. Aucun nombre de places n'y est affiché.

| Accueil | Serveur, sombre | Réception |
| --- | --- | --- |
| ![](../design/rm-tables-ux/captures/accueil-tablette-debout-clair.jpg) | ![](../design/rm-tables-ux/captures/serveur-telephone-sombre.jpg) | ![](../design/rm-tables-ux/captures/reception-tablette-debout-clair.jpg) |

Formats et thèmes : téléphone, tablette debout, tablette à plat, ordinateur, en clair et en sombre, plus le plein écran. États : chargement, hors ligne, erreur, sans client. Toutes les images sont dans [`captures/`](../design/rm-tables-ux/captures/).

## 6. Capacité et statistiques

- La capacité part des **salles ouvertes** (#406). Une salle en réserve est nommée mais non comptée.
- **Places libres** : personne n'y est assis maintenant. **Réservables** : ce qui reste une fois les tables promises déduites. Les deux chiffres sont côte à côte avec leur définition.
- Les statistiques sont repliées par défaut, en bas de page, pour le Responsable seulement.

## 7. Mouvement

| Moment | Effet | Durée |
| --- | --- | --- |
| Table installée ou libérée | Un halo part de la carte, une seule fois | 700 ms |
| Jauge de repas | Avance en douceur, pointe lumineuse | 320 ms |
| Ouverture d'une fiche | Monte depuis le bas | 320 ms |
| Appui sur un bouton | Léger enfoncement | 120 ms |

Rien ne clignote et aucune animation ne retarde une action. Tout s'arrête avec « réduire les animations ».

## 8. Améliorations ajoutées, et pourquoi

1. **Tables, Live Floor et Coup de feu dans un même sélecteur**, au même endroit sur chaque appareil. Aujourd'hui, sur téléphone, Live Floor et Coup de feu sont dans le menu du compte.
2. **« Libre jusqu'à 20:45 »** au lieu d'« Attendus » pour une réservation lointaine. La table reste utile, et l'écran dit la même chose que Live Floor.
3. **Filtre « À vérifier »** : tout ce qui demande un contrôle en un geste.
4. **Clients sans table** visibles dans « Ensuite » avec « Table à choisir », pour ne pas les découvrir à leur arrivée.
5. **Repères `data-guide`** sur les zones clés (arrivées, tables, filtres, accès rapide, synchronisation), pour accrocher le futur didacticiel LF-ONBOARDING-01.

## 9. Dépendances et points à trancher

| Sujet | État constaté | Décision attendue |
| --- | --- | --- |
| Je l'accompagne | #405 ouverte, contrat serveur inactif | N'afficher le bouton au Restaurant partagé qu'une fois ce contrat actif |
| Nom de la personne qui accompagne | #405 prévoit « Un autre poste accompagne ce client. », sans nom, au Restaurant partagé ; le poste PIN affiche un nom | Garder les deux textes ou les unifier ? |
| VIP, habitué, occasions | Lecture privée proposée dans #393, activation à confirmer | Ne rien afficher avant activation |
| Allergies | Déjà transmises par le contrat existant | Confirmer qui voit le détail : Accueil et Serveur compris ? |
| Passage par un serveur | Droit `walkIn` fourni par le serveur | Bouton visible seulement si ce droit est accordé |
| Encore à table, 15 min de plus | Présent dans `rm-livefloor.js` ; disponibilité en service réel non vérifiée | Confirmer l'action réelle avant de la proposer |
| Réservables | Simple décompte dans la maquette | Utiliser le moteur de disponibilité, jamais ce calcul |
| Sessions et rangs | #407 fusionnée le 26/12, inactive côté serveur selon le registre | Vues Accueil et Serveur à intégrer après activation |
| LF-ONBOARDING-01 | Aucune issue trouvée sous ce nom | Donner la référence pour vérifier les repères |

## 10. Découpage suggéré, après le pilote et sur accord écrit

1. Ordre des blocs et sélecteur d'affichage, en présentation seule.
2. Cartes : états, jauge, rang, fusion, allergies.
3. Fiche de table et départ à vérifier, avec les actions existantes.
4. Bandeau d'arrivées et « Je l'accompagne », après #405.
5. Vues Accueil et Serveur, après l'activation des sessions.

Fichiers à fort risque de conflit : `v3-connected.html`, `service-v3.js`, `service-v3.css`, `sw.js`.

## 11. Vérifications et limites

Vérifié dans Chromium, sur la maquette :
- 31 images sans texte coupé ni débordement, boutons d'au moins 44 px ;
- contrastes d'au moins 4,5:1 (3:1 pour les grands textes) sur téléphone et ordinateur, vues Responsable, Serveur et Réception, dans les deux thèmes ;
- 12 contrôles de parcours réussis : prise en charge, installation sur une autre table, confirmation de libération, cloisonnement Serveur et Réception, hors ligne, clavier, aucune requête externe.

Non vérifié : appareils réels, lecteur d'écran, `dev.livefloor.fr` dans un navigateur, performance une fois intégré. Réservations, Ajouter, Passages, Gestion et le plan Live Floor ne sont pas redessinés. Coup de feu est simulé par une mise en avant des tables à traiter. Les données et les statistiques sont fictives.

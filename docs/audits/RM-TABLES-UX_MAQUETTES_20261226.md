# RM-TABLES-UX — Écran Tables allégé (maquettes)

**Statut : PROPOSITION, à relire par Alfred.** Issue #409. Documentation uniquement, base DEV `a232c08`. Direction appréciée par Dylan le 26/12/2026 ; intégration non autorisée à ce stade.

## 1. Constat sur l'écran actuel

| Support | Position de la première table | Hauteur de la page |
| --- | --- | --- |
| PC 1440 × 900 | 2 357 px, environ 2,5 écrans plus bas | 2 817 px |
| Tablette 1180 × 820 | 2 410 px | 3 012 px |
| Téléphone 390 × 844 | 3 040 px, environ 3,5 écrans plus bas | 4 292 px |

- Le nombre de couverts installés apparaît quatre fois avant la première table.
- Le bouton « Voir les tables » sert surtout à compenser la longueur de la page.
- Mesures faites en local avec 16 tables et 11 réservations fictives.

![Téléphone, avant et après](RM-TABLES-UX_assets/avant-apres-telephone.png)

![PC, avant et après](RM-TABLES-UX_assets/avant-apres-pc.png)

## 2. Proposition

| Bloc | Aujourd'hui | Proposé | Code actuel concerné |
| --- | --- | --- | --- |
| Actions | 4 boutons | Passage, Ajouter un client, Rechercher | `.quickActions` |
| Bandeau vert | Suivi du service et courbe 14 jours | Prochaine arrivée avec « Installer », puis les quatre chiffres une seule fois | `rm-ux-pack.js`, `#kpis` |
| Tables | En bas de page | Juste après le bandeau ; salle et filtres avec leur nombre | `.content` |
| Carte de table | Statut, personnes, places | Nom, temps restant avec barre, allergie ou chambre, « À vérifier » en orange | `service-v3.js` ; un calcul « Reste … » existe dans `rm-ux-pack.js` |
| Suivi des arrivées | Grand bloc détaillé | Trois barres avec le seuil conseillé | `#rushDashboard` |
| Occupation et disponibilité | Deux grands blocs | Un bloc « Capacité » | `#currentOccupancy` |
| Statistiques | Dans le bandeau, en haut | En bas de page | `rm-ux-pack.js` |

Principe : en haut ce qui sert pendant le service, en bas ce qu'on consulte au calme.

### Tablette
![Tablette debout](RM-TABLES-UX_assets/tablette-debout.png)

![Tablette à plat](RM-TABLES-UX_assets/tablette-a-plat.png)

### Téléphone, page entière
![Téléphone, page entière](RM-TABLES-UX_assets/telephone-page-entiere.png)

## 3. Découpage suggéré

1. **Ordre des blocs** : remonter les tables, regrouper les chiffres, descendre capacité et statistiques.
2. **Cartes de table** : nom, temps restant, repères.
3. **Bandeau « Prochaine arrivée »** : « Installer » doit passer par le parcours et les contrôles existants, sans nouvelle écriture.
4. **Menu réduit sur tablette à plat** et accès direct au Coup de feu sur téléphone.

L'option la moins risquée est une couche de présentation dans `rm-ux-pack.css/js`, comme les versions précédentes. Fichiers à fort risque de conflit si la structure change : `v3-connected.html`, `service-v3.js`, `service-v3.css`, `sw.js`.

## 4. Points à trancher

- **Allergies et mentions** : qui peut les voir sur les cartes ? À aligner sur les mentions privées (#393) avant tout affichage.
- **« À vérifier »** : dans la maquette, la table passe en orange vers la fin des 1 h 30. Reprendre la règle du Coup de feu et de Live Floor plutôt qu'en créer une autre.
- **Capacité** : « tables libres sans réservation » est un simple décompte dans la maquette. Le calcul réel doit venir du moteur de disponibilité.
- **Statistiques** : le total sur 7 jours et l'évolution sont des ajouts. Vérifier que l'historique chargé est complet avant de les afficher.
- **Affichage de Live Floor** : l'entrée de menu reste sur PC et tablette à plat ; sur téléphone et tablette debout, elle reste dans le menu du compte.

## 5. Limites

- Toutes les données des images sont fictives.
- Écran actuel observé en local avec un serveur simulé, dérivé du banc `tests/browser/rm-ops-live-placement.cjs`. `dev.livefloor.fr` n'a pas été ouvert dans un navigateur, et rien n'a été testé sur un appareil réel.
- Non dessinés : mode sombre, espace Réception, vue employé, tables fusionnées, états vide, hors ligne et chargement.
- Accessibilité et performance de la version intégrée non mesurées.
- `source/` contient les maquettes de référence (structure, tailles, couleurs). Ce n'est pas du code à intégrer tel quel.

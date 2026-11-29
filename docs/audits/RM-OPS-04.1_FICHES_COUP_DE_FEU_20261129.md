# RM-OPS-04.1 — Ergonomie des fiches Coup de feu

Base DEV `c86e3f6`. [Suivi #296](https://github.com/DylanL-Dev/RestoManager/issues/296)

La croix Lucide « Fermer la fiche » reste dans la rangée de commandes pendant le défilement. La poignée réduit ou agrandit la fiche. La fermeture revient aux arrivées, ferme la sélection de dossier et le choix local de table, efface la recherche et redonne le focus au titre de la liste. Elle ne déclenche aucune opération sur une réservation ou une affectation.

Le formulaire de passage et l’éditeur d’installation demandent confirmation avant de fermer une fiche qui contient une saisie. Annuler la confirmation conserve cette saisie. La fermeture reste visible pendant un enregistrement et redevient utilisable quand l’opération se termine.

Sur mobile, le bouton « Je l’accompagne » prend place sous le client. Sur les formats plus larges, il reste à côté des informations. La poignée, la croix et ce bouton offrent des cibles d’au moins 44 px. La fiche mobile conserve son défilement, avec un retrait pour la rangée de commandes. Les ressources et le cache PWA sont versionnés.

## Recette

Le parcours Chromium dédié vérifie les fiches de réservation, de table, de passage et de client installé à 320, 360, 390 et 430 px, les thèmes clair et sombre, le défilement, la réduction, le clavier, la conservation de la saisie et la fermeture sans changement des données fictives. La suite Coup de feu couvre aussi les tailles tablette et ordinateur.

Correctif frontend pour DEV. Aucun changement SQL ou routage.

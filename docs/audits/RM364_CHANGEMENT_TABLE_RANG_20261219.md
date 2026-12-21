# RM364 · Changer de table dans son rang (DEV)

[#364](https://github.com/DylanL-Dev/RestoManager/issues/364), base DEV initiale `6c7a648`, réconciliée avec les sessions #367 (`9a5200d`). Depuis l’accompagnement Live Floor, sélectionner une autre table simple du même rang sans installer le client. Les fusions, passages, permutations et changements de rang restent au Responsable. L’interface de Coup de feu ne propose pas cette action.

L’opération privée réutilise la session et l’accompagnement #355, les verrous de mutation et le garde de capacité existants. La disponibilité est revérifiée avant l’écriture ; le dossier et les autres affectations restent inchangés en cas de refus. Une réservation à table promise ne peut pas être déplacée par ce parcours. Les déclencheurs existants changent la version et notifient la donnée partagée. Aucune permission n’est donnée aux rôles des clients ni aux écrans administrateur. Le rôle Accueil Restaurant conserve ses accès existants dans tout l’établissement, mais le nouveau parcours RM364 reste réservé au Serveur avec un rang attribué.

## Ordre et retour arrière

Autorisation DEV et preuve de recette nécessaires avant toute publication. Vérifier la présence de #349 et #355. Appliquer le SQL transactionnel du lot, mettre à jour la passerelle DEV, puis publier les assets sur le poste employé protégé uniquement. En cas de retour arrière : restaurer la page/les assets puis la passerelle, et retirer la fonction privée avec le SQL de repli. Conserver les changements de table déjà confirmés et le journal ; la contrainte du journal conserve la valeur `reassign` pour préserver l’historique.

## Recette

- `node --test tests/rm364-employee-reassignment.test.cjs` : contrat de la passerelle, sans identifiants réels.
- `node --test tests/postgres/rm364-employee-reassignment.cjs` : base isolée (Docker en CI locale, ou PostgreSQL embarqué pour la vérification ciblée). Option compatible, refus hors rang et capacité, promesse et conflit après proposition, version périmée, installation séparée, refus après installation et retour arrière.
- `RM364_SCENARIO=1 npm run test:employee-service:browser` : confirmer le parcours sous Chromium. Ne pas activer sur un établissement de travail sans la recette authentifiée isolée et l’accord DEV spécifique.

## Recette concurrente multi-postes (coordination du 21 décembre)

### Prévol pour Alfred

- Relever le SHA de la #365 et l’environnement effectivement servi sur DEV. Vérifier les prérequis #349, #355 et les sessions #367, l’ouverture du service, les versions compatibles du poste et de la passerelle, et le droit d’exécution limité au rôle privé de la passerelle. Prévoir les versions du poste et de la passerelle à restaurer ainsi que le SQL de repli existant. Toute opération hébergée demande l’autorisation DEV appropriée.
- Préparer dans un établissement de recette deux profils Serveur fictifs, deux postes associés séparément et deux réservations fictives indépendantes au même créneau. Affecter à ces profils le même rang avec trois tables simples compatibles. Prévoir une quatrième table dans un autre rang et un profil sans le droit RM364. Éviter les sources occupées, les fusions, les tables promises et les maintiens sur la destination. Noter les affectations et versions des deux réservations ainsi que le nombre d’actions `reassign` avant l’essai. Conserver les codes d’association, PIN et sessions en dehors des preuves.

### Scénario de concurrence

1. Sur chaque poste, ouvrir Live Floor, accompagner l’une des deux réservations et ouvrir le menu Changer de table. Vérifier que la même table libre est proposée sur les deux postes et que l’autre rang est absent. Vérifier qu’un profil sans le droit RM364 ne dispose pas de l’action. Sur l’un des postes, utiliser une fois Garder la table actuelle et vérifier que l’affectation est préservée avant de rouvrir le menu.
2. Confirmer la même destination sur les deux postes pendant que les deux propositions sont affichées. Attendre une confirmation et un refus de conflit, quel que soit l’ordre. Si le rafraîchissement retire la seconde proposition avant la confirmation, recommencer avec deux dossiers de recette libres et conserver les preuves d’une tentative où les deux demandes ont atteint le serveur.
3. Vérifier que la destination porte une seule affectation et une seule action `reassign`, que le client gagnant reste `arrived`, et que le perdant conserve sa table initiale, son statut et sa version. Vérifier les deux postes après leur rafraîchissement, sans recharger la page. Pour le perdant, rouvrir le menu et contrôler que la destination prise ne figure plus parmi les choix.

### Vérification du repli

Restaurer d’abord le poste et la passerelle précédents, puis utiliser le SQL de repli de la #365 avec l’autorisation requise. Contrôler que le bouton et l’opération RM364 ont disparu, que la fonction privée est retirée, que l’action confirmée est toujours dans le journal et que les deux réservations gardent leur affectation. Refaire une lecture du service et l’accompagnement normal avec les postes de recette. Le repli de la fonctionnalité conserve les écritures déjà confirmées.

### Harnais local

Commande pour le candidat #365 : `CHROMIUM_PATH=/usr/bin/chromium node tests/browser/rm364-multi-postes.cjs`. Le harnais sert le poste et la passerelle existants en boucle locale et réutilise la fixture PostgreSQL sans réseau. Les deux confirmations sont synchronisées à l’entrée de la base avec une attente bornée. Les réponses et les instantanés des deux navigateurs sont vérifiés en plus du journal et des affectations en base. Le repli local simule le retrait de l’opération dans la passerelle avant d’exécuter le SQL existant. La restauration des assets du poste et la recette hébergée restent à vérifier par Alfred.

Résultats isolés sur `39e7f1b` : deux confirmations ont atteint la passerelle pour Table 24. Un HTTP 200 et un HTTP 409, une affectation et une seule action `reassign`. Le poste refusé a conservé l’affectation, le statut et la version de son dossier. Les deux postes ont reçu l’instantané corrigé et la destination prise a disparu des choix du poste refusé. Après le repli, la fonction privée était absente, la passerelle locale refusait l’action et les affectations et le journal ont été conservés. Les deux tests existants de contrat et de droits PostgreSQL sont également verts.

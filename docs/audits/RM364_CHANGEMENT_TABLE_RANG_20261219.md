# RM364 · Changer de table dans son rang (DEV)

[#364](https://github.com/DylanL-Dev/RestoManager/issues/364), base DEV initiale `6c7a648`, réconciliée avec les sessions #367 (`9a5200d`). Depuis l’accompagnement Live Floor, sélectionner une autre table simple du même rang sans installer le client. Les fusions, passages, permutations et changements de rang restent au Responsable. L’interface de Coup de feu ne propose pas cette action.

L’opération privée réutilise la session et l’accompagnement #355, les verrous de mutation et le garde de capacité existants. La disponibilité est revérifiée avant l’écriture ; le dossier et les autres affectations restent inchangés en cas de refus. Une réservation à table promise ne peut pas être déplacée par ce parcours. Les déclencheurs existants changent la version et notifient la donnée partagée. Aucune permission n’est donnée aux rôles des clients ni aux écrans administrateur. Le rôle Accueil Restaurant conserve ses accès existants dans tout l’établissement, mais le nouveau parcours RM364 reste réservé au Serveur avec un rang attribué.

## Ordre et retour arrière

Autorisation DEV et preuve de recette nécessaires avant toute publication. Vérifier la présence de #349 et #355. Appliquer le SQL transactionnel du lot, mettre à jour la passerelle DEV, puis publier les assets sur le poste employé protégé uniquement. En cas de retour arrière : restaurer la page/les assets puis la passerelle, et retirer la fonction privée avec le SQL de repli. Conserver les changements de table déjà confirmés et le journal ; la contrainte du journal conserve la valeur `reassign` pour préserver l’historique.

## Recette

- `node --test tests/rm364-employee-reassignment.test.cjs` : contrat de la passerelle, sans identifiants réels.
- `node --test tests/postgres/rm364-employee-reassignment.cjs` : base isolée (Docker en CI locale, ou PostgreSQL embarqué pour la vérification ciblée). Option compatible, refus hors rang et capacité, promesse et conflit après proposition, version périmée, installation séparée, refus après installation et retour arrière.
- `RM364_SCENARIO=1 npm run test:employee-service:browser` : confirmer le parcours sous Chromium. Ne pas activer sur un établissement de travail sans la recette authentifiée isolée et l’accord DEV spécifique.

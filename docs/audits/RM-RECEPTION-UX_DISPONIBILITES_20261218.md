# RM-RECEPTION-UX — Disponibilités et alternatives Réception

Ticket [#360](https://github.com/DylanL-Dev/RestoManager/issues/360), maquette validée [#361](https://github.com/DylanL-Dev/RestoManager/pull/361). Ce lot indépendant est basé sur DEV `1090173` et n’est raccordé à aucun écran hébergé.

- `createReceptionAvailabilityPanel(root, onChoose)` traduit le verdict du moteur existant en messages Réception. Il ne rend ni le message interne du moteur, ni les tables, ni le nombre de combinaisons de tables.
- L’appelant fournit uniquement le verdict et les alternatives déjà vérifiées pour le formulaire courant, dans l’ordre du moteur. Le composant ne prédit pas de disponibilité, ne calcule pas le nombre de couverts et n’écrit jamais dans le moteur ni dans la session.
- Choisir une alternative émet seulement `{ date, time }` sans confirmation automatique. Le formulaire conserve les autres valeurs. Rafraîchir, changer la saisie ou perdre la connexion doit remettre le panneau en état de vérification ou hors connexion ; les anciens boutons deviennent inactifs.
- Lors du raccordement, limiter le flux côté serveur au rôle Réception et à son établissement au moyen du socle #355, ignorer toute réponse tardive liée à une autre saisie ou session, puis vérifier une dernière fois au moment de confirmer. Tester l’alternative après concurrence sur deux postes à la recette authentifiée.
- Aucun changement des fichiers réservés par #355 ou #361, de l’authentification, des permissions, du moteur, des données ou de la PWA. Rapport d’étape dans le ticket #360 ; intégrer l’entrée au registre lors du raccordement, après libération du fichier partagé par #355.

## Recette isolée

- `node --test tests/rm-reception-availability-panel.test.cjs tests/reception-weekly-readonly.test.cjs tests/reception-table-roles-ui.test.cjs` : 9 contrôles.
- `node tests/browser/rm-reception-availability-panel.cjs` : réutilise le moteur de décision existant sur données fictives, sans trafic extérieur. Couvre 390, 834 et 1440 px, clair et sombre, sélection au toucher/clavier, conservation de la saisie, passage après minuit, retrait des choix hors connexion et restitution du focus.
- Non testé par ce lot : serveur de réservation, véritables comptes Réception, isolation entre hôtels ni appareils physiques. Pas d’activation ni de déploiement.

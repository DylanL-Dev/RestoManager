# Live Floor plein écran — Plan d’implémentation

> Exécution directe sur branche DEV dédiée. Tests de navigateur locaux sur données fictives.

**But :** réaliser le choix validé sur #334, suivi d’implémentation #336.
**Architecture :** garder le cadre LF13 ; utiliser la racine du document comme cible native pour inclure les confirmations existantes ; suspendre l’interface du plan sans remonter le module ni perdre le cadrage. Disposition utilise exactement l’éditeur et les contrôles de publication existants.
**Limites :** aucune modification des droits, du catalogue, des contrats Supabase ou de MAIN/V3.

- [ ] Reproduire en navigateur l’absence de plein écran sur téléphone/PC et la perte d’état lors de l’ouverture de Coup de feu.
- [ ] Rendre Service plein écran disponible sur les trois supports, avec recherche et accès aux arrivées ; tester natif et repli.
- [ ] Afficher la bascule explicite Disposition seulement pour Restaurant habilité sur tablette paysage et ordinateur. Masquer les actions de service, conserver brouillon/publication distincts et revenir à Service si la surface devient trop petite.
- [ ] Faire passer les tests tactiles, souris, Réception, confirmations, recadrage et persistance ; versionner le cache et soumettre la PR vers DEV.
- [ ] Vérifier CI, rollback LF13 et version Render avant de déclarer disponible.

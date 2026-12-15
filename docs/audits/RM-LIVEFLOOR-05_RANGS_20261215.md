# RM-LIVEFLOOR-05 : rangs par service (DEV)
Le menu Restaurant ouvre une fenêtre séparée, avec les rangs du service et, en l'absence de répartition enregistrée, les rangs du plan publié. Les modèles nommés sont réutilisables ; la création d'un modèle portant un nom déjà pris ne l'écrase pas. « Fermer » abandonne les changements locaux. Le brouillon de disposition conserve ses propres rangs par défaut.
La clé suit le jour du début du service en Europe/Paris. Les révisions évitent d'écraser une modification simultanée. Les lectures et écritures restent réservées au profil fb_admin de l'établissement ; les tables doivent appartenir à son catalogue actif. Aucun changement de privilège Réception ou de mécanisme de réservation.

## Validation et repli
- Recette navigateur isolée : deux contextes authentifiés simulés, dîner du jour précédent à 00 h 15, midi inchangé, modèle réutilisable et brouillon/publication distincts. Aucune donnée client.
- Contrôles SQL isolés : voir `tests/sql/rm-livefloor-service-ranks.sql` (fixture synthétique, pas à exécuter sur Supabase partagé). Vérifier sur DEV l'état de la migration et l'identité de l'établissement QA avant toute recette hébergée.
- Repli applicatif : redéployer LF15 (dep-dcfa2tom7kps73dn7lr0). Conserver les nouvelles données ; pas de suppression SQL automatique ni de modification du plan. Pas d'activation V3/MAIN/PROD.

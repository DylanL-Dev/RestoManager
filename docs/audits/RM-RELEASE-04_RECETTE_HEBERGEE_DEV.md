# Recette hébergée RM-RELEASE-04 (DEV uniquement)

Le workflow de paquet déjà présent teste une origine simulée sans accès au Render DEV authentifié. Le nouveau contrôle part d’un `push` vers `alfred/rm-release-04-hosted-dev` exclusivement, sans `workflow_dispatch` ni modification de MAIN. Render ne surveille pas cette branche. Le job sans secret compare six actifs du site au candidat. Il ne valide pas les parcours.

## Paramétrer depuis un navigateur (sur mobile, activer au besoin le mode « site pour ordinateur »)

1. Dans [Settings → Environments](https://github.com/DylanL-Dev/RestoManager/settings/environments), créer `rm-qa-render-dev`.
2. Dans « Deployment branches and tags », sélectionner « Selected branches and tags ». Autoriser exclusivement la branche exacte `alfred/rm-release-04-hosted-dev`, aucun wildcard ni tag. Restreindre les droits de modification de la branche aux personnes de confiance et, si disponible, exiger la revue propriétaire avant accès à l’environnement, sans contournement administrateur.
3. Dans « Environment secrets » de cet environnement seulement, ajouter `RM_QA_RESTAURANT_PASSWORD` (Restaurant A) et `RM_QA_RECEPTION_PASSWORD` (Réception). Aucun secret au niveau du dépôt, ni identifiant PROD ni clé Supabase privilégiée.
4. Après revue, lancer par un push autorisé sur la branche dédiée, arbre identique au candidat revu, message exact `test(qa): autoriser la recette DEV hébergée`. Sans ce push, le job avec secrets est ignoré ; ne pas activer les journaux de débogage.

La création ordinaire via Réception affecte une table côté serveur. Pour tester une réservation réellement non affectée, utiliser une réservation fictive contrôlée, créée autrement par un opérateur DEV autorisé. L'identifiant exact est fourni via la variable d'environnement GitHub `RM_QA_FIRST_SEAT_FIXTURE_ID`. Le script n'accepte qu'une réservation réservée de deux couverts du laboratoire exact, nommée `RM04QA-FIRST-<UUID de la réservation>`, avec chambre fictive et sans table. L’absence de fixture ne constitue jamais une validation du parcours.

Ne publier ni session, capture, trace réseau, journal navigateur ni fichier d’authentification. Consigner sur #301 uniquement le lien vers l’exécution, les statuts des scénarios, le nettoyage et les références non sensibles.

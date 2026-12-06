# Recette hébergée RM-RELEASE-04 (DEV uniquement)

Le workflow de paquet déjà présent teste une origine simulée sans accès au Render DEV authentifié. Cette recette part d’un `push` sur `alfred/rm-release-04-hosted-dev` exclusivement, sans `workflow_dispatch` et sans modifier MAIN. Render ne surveille pas cette branche. Le job sans secret contrôle les garde-fous, l’isolation sur deux sessions fictives et six actifs publics de DEV ; ce n’est pas un PASS fonctionnel.

## Paramétrer depuis un navigateur (sur mobile, activer « site pour ordinateur » au besoin)

1. Dans [Branches](https://github.com/DylanL-Dev/RestoManager/settings/branches), protéger la seule branche `alfred/rm-release-04-hosted-dev` contre les suppressions et pushs forcés. Réserver les modifications aux opérateurs de confiance. Ne pas imposer le passage par PR sur cette branche de recette.
2. Dans [Environments](https://github.com/DylanL-Dev/RestoManager/settings/environments), créer `rm-qa-render-dev`. Au titre de « Deployment branches and tags », autoriser exclusivement la branche exacte `alfred/rm-release-04-hosted-dev`, aucun wildcard ni tag. Exiger une revue propriétaire avant accès à l’environnement.
3. Dans les **secrets de cet environnement** seulement, ajouter `RM_QA_RESTAURANT_PASSWORD` (Restaurant A) et `RM_QA_RECEPTION_PASSWORD` (Réception). Aucun secret au niveau dépôt, aucun token Supabase privilégié, aucun accès PROD.
4. L’opérateur vérifie les protections et l’arbre approuvé avant le push d’activation. Le propriétaire approuve ensuite le job dans Actions. Ne pas activer les journaux de débogage.

## Jeu d’essai et reprise

Réception affecte une table côté serveur. Un opérateur autorisé prépare donc une seule réservation fictive, exclusivement dans le laboratoire DEV, juste avant le lancement : nom `RM04QA-FIRST-<UUID>`, ID égal à cet UUID, chambre fictive libre à six chiffres, deux couverts, 90 minutes, statut réservé et aucune affectation. Aucun réglage d’horaires, de tables ou de profils n’est modifié. Le message du commit approuvé est `test(qa): autoriser la recette DEV hébergée`, puis une ligne vide et `QA-fixture: <UUID>`. Aucun paramètre supplémentaire n’est à saisir dans GitHub. Sans cette dernière ligne, seule la partie minuit peut être validée.

Le script utilise deux contextes authentifiés isolés. Après toute tentative, le nettoyage normal et l’étape de reprise vérifient les seules réservations fictives exactes ; la reprise se reconnecte avec Restaurant A et ne dépend pas de Realtime. Le dossier minuit et sa clé de brouillon sont déterministes par identifiant de run et numéro de tentative. Une annulation forcée ou la perte du runner peuvent empêcher l’étape de reprise : vérifier alors en lecture seule l’UUID du commit et le dossier du run dans le laboratoire, puis retirer uniquement les lignes fictives identifiées. Ne jamais effacer par préfixe. Les clés d’idempotence serveur suivent la rétention applicative.

Ne publier ni session, capture, trace réseau, journal navigateur ni fichier d’authentification. Consigner sur #301 uniquement les résultats, le nettoyage et les références non sensibles. Un contrôle préalable vert ou un job ignoré n’est pas un PASS métier.

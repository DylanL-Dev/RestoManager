# LF-PORTAL-ALIAS-DEV — raccord navigateur après réglages Cloudflare et API

Base DEV publiée `e64a69cdfe61da2ae874d11cc28ae04f91ef13bf`. Rattachement #394 / RM-015. Le 29/12 Dylan a autorisé uniquement l'ajout de `dev.livefloor.fr` aux deux listes Cloudflare et API DEV ; vérifiées après changement, ancien domaine HTTP 204, nouvel alias HTTP 204, origine non autorisée HTTP 403. Réglages DNS, compte, clés, envoi et PROD inchangés. Aucun établissement réarmé ni réservation créée.

## Cause restante, reproduite avant correction
La garde `reservation/environment.mjs` rejetait tout hôte non Render/non local, même si l'API DEV et Turnstile acceptent l'alias. Le contrôle opérateur DEV restait également réservé au nom historique. Test ajouté rouge : erreur « Cette page ne peut pas utiliser le service de développement. »

## Correctif et limites
Autoriser **uniquement** l'origine HTTPS exacte `https://dev.livefloor.fr` dans la garde DEV existante ; conserver le comportement historique et local, l'API DEV exacte, l'interdiction des domaines officiels/preview/lookalikes/ports/protocole HTTP, la garde production et les vérifications de challenge inchangées. Le contrôle manuel reste strictement limité aux deux origines DEV approuvées ; il ne crée aucune réservation. Version `lfdevorigin1` pour le graphe d'import et ses entrées.

## Recette et livraison
Tests unitaires ciblés de configuration/production 12/12 (archive avec métadonnées Git locales requises pour le test de paquet), y compris refus API PROD et contrôles Siteverify isolés. Le vrai widget et une réservation fictive nécessitent une recette séparée via laboratoire autorisé, sans contournement du CAPTCHA. L'envoi automatique reste désactivé. PR brouillon, aucun nouvel accès, migration ni publication. Retour arrière code : conserver le lot antérieur exact ; configuration : retrait de la seule origine ajoutée dans les deux listes après comparaison, si nécessaire et autorisé. Aucun autre domaine modifié.

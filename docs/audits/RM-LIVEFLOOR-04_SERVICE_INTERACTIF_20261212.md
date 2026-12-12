# RM-LIVEFLOOR-04 · Service interactif DEV

Base vérifiée `a47aa8720461b7b7d15d4a73eb8d3d20e224e4d7`, tête de `feature/v3-supabase-full-clone` au départ. Suivi [#329](https://github.com/DylanL-Dev/RestoManager/issues/329).

## Parcours et droits

- Restaurant ouvre la confirmation Coup de feu depuis une réservation, une suggestion ou une table du plan. `Retour au plan` réaffiche le service partagé et rend le focus à la table ou au dossier lorsque l’élément est encore disponible. Le placement propose jusqu’à deux choix parmi les tables dessinées, vérifiés par le moteur existant. La fiche Coup de feu conserve son catalogue complet.
- L’affectation et l’installation d’une réservation, le passage, la permutation, l’installation sur une fusion prévue, le passage sur une fusion autorisée et la libération empruntent les confirmations et les capacités déjà présentes dans Coup de feu. Les champs et motifs d’indisponibilité proviennent du même parcours. Lorsque le contrat serveur ne permet qu’un aperçu, les actions Coup de feu restent limitées à cet aperçu. Le menu conserve l’accès au mode complet.
- Le raccord compare l’identité de service, la révision, le statut du dossier et les identifiants stables des tables. Coup de feu recalcule ensuite l’aperçu et invalide une confirmation devenue obsolète. Les contrôles du serveur restent ceux des RPC existantes.
- Réception consulte les arrivées et les occupations via son instantané partagé. Elle utilise le plan calculé à partir du catalogue autorisé. Les politiques existantes réservent les dispositions publiées et les brouillons aux comptes Restaurant. La simulation, la gestion du plan et les commandes d’arrivée, d’installation et de libération restent réservées au Restaurant dans Live Floor.
- Les rangs, les formats des plans et l’identification des tables conservent leurs parcours existants. Le bouton du compte conserve le comportement LF10. La simulation Live Floor conserve ses données et son stockage fictifs. La feuille de confirmation ouverte depuis le plan utilise exclusivement le service partagé.

## Recette isolée

La fixture `tests/fixtures/rm-ops-05.cjs` représente 192 couverts, 49 dossiers et 24 tables. L’audit compare le calcul classique, le moteur et la simulation, notamment le chevauchement de T2 et la limite exacte de T7. La suite Coup de feu réutilise cette fixture pour les indisponibilités, la permutation, les fusions et le passage avec réaffectation. Les scénarios Live Floor utilisent un serveur HTTP local, des réponses Supabase fictives et des événements d’instantané injectés. Ils exercent l’interface et le raccord entre deux profils, ainsi que le refus d’un instantané portant l’identité d’un autre établissement.

| Commande | Résultat local |
| --- | --- |
| `npm ci --cache /tmp/rm-lf11-npm-cache` | Dépendances installées |
| `python3 scripts/live-floor/build.py --check` et `npm run test:syntax` | Bundle reproductible, 328 contrôles syntaxiques réussis |
| `npm test` | 573 réussites |
| `node tests/rm-ops-05-audit.cjs` | Audit comparatif exécuté, résultat de 192 couverts sur 24 tables |
| `node tests/browser/rm-ops-express.cjs --ops05` | RM-OPS-05 et RM-OPS-05.1 réussis |
| `node tests/browser/rm-ops-express.cjs --live-floor` | 390, 834 et 1440 px, scénario de service, révocation et libération réussis |
| `node tests/browser/rm-livefloor-persistence.cjs` | Parcours d’édition, brouillons, publication et conflit réussis sur transport fictif |
| `npm run test:rm-ops:browser` | Contrat frontal, coupure réseau, conflit de révision et refus Réception réussis |

Les tests navigateur ont utilisé le Chromium installé dans Cloud, via `executablePath: '/usr/bin/chromium'` dans le lanceur Playwright. Le CDN Playwright a répondu HTTP 403.

Le script `npm run test:express:supabase` a été lancé pour contrôler le contrat Realtime authentifié sur conteneurs isolés. Le téléchargement de `wal2json` a renvoyé HTTP 403 avant le démarrage de la pile. La preuve applicative reste celle des instantanés fictifs. La suite hébergée avec écritures est restée hors périmètre. L’hébergement et les bases partagées sont restés hors de la recette.

## Intégration PWA confiée à Alfred

Après coordination avec [#327](https://github.com/DylanL-Dev/RestoManager/pull/327), actualiser les références de `rm-livefloor-connection.mjs` et de `service-v3-screens.js` dans `v3-connected.html` et `v3-mobile-verification-20261109.html`. Utiliser respectivement `2027.5-lf11` et `2027.4-ops051-lf11`. Renouveler ensemble le nom du cache dans `sw.js` et vérifier la coexistence d’un onglet LF10 avec un brouillon et d’un onglet ouvert après activation. Les ressources sont déjà recensées dans la liste du cache. Ce lot livre les modules et les tests locaux, avec les trois fichiers communs réservés à l’intégration de #327.

Le filtre de service de Coup de feu reste applicable aux opérations ouvertes depuis le plan. Le test couvre la plage du soir de la fixture. Le correctif d’intégration Alfred couvre une table encore occupée à 00 h 15 (heure de Paris) : le plan reste en direct, l’annulation de la confirmation n’écrit rien, et une seule libération rend la table disponible. Les autres actions hors service restent bloquées. C’est une recette locale avec données fictives, pas une recette authentifiée sur Render DEV.

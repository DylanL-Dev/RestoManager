# RM-019.1 — Finalisation du Centre d’assistance Créateur

Mission [#385](https://github.com/DylanL-Dev/RestoManager/issues/385), préparée sur DEV `18b8cb7`. Le Centre d’assistance reprend l’écran privé et les données de RM-019. L’interface utilise les composants de la Console Créateur, ses thèmes clair et sombre et sa bibliothèque Lucide locale.

## Parcours Créateur

- La file place en tête les urgences ouvertes et distingue l’incident, la demande d’assistance et la suggestion. Chaque ligne affiche l’établissement, l’origine Restaurant ou Réception, la date de réception et le statut. L’urgence correspond au signalement de l’équipe. Les vues Tous et Résolus permettent aussi de retrouver les urgences traitées.
- La recherche locale ignore les accents et combine les mots, y compris lorsqu’ils se trouvent dans des champs différents. Les filtres d’établissement, d’origine, de type, de statut et d’urgence sont cumulables. Les compteurs et les résultats se fondent sur les **200 derniers signalements retournés** par la requête existante. Un seul bouton réinitialise les filtres.
- La fiche affiche le message, la référence, l’écran et les coordonnées éventuellement communiquées, avec les dates en heure de Paris. Quand le nom d’un établissement manque, la fiche affiche son identifiant et la ligne signale que le nom est indisponible. Une panne de l’annuaire laisse lisibles les signalements déjà autorisés.
- Sur téléphone, les filtres d’établissement, d’origine et de type peuvent être repliés et affichent leur nombre de filtres actifs. La sélection amène au détail sur téléphone et tablette étroite. Le bouton de retour replace le focus sur le ticket. Le clavier dispose d’un focus visible. Les contrôles gardent des libellés, y compris lorsque la priorité est représentée par une icône ou une couleur.
- Les états distinguent les premiers chargements, une file vide, un filtre sans résultat, un refus de lecture et un refus d’écriture. Après un échec de lecture, la file efface l’instantané précédemment chargé et propose de réessayer. Après un échec de changement d’état, le statut précédent est rétabli dans l’interface et le motif est affiché près du champ.

## Statuts et périmètre des données

La lecture continue d’utiliser la sélection privée de `platform_reports` et celle de `restaurants`. Les comptes Créateur restent vérifiés avant le montage de l’interface. Les droits, les politiques et le formulaire des équipes sont les mêmes que dans RM-019.

La seule écriture est la mise à jour de `status` avec les états existants `new`, `reviewing`, `resolved`. Elle requiert l’identifiant et le statut précédent. Aucun succès n’est affiché si le serveur ne renvoie pas la ligne confirmée. Un changement concurrent invite à actualiser. La Console Créateur met à jour ses compteurs après confirmation via l’événement existant. Les sujets, messages et coordonnées sont rendus en texte.

Les alertes externes, la détection automatique d’incidents, les pièces jointes, le journal des changements et l’accès à l’intégralité de l’historique restent des évolutions serveur distinctes. Le lot ne contient ni migration, ni nouveau droit, ni changement de schéma.

## Recette isolée

```sh
npm ci
npm run test:syntax
npm test
node --test tests/rm019-creator-assistance.test.cjs tests/creator-console.test.cjs tests/root-issue-counters.test.cjs
node tests/browser/rm019-creator-assistance.cjs
node tests/browser/rm0201-creator-shell.cjs
node tests/browser/rm01739-root-console.cjs
```

Les tests navigateur montent le vrai shell et l’Assistance à partir de `creator.html` avec un client fictif et bloquent les requêtes distantes. La matrice émulée couvre 320, 390, 768, 1024 et 1440 px, en clair et en sombre, avec axe-core WCAG AA. Elle vérifie la navigation, la limite de lecture, les filtres cumulés, la séparation des établissements, l’urgence à traiter et résolue, les chaînes rendues en texte, les erreurs, les changements concurrents, le retour arrière visuel et les compteurs Créateur. La recette n’utilise aucun compte réel et n’écrit sur aucune instance Supabase.

Résultats locaux : 363 fichiers analysés sans erreur de syntaxe, 620 tests unitaires réussis, 10 combinaisons de largeur et thème sans violation axe-core dans la rubrique. Les suites historiques de navigation du shell (5 largeurs) et de lecture seule de la Console Root (3 largeurs) passent sur données fictives.

## Intégration par Alfred

- Le ticket et cette PR restent indépendants des #365, #372, #382 et #384. L’entrée du registre est réservée à Alfred. Proposition d’intitulé **RM-019.1 — Finalisation du Centre d’assistance Créateur — CANDIDAT DEV**, lié à ce rapport et à #385.
- Le CSS et l’import de `creator-admin.js` portent une nouvelle version. À l’intégration DEV, l’URL du module d’authentification dans `creator.html` reçoit également le suffixe `-rm0191-final`, sans modification de l’authentification. Le test Chromium exige cette version exacte sur les dix variantes. À la recette hébergée, vérifier avec un cache chaud que le nouveau module charge bien le centre d’assistance.
- Le candidat a été testé en Chromium émulé et sur données fictives. La recette d’un compte Créateur autorisé sur Render DEV et sur appareils physiques suit l’intégration et le déploiement autorisés.

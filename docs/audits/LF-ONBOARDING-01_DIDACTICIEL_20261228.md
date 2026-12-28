# LF-ONBOARDING-01 — didacticiel LiveFloor par métier

Issue #411. Base DEV exacte `9d0be99`. Branche `claude/lf-onboarding-01-didacticiel`. **Module non raccordé : aucun écran actuel ne change.**

## Ce qui est livré

Une page autonome, `ui/learning/index.html`, et six modules.

- **Quatre métiers :** Responsable, Accueil, Serveur, Réception. Chacun a une prise en main courte et un parcours complet.
- **Exercices :** 17 leçons, jouées sur un restaurant fictif. Chaque étape attend le vrai geste, avec un indice à la demande.
- **Liste « Je sais faire » :** elle se coche après un exercice réussi. Une seconde liste se coche à la main avant le vrai service.
- **Démonstration direction :** un service en cinq étapes, vu en même temps par la Réception et le restaurant.
- **Astuces :** une seule fois chacune, jamais pendant une action, au plus une toutes les dix minutes. Elles se masquent et se réinitialisent.
- **Confettis :** quatre jalons seulement. Jamais pour une leçon de départ, d'annulation ou de clôture. Désactivables, absents en mouvement réduit.

| Fichier | Rôle |
| --- | --- |
| `lf-learning-content.mjs` | Textes, leçons, astuces, fonctions pas encore disponibles |
| `lf-learning-sim.mjs` | Restaurant fictif, fonctions pures |
| `lf-learning-scenes.mjs` | Écrans fictifs |
| `lf-learning-state.mjs` | Progression, choix des astuces, jalons, confettis |
| `lf-learning.mjs` | Interface, `mountLearning(root, options)` |
| `lf-learning-page.mjs` | Démarrage de la page autonome |

## Réutilisation de l'existant

- **RM-016 inchangé.** Ses questions et son lexique sont affichés dans la page. Cinq leçons pointent vers ses visites sur les vrais écrans par `onGuide`, bouton masqué tant que l'hôte ne le fournit pas.
- **Confettis :** le tracé vient de `rm-ux-pack.js`. La fonction d'origine n'est pas exportée seule, et `RestoUX.celebrate()` affiche en plus un message d'aperçu. Elle est donc reprise ici, avec 90 particules au lieu de 140.
- Jetons `ui/tokens.css` et icônes `lf-icons.mjs`, sans modification.

## Ce qui est enseigné, et sur quelle preuve

| Sujet | Source |
| --- | --- |
| Code personnel, verrouillage, cinq minutes d'inactivité | `rm-employee-session.mjs`, recette #366 du 28/12 |
| Rangs avec et sans, renfort de 15 min à 2 h | `rm-employee-work-policy.mjs`, #412, recette #366 |
| Accueil : accompagner, installer, libérer, sans réaffectation | `employee-optional-ranks-v1`, champ `can` |
| Accompagnement exclusif, deux propositions au plus | #405, recette R5 du 28/12 |
| Changement de table avant l'installation seulement | Recette R4 et R5 du 28/12 |
| Association d'un appareil par code ou QR code | #407 |
| Salles ouvertes, en réserve, fermées | #395, #406 |
| Régularisation et clôture | RM-012 |

**Affiché comme « Pas encore disponible », sans bouton :** Passage depuis le poste salarié (#417), état des salles sur le plan du poste, entrée « Qui utilise LiveFloor ? », heure de clôture par établissement, nouveau rapport de direction.

## Isolation

La page interdit tout réseau (`connect-src 'none'`), ne charge aucun client Supabase et ne lit aucune session. Elle enregistre localement des identifiants de leçons et des réglages, sans nom, code ni client.

## Tests exécutés

- `npm run test:syntax` : 488 fichiers, 0 échec.
- `npm test` : 869 réussis sur 871, 0 échec, 2 ignorés, puis 17 sur 17.
- `node --test tests/lf-learning.test.cjs` : 5 sur 5. Deux protections retirées une à une (confirmation du départ, blocage hors ligne) : le test échoue à chaque fois.
- `node tests/browser/lf-learning.cjs` : 240 contrôles axe, débordement et taille des boutons, sur quatre formats, en clair et sombre. Clavier, confettis, conservation et blocage du réseau vérifiés. Lancé avec le Chromium de l'environnement par `LF_CHROMIUM`, car sa version diffère de celle attendue par le paquet.

## Non vérifié

- Appareil réel, Safari, Firefox et lecteur d'écran.
- Test navigateur non ajouté à la CI : `package.json` est partagé avec #413 et #414.
- Compréhension par de vrais employés.
- Droits de la Réception décrits d'après le code, sans recette dans cette mission.

## Raccord à faire après la fin des verrous

1. **Responsable et Réception :** dans l'aide actuelle, un lien « S'entraîner par métier » vers `ui/learning/index.html?metier=manager` ou `reception`. Fichier `service-v3-tutorial.js`.
2. **Poste salarié :** un lien « Aide » sur l'écran des profils, avec les fichiers ajoutés au paquet `scripts/build-rm366-station.cjs`. À coordonner avec #417 et #414.
3. **Cache hors ligne :** ajouter les fichiers dans `sw.js`, avec un nouveau marqueur.
4. **CI :** ajouter `test:lf-learning:browser` dans `package.json`.
5. **Astuces en service :** appeler `pickTip` avec `busy` vrai pendant toute action, et un `scope` opaque par profil sur les postes partagés.
6. Quand #417 est validé : retirer « Passage » de `UPCOMING` et ajouter la leçon.

## Retour arrière

Supprimer `ui/learning/` et les deux tests. Aucune donnée à défaire.

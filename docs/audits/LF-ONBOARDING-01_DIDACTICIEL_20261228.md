# LF-ONBOARDING-01 — didacticiel LiveFloor par métier

Issue #411. **Mis à jour le 29/12/2026 sur DEV `45732815932dc69b5e172a552bdc011917215839`** (base d'origine `9d0be99`). Branche `claude/lf-onboarding-01-didacticiel`. **Module non raccordé : aucun écran actuel ne change.**

## Mise à jour du 29 décembre

- **Passage au poste (#417) :** deux exercices Serveur et une leçon Responsable. Le geste n'existe que dans l'exercice fictif : profil habilité pour le service, client extérieur, une seule table. Chambre d'hôtel, tables réunies et second occupant sont renvoyés au Responsable.
- **Accueil :** le droit de #417 ne vise que les profils `server` (`exterior-v1.PROPOSAL.sql`). L'Accueil apprend donc à prévenir le Responsable ou un serveur habilité.
- **État des salles (#420) :** nouvel exercice Accueil et Serveur. En réserve ou fermée, aucune nouvelle installation. État absent ou périmé : « À vérifier », installation refusée, réservations toujours affichées.
- **Allergies :** la leçon du code personnel précise qu'elles dépendent d'une permission.
- **Présentation :** « Visite guidée de LiveFloor » remplace « Démonstration », et le logo officiel remplace l'icône de toque. Le bouton Passage est masqué dans la visite, car il est désactivé en service réel.
- **Non annoncés :** #413, #414 et les e-mails automatiques. Un test refuse leur mention dans les leçons, les astuces et la visite.

**Éléments manquants, non inventés :**

- Aucun écran ne permet au Responsable de donner l'habilitation Passage. La leçon dit qu'elle est nécessaire, sans montrer de réglage.
- L'exercice simplifie la réponse interrompue : il cite « Vérifier la demande » sans la simuler.
- Dans l'exercice, une table déjà réservée n'est pas proposée pour un passage. Le vrai poste applique ses propres contrôles de disponibilité.

## Ce qui est livré

Une page autonome, `ui/learning/index.html`, et six modules.

- **Quatre métiers :** Responsable, Accueil, Serveur, Réception. Chacun a une prise en main courte et un parcours complet.
- **Exercices :** 21 leçons, jouées sur un restaurant fictif. Chaque étape attend le vrai geste, avec un indice à la demande.
- **Liste « Je sais faire » :** elle se coche après un exercice réussi. Une seconde liste se coche à la main avant le vrai service.
- **Visite guidée, pour une direction :** un service en cinq étapes, vu en même temps par la Réception et le restaurant.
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
| Passage extérieur, une table, serveur habilité | #417, recette physique T9 et T10 du 29/12 |
| États des salles sur le poste | #420, recette physique du poste B |
| Régularisation et clôture | RM-012 |

**Affiché comme « Pas encore disponible », sans bouton :** Passage depuis le poste en service réel (désactivé par défaut), entrée « Qui utilise LiveFloor ? », heure de clôture par établissement, nouveau rapport de direction.

## Isolation

La page interdit tout réseau (`connect-src 'none'`), ne charge aucun client Supabase et ne lit aucune session. Elle enregistre localement des identifiants de leçons et des réglages, sans nom, code ni client.

## Tests exécutés le 29 décembre

- `node tests/check-syntax.cjs` : 502 fichiers, 0 échec.
- `npm test` : 888 réussis sur 890, 0 échec, 2 ignorés, puis 18 sur 18.
- `node --test tests/lf-learning.test.cjs` : 8 sur 8. Trois protections retirées une à une (habilitation, rôle Serveur, état de salle absent) : le test échoue à chaque fois.
- `node tests/browser/lf-learning.cjs` : 334 contrôles axe, débordement et taille des boutons, sur quatre formats, en clair et sombre. Aucune requête hors du serveur local, aucun stockage du service, aucun nom, chambre ou code enregistré. Lancé avec le Chromium de l'environnement par `LF_CHROMIUM`.

## Non vérifié

- Page autonome sur appareil réel, Safari, Firefox et lecteur d'écran.
- Test navigateur non ajouté à la CI : `package.json` est partagé avec #413 et #414.
- Compréhension par de vrais employés.
- Droits de la Réception décrits d'après le code, sans recette dans cette mission.

## Raccord à faire après la fin des verrous

1. **Responsable et Réception :** dans l'aide actuelle, un lien « S'entraîner par métier » vers `ui/learning/index.html?metier=manager` ou `reception`. Fichier `service-v3-tutorial.js`.
2. **Poste salarié :** un lien « Aide » sur l'écran des profils, avec les fichiers ajoutés au paquet `scripts/build-rm366-station.cjs`. À coordonner avec #414.
3. **Cache hors ligne :** ajouter les fichiers dans `sw.js`, avec un nouveau marqueur.
4. **CI :** ajouter `test:lf-learning:browser` dans `package.json`.
5. **Astuces en service :** appeler `pickTip` avec `busy` vrai pendant toute action, et un `scope` opaque par profil sur les postes partagés.
6. Quand un établissement réel est habilité aux passages : retirer `walkin-station` de `UPCOMING`.

## Retour arrière

Supprimer `ui/learning/` et les deux tests. Aucune donnée à défaire.

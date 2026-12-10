# Déclencher une mission Claude Code (procédure Alfred)

Workflow : `.github/workflows/claude-trigger.yml` · branche : `automation/claude-trigger` · environnement : `rm-claude-automation`

Alfred ne manipule **jamais** le jeton Claude. Il se contente de lancer le workflow GitHub, qui lit les secrets `RM_CLAUDE_TRIGGER_TOKEN` et `RM_CLAUDE_TRIGGER_URL` après ses contrôles.

## 0. Dépôt public : ce qui est visible par tous
Les entrées du run (`mission_id`, `mission`, `previous_mission_done`), les journaux et le résumé du run sont **publics**.
- Une mission ne contient ni secret, ni donnée client, ni contenu confidentiel, ni lien de session Claude, ni adresse e-mail. Le workflow refuse (sans réafficher le contenu) tout secret connu, tout lien ou identifiant de session, toute adresse e-mail et tout lien qui ne pointe pas vers ce dépôt.
- Tout élément confidentiel est transmis à Claude par un autre canal que GitHub. La mission ne fait qu'y renvoyer par son identifiant.
- Le workflow **ne publie jamais le lien de session** renvoyé par l'API : il ne lit pas la réponse. Pour retrouver la session, Alfred ouvre la liste des sessions Claude Code et cherche celle dont le premier message commence par `Mission autorisée RM-XXX`.
- L'URL du point d'appel est un secret d'environnement : elle n'apparaît ni dans le fichier ni dans les journaux.
- Le texte de la mission n'est jamais placé dans un bloc `env:` (GitHub affiche ces valeurs en tête de chaque étape) : le workflow le lit dans le fichier d'événement et ne l'écrit dans aucun journal. Il reste néanmoins visible dans les entrées du run : la règle « aucun contenu confidentiel » s'applique toujours.

## 1. Avant chaque mission
1. **Confirmer la fin de la mission précédente.** Une PR ouverte ne suffit pas. Dans la liste des sessions Claude Code, retrouver la session `Mission autorisée RM-XXX` et vérifier qu'elle ne travaille plus.
2. Préparer trois valeurs :

| Champ | Contenu |
|---|---|
| `mission_id` | Identifiant unique au format `RM-XXX` (ex. `RM-DESIGN-02`). Jamais réutilisé. |
| `mission` | Ticket, périmètre, résultat attendu (20 à 4 000 caractères). **Public.** Aucun secret, aucun contenu confidentiel, aucun lien de session. |
| `previous_mission_done` | Voir le tableau ci-dessous. |

| Situation de la dernière tentative d'appel | Valeur de `previous_mission_done` |
|---|---|
| Aucune tentative n'a jamais atteint l'API | `AUCUNE` |
| Appel **confirmé** (réponse HTTP 2xx), mission `RM-YYY` terminée et vérifiée | `RM-YYY` |
| Appel à **état indéterminé** pour `RM-YYY`, après vérification d'Alfred dans Claude | `VERIFIE-RM-YYY` |

## 2. État indéterminé : blocage jusqu'à vérification explicite
Si l'appel à Claude se termine sans réponse définitive (**délai dépassé, coupure réseau, annulation du run, arrêt du runner, réponse inattendue**), le workflow ne sait pas si une session a démarré. Il considère alors l'état de la session comme **indéterminé** et **bloque toute nouvelle mission**, sans limite de durée.

Pour débloquer, Alfred :
1. ouvre la liste des sessions Claude Code et cherche `Mission autorisée RM-YYY` ;
2. si une session existe, attend qu'elle soit terminée (ne rien relancer tant qu'elle travaille) ;
3. s'il n'en existe aucune, constate que l'appel n'a pas abouti ;
4. lance la mission suivante avec `previous_mission_done=VERIFIE-RM-YYY`.

Ne sont **pas** des états indéterminés : une erreur 429 (quota), un refus définitif de l'API (HTTP 400, 401, 403, 404, 422) et un échec avant l'appel (configuration, contrôles). Dans ces cas aucune session n'a été créée et le verrou précédent est inchangé. Une annulation avant le début de l'appel (étape d'appel absente ou ignorée) ne bloque rien. Une annulation pendant l'appel est toujours traitée comme indéterminée ; dans le doute (par exemple si GitHub marque « annulée » une étape jamais lancée), le workflow bloque et Alfred vérifie : mieux vaut une vérification inutile qu'une session ignorée.

Le verrou ne se libère **jamais** automatiquement, ni avec le temps, ni à l'ouverture d'une PR.

## 3. Méthode A — navigateur cloud d'Alfred (sans connecteur, sans l'ordinateur de Dylan)
Prérequis : le navigateur d'Alfred est connecté à GitHub avec le compte `DylanL-Dev`. Dylan effectue lui-même cette connexion ; Alfred ne saisit jamais de mot de passe ni de code.

1. Ouvrir `https://github.com/DylanL-Dev/RestoManager/actions/workflows/claude-trigger.yml`.
2. Cliquer sur **Run workflow**.
3. Dans **Use workflow from**, choisir la branche **`automation/claude-trigger`**. Ne jamais laisser `main` : le run serait ignoré.
4. Remplir `mission_id`, `mission` et `previous_mission_done`.
5. Cliquer sur le bouton vert **Run workflow** une seule fois.
6. Ouvrir le run créé :
   - **vert :** la mission est transmise. Le résumé le confirme sans lien de session (voir section 0) ;
   - **rouge :** lire le message d'erreur et **ne pas relancer automatiquement**. Si le message indique un **état indéterminé**, appliquer la section 2. Transmettre à Dylan tout quota (429), plafond ou problème d'intégrité.

Le bouton **Run workflow** n'apparaît qu'une fois le workflow présent sur `main` (PR #321, fusion soumise à l'accord de Dylan).

## 4. Méthode B — API GitHub (connecteur ou action authentifiée)
```
POST https://api.github.com/repos/DylanL-Dev/RestoManager/actions/workflows/claude-trigger.yml/dispatches
Authorization: Bearer <jeton GitHub stocké hors conversation>
Accept: application/vnd.github+json

{"ref":"automation/claude-trigger",
 "inputs":{"mission_id":"RM-XXX","mission":"...","previous_mission_done":"RM-YYY"}}
```
Réponse attendue : `204 No Content`. Le jeton GitHub ne doit jamais apparaître dans une conversation, un ticket ou une mission.

## 5. Refus automatiques (aucun appel à Claude dans ces cas)
- Lancement hors de `automation/claude-trigger`, par un autre compte, ou via « Re-run ».
- Workflow modifié (empreinte différente de `RM_CLAUDE_WORKFLOW_SHA256`).
- Mission invalide, contenant un secret, un lien de session, une adresse e-mail ou un lien hors de ce dépôt, ou demandant de déclencher Claude.
- Mission identique (même contenu ou même identifiant) déjà transmise, y compris lors d'un appel à état indéterminé.
- Fin de la mission précédente non confirmée, ou état indéterminé non vérifié (`previous_mission_done` incorrect).
- Erreur 429 dans les dernières 24 h, ou 4 appels déjà effectués sur 24 h.
- Historique des exécutions illisible ou incomplet : le workflow refuse plutôt que de supposer qu'aucun verrou n'existe.

## 6. Historique des exécutions et verrou
Le verrou est reconstitué à chaque lancement à partir de **tout** l'historique du workflow, lu page par page (100 exécutions par page, sans filtre : les filtres de l'API GitHub plafonnent à 1 000 résultats). Un verrou ancien ne sort donc jamais de la fenêtre lue. Le workflow vérifie que le nombre d'exécutions lues correspond au total annoncé par GitHub et refuse sinon. Les exécutions ignorées dès le départ (mauvaise branche ou compte) ne sont pas détaillées, ce qui limite le nombre d'appels à l'API GitHub.

Limites à connaître :
- **Ne jamais supprimer d'exécutions** du workflow `claude-trigger.yml` : le verrou n'existe que dans cet historique.
- Au-delà de 100 pages (10 000 exécutions) ou d'un quota d'API GitHub épuisé, le workflow refuse. Prévenir Dylan.

## 7. Prérequis d'activation (saisis par Dylan)
| Élément | Où | Rôle |
|---|---|---|
| `RM_CLAUDE_TRIGGER_TOKEN` | secret de l'environnement `rm-claude-automation` | jeton d'appel |
| `RM_CLAUDE_TRIGGER_URL` | secret de l'environnement `rm-claude-automation` | URL complète du point d'appel (masquée dans les journaux), de la forme `https://api.anthropic.com/v1/claude_code/routines/<identifiant>/fire` |
| `RM_CLAUDE_WORKFLOW_SHA256` | variable de dépôt | empreinte du workflow, ci-dessous |
| ruleset de `automation/claude-trigger` | réglages du dépôt | branche protégée |

**Empreinte SHA-256 du workflow** (valeur à saisir dans `RM_CLAUDE_WORKFLOW_SHA256`) : `3fc4085b4e6eeb3fc123aebea051e90272e76e8e48bf41c362be19664db1f3e7`

Toute modification du workflow change l'empreinte : mettre à jour la variable et ce document. Vérification : `sha256sum .github/workflows/claude-trigger.yml`. Le test `tests/claude-trigger-workflow.test.cjs` échoue si la valeur ci-dessus ne correspond plus au fichier.

Note : une version précédente du fichier contenait l'identifiant de la routine Claude en clair ; il reste visible dans l'historique Git de la branche. Il ne permet pas d'appeler Claude sans le jeton, mais Dylan peut décider de régénérer la routine.

## 8. Interdits
- Pas de relance automatique après un échec, quel qu'il soit.
- Une session Claude ne déclenche jamais ce workflow.
- MAIN, V3 et Supabase PROD restent soumis à l'autorisation explicite de Dylan.

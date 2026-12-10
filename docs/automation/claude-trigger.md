# Déclencher une mission Claude Code (procédure Alfred)

Workflow : `.github/workflows/claude-trigger.yml` · branche : `automation/claude-trigger` · environnement : `rm-claude-automation`

Alfred ne manipule **jamais** le jeton Claude. Il se contente de lancer le workflow GitHub, qui lit le secret `RM_CLAUDE_TRIGGER_TOKEN` après ses contrôles.

## 1. Avant chaque mission
1. **Confirmer la fin de la mission précédente.** Une PR ouverte ne suffit pas. La session Claude doit être terminée : ouvrir le lien de session dans le résumé du run précédent et vérifier qu'elle ne travaille plus.
2. Préparer trois valeurs :

| Champ | Contenu |
|---|---|
| `mission_id` | Identifiant unique au format `RM-XXX` (ex. `RM-DESIGN-02`). Jamais réutilisé. |
| `mission` | Ticket, périmètre, résultat attendu (20 à 4 000 caractères). **Aucun secret, aucun jeton, aucun mot de passe.** |
| `previous_mission_done` | Identifiant exact de la dernière mission transmise à Claude, confirmée terminée, ou `AUCUNE` s'il n'y en a jamais eu. |

## 2. Méthode A — navigateur cloud d'Alfred (sans connecteur, sans l'ordinateur de Dylan)
Prérequis : le navigateur d'Alfred est connecté à GitHub avec le compte `DylanL-Dev`. Dylan effectue lui-même cette connexion ; Alfred ne saisit jamais de mot de passe ni de code.

1. Ouvrir `https://github.com/DylanL-Dev/RestoManager/actions/workflows/claude-trigger.yml`.
2. Cliquer sur **Run workflow**.
3. Dans **Use workflow from**, choisir la branche **`automation/claude-trigger`**. Ne jamais laisser `main` : le run serait ignoré.
4. Remplir `mission_id`, `mission` et `previous_mission_done`.
5. Cliquer sur le bouton vert **Run workflow** une seule fois.
6. Ouvrir le run créé :
   - **vert :** le lien de la session Claude figure dans le résumé ;
   - **rouge :** lire le message d'erreur et **ne pas relancer automatiquement**. Le transmettre à Dylan s'il s'agit d'un quota (429), d'un plafond ou d'un problème d'intégrité.

Le bouton **Run workflow** n'apparaît qu'une fois le workflow présent sur `main` (PR #321, fusion soumise à l'accord de Dylan).

## 3. Méthode B — API GitHub (connecteur ou action authentifiée)
```
POST https://api.github.com/repos/DylanL-Dev/RestoManager/actions/workflows/claude-trigger.yml/dispatches
Authorization: Bearer <jeton GitHub stocké hors conversation>
Accept: application/vnd.github+json

{"ref":"automation/claude-trigger",
 "inputs":{"mission_id":"RM-XXX","mission":"...","previous_mission_done":"RM-YYY"}}
```
Réponse attendue : `204 No Content`. Le jeton GitHub ne doit jamais apparaître dans une conversation, un ticket ou une mission.

## 4. Refus automatiques (aucun appel à Claude dans ces cas)
- Lancement hors de `automation/claude-trigger`, par un autre compte, ou via « Re-run ».
- Workflow modifié (empreinte différente de `RM_CLAUDE_WORKFLOW_SHA256`).
- Mission invalide, contenant un secret, ou demandant de déclencher Claude.
- Mission identique (même contenu ou même identifiant) déjà transmise.
- Fin de la mission précédente non confirmée (`previous_mission_done` incorrect). Le verrou ne se libère jamais seul.
- Erreur 429 dans les dernières 24 h, ou 4 appels déjà effectués sur 24 h.

## 5. Interdits
- Pas de relance automatique après un échec, quel qu'il soit.
- Une session Claude ne déclenche jamais ce workflow.
- MAIN, V3 et Supabase PROD restent soumis à l'autorisation explicite de Dylan.

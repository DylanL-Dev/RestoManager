# #173 Carte du jour, lot 2 : écran Gestion

État : **local, non raccordé, non publié**, correction 3. Base `38eddf53` + lot 1. Remplace l'arbre `4136f208` (commit `c75fb95`). Remplace aussi les corrections 1 et 2 (arbres `f3a2cfc4` et `751823ef`). Le SQL passe de R2 à R4 : delta exact dans `RM173_CARTE_DU_JOUR_LOT1.md`.
Seuls des fichiers propres à la carte du jour sont ajoutés ou modifiés. Aucun fichier partagé (`v3-connected*`, `package.json`, `sw.js`, `service-v3*`, suivi) n'est modifié.

## Contenu

| Fichier | Rôle |
|---|---|
| `ui/daily-menu/daily-menu-model.mjs` | règles pures : dates de Paris, prix, allergènes, aperçu, motifs d'erreur, envois à vérifier |
| `ui/daily-menu/daily-menu.mjs`, `.css` | l'écran, limité à `#manageDailyMenu` |
| `ui/daily-menu/daily-menu-icons.mjs` | 21 icônes Lucide 1.79.0, dont 8 absentes du registre partagé |
| `ui/daily-menu/daily-menu-host.mjs` | catégorie Gestion ; éteinte par défaut, Responsable seulement |
| `tests/rm-daily-menu-ui.test.cjs` | 19 tests des règles pures |
| `tests/browser/rm-daily-menu*.cjs`, `fixtures/` | banc isolé et 49 scénarios de navigateur |

L'écran n'appelle qu'une fonction : `rm_menu_staff_v1`. Il ne lit aucune table et n'écrit rien d'autre.

## Corrections 1 à 3

**Dates.** Chaque service est nommé avec sa date (« lundi 18 janvier soir ») dans l'aperçu, le retrait, les confirmations, les messages et les noms lus par un lecteur d'écran. Sous chaque champ de date, la date est écrite en français, même si le navigateur est en anglais ; le champ natif est intact.

**Contexte.** Chaque appel envoie l'établissement et la personne pour lesquels l'écran a été ouvert ; le serveur compare (R4) et renvoie l'identité qu'il a retenue. Une réponse qui n'est pas exactement pour cet écran n'est ni lue ni affichée. Au premier écart, `CONTEXT` ou `FORBIDDEN`, l'écran, la saisie et les réponses en attente sont vidés, plus aucun appel ne part. Contrôle supplémentaire au retour sur la page et au renouvellement du jeton. Ce dernier demande une ligne dans `v3-connected-auth.js` : proposée, non posée.

**Envoi sans réponse.** L'onglet (`sessionStorage`) ne garde que `{v, actor, restaurant, action, at}`, l'opération étant dans la clé. Ni plat, ni date, ni libellé, ni jeton d'aperçu. Le contenu reste seulement en mémoire de la page.

| Situation | Effet |
|---|---|
| Vérifier, envoi arrivé | « Envoi confirmé », rien n'est renvoyé |
| Vérifier, envoi non arrivé | « Au moment de la vérification… rien n'a été écrit ». La recherche ne note rien au serveur |
| Même chose après un rechargement, ou pour un brouillon | avertissement qui reste affiché : « L’envoi peut encore arriver. Actualisez et vérifiez vos suggestions avant de recréer. » Il part quand la personne actualise |
| La personne refait le même geste, page non rechargée | même numéro d'opération : si le premier envoi arrive en retard, il n'y a qu'un effet |
| Âge hors de 0 à 29 jours, futur, illisible, action inconnue, autre personne ou établissement | jamais envoyé ; signalé, effacé seulement après « Compris » |
| Déconnexion, ou autre personne dans l'onglet | traces effacées |
| Réaffectation ou droit perdu, sans déconnexion | la trace opaque reste dans l'onglet ; elle n'est lue que par la même personne dans le même établissement |

Contrat retenu entre minimisation et idempotence : l'écran ne renvoie jamais seul une écriture, donc « Ne pas renvoyer » disparaît. Limites :

- fermer l'onglet ou se déconnecter efface la trace : un envoi incertain n'est alors plus vérifiable par l'écran, il faut lire la carte affichée ;
- sans nouvel essai, un envoi en retard peut encore s'appliquer une fois, dans l'établissement d'origine, si la situation n'a pas changé ;
- **brouillon en double possible** : après un rechargement, le contenu n'est plus là (il n'est jamais stocké). Ressaisir crée une autre demande ; si l'ancien envoi arrive ensuite, il y a deux brouillons. Les deux sont visibles, aucun n'est publié. Même effet si le brouillon est modifié avant le nouvel essai ;
- une publication en retard ne fait jamais deux publications : son aperçu est périmé, le serveur la refuse ;
- « même session » veut dire même personne et même établissement, pas le même jeton.

**Rouge avant, vert après** : 13 scénarios de navigateur et 6 tests de règles échouaient sur l'ancien code. Constats sur la vraie chaîne PostgreSQL, GoTrue et PostgREST : contenu de B lu sous l'écran de A, « Masquer ce midi » écrit chez B, écriture chez A pendant une réaffectation non validée, jeton d'aperçu dans le stockage. Les tests SQL directs échouaient d'abord parce que la nouvelle signature n'existait pas ; la preuve de comportement vient du navigateur, puis des sabotages.

**Assertions existantes modifiées** : libellés désormais datés ; après une réponse perdue, « Vérifier » ne doit plus rien renvoyer (avant : renvoi avec le même numéro) ; après une coupure avant réception, l'issue est « rien n'a été écrit », puis la personne recommence ; après un droit perdu, une trace opaque reste dans l'onglet (avant : stockage vidé) ; le même geste refait garde son numéro ; un envoi en retard n'est plus refusé, il ne produit qu'un effet ; après 29 jours, effacement sur « Compris ». Aucun scénario retiré.

## Règles du lot

- **Période réduite** : l'aperçu dit « Suggestion retirée, exception conservée », avec Modifier et Masquer pour chaque service. Une prolongation simultanée reste comptée à part.
- **Retrait** : ne porte que sur les services de la suggestion choisie. « Garder le menu différent » est décoché au départ, comme dans la maquette validée.
- **Veille** : exclusive seulement si le service est ouvert et non terminé. Fermée ou finie, elle ne retient rien et la carte du jour apparaît dès minuit.
- **Aperçu périmé**, même avant 10 minutes : aucune écriture, aucun nouvel essai automatique. La personne demande un nouvel aperçu puis confirme.
- **Fermé, terminé, vide** : trois motifs distincts. Fermé sur toute la période : brouillon conservé.
- **Allergènes** : jamais recopiés si le plat change de nature, de nom ou de précision. « Épuisé » n'est jamais hérité.
- **Envoi non confirmé** : vérifié à la demande, jamais renvoyé (voir plus haut). Le serveur garde une opération 30 jours, l'écran s'arrête à 29.
- **Relecture de fond** : fin de service, sinon chaque heure. Elle cède toujours la place à l'action de la personne et n'affiche jamais un état à moitié lu.
- **Changement de droit** : écran et saisie vidés ; une réponse tardive est ignorée.
- **Page client** : tant que `publicPage` vaut `false`, l'écran dit que la carte n'est pas encore visible par les clients.

## Écarts avec la maquette V3

- Pas de « Supprimer » sur un brouillon : aucune fonction du lot 1 ne le permet. Manque signalé, non contourné.
- Une fenêtre de confirmation précède toujours la publication : elle montre l'aperçu du serveur.
- « Annuler » après coup n'existe que pour « épuisé ». Une publication ne se défait que par un retrait.
- Une confirmation est demandée avant d'effacer un menu différent.
- L'heure affichée est la fin estimée ; l'heure de début n'est pas dans le contrat.
- Midi et soir seulement, pas de brunch.
- L'en-tête et le logo de la maquette ne sont pas repris : l'application a les siens.

## Tests : réel et simulé

**Réel** : PostgreSQL 17, GoTrue 2.197.0, PostgREST 14.8, SQL R4, bibliothèque Supabase du dépôt, connexion par mot de passe, deux établissements fictifs, politique de sécurité et feuilles de style de `v3-connected.html`. Conteneurs sans réseau.

**Synthétique** : la page hôte (navigation minimale et contexte de connexion), les données, l'horloge du serveur de test. Certaines réponses réelles sont coupées ou retenues, aucune n'est inventée. **La vraie page `v3-connected.html` n'a pas été essayée avec l'écran.**

| Contrôle | Résultat |
|---|---|
| Règles pures | 19/19, dont les 11 d'origine (un réécrit pour le nouveau stockage) |
| Navigateur | 49/49, dont les 31 d'origine |
| Sabotages | écran et règles 45/45, SQL 13/13 détectés (dont un par lecture du texte de la fonction) |
| Base, connexion | 66/66 cas distincts (56 d'origine, 10 nouveaux) ; connexion conforme |
| RM015, RM012, syntaxe | conformes |
| `npm test` | 1 157 + 18 réussis, 2 ignorés déjà présents, 0 échec |

Affichage contrôlé à 320, 390, 834 et 1440 px, clair et sombre : axe sans violation, cibles d'au moins 44 px, aucun débordement ni contenu coupé. Chromium seulement ; ni Safari, ni vrai téléphone, ni lecteur d'écran.

Après chaque scénario : sept tables hors carte inchangées (réservations comprises). H0 identique avant et après : 0 membre des rôles de la carte, aucun usage ni prise de rôle indirects, connexion `authenticator` active, aucun droit de créer un rôle.

```bash
CHROMIUM_PATH=/opt/pw-browsers/chromium RM_MENU_UI_PART=1/6 node tests/browser/rm-daily-menu.cjs
```

## Défauts trouvés et corrigés pendant ce lot

- Les couleurs sombres générales de l'application écrasaient le bouton principal.
- Barre Publier coupée à droite sur téléphone.
- Si la relecture échouait après une écriture réussie, l'écran ne disait pas que c'était enregistré.
- Une relecture automatique bloquait les boutons, et n'était plus reprogrammée si une fenêtre était ouverte.

## Limites

- Une saisie non enregistrée est perdue si la page est rechargée.
- Coupure réseau : la même demande peut arriver plusieurs fois au serveur, avec le même numéro. L'hypothèse est un renvoi par Chromium. Une seule suggestion est créée.

## Barrières avant tout hébergement (inchangées)

H0, G-ID, G-IP et G-CHARGE restent bloquants ; lecteur public et limiteur éteints. Import en maintenance exclusive avec audit externe ; export chiffré, empreinte conservée à part ; purge obligatoire ; conservation d'au moins 90 jours : garde technique, pas une conformité.

## Raccord

Livré à part, **non appliqué** : `RM173_LOT2C3_RACCORD.patch` et sa notice.

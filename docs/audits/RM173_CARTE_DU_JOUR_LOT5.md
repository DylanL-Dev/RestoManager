# RM-173 — Carte du jour, lot 5 : raccord préparé, éteint (01/01/2027)

Réconcilié sur DEV `066f6ee` (#465 fusionnée). Préparé à l'origine sur `38eddf53`, source `f7b860c` (arbre `825af571`), branche locale. **Rien n'est activé, poussé, ni hébergé.** Les blocages H0, G-ID, G-IP et G-CHARGE restent entiers : aucune activation possible.

## Ce qui change

| Endroit | Éteint (livré) | Allumé (essais locaux seulement) |
|---|---|---|
| Gestion, `v3-connected-auth.js` | Constante `RM173_DAILY_MENU_RACCORD=false`. Aucun fichier du menu, aucun élément, aucune requête | Rubrique `manageDailyMenu`, seulement si l'origine DEV est exacte, le canal `dev` et le rôle `fb_admin` |
| Page client, `reservation/live.html` | Une ligne charge `menu-start.mjs` (1,3 ko), qui s'arrête aussitôt | Il charge la feuille et le module, puis l'encart se comporte comme au lot 3 |

- **Renouvellement du jeton (R1) :** rien ne part pendant le rappel Auth. La vérification est faite ensuite, une seule à la fois, après relecture de la session et seulement si la personne, l'établissement, le rôle et la session (R2) n'ont pas changé. Une par minute au plus. Une lecture de session en erreur la reporte, sans l'oublier. Déconnexion ou autre personne : tout est retiré et la vérification en attente est annulée.
- **Garde des formulaires de Gestion (R1) :** elle bloquait la saisie rapide d'un plat dans la vraie page. Elle laisse passer ce seul formulaire, dans cette seule rubrique, et seulement si le drapeau, le menu branché, l'origine, le canal, le rôle et le contexte sont exacts. Éteint, même un formulaire imité est refusé.
- **Aucune adresse de lecture n'est écrite** dans `menu-start.mjs` (`endpoint:null`) : elle dépend de G-ID et G-IP. Mettre le drapeau à `true` ne suffit donc pas.
- **Inchangés :** modules des lots 1 à 3 à l'octet, sauf `daily-menu-host.mjs` qui reçoit `revoke()` (retrait de la rubrique et effacement des traces d'envoi) et `veil()` (masquage sans toucher au contenu), `live.mjs`, `environment.mjs`, `runtime.json`, SQL, droits et RLS. Aucun `service_role`.

## Cache

- Version `…-lf366resp1-rm173off1` aux deux endroits de `v3-connected.html`. L'adresse `lf366resp1` reste servie pour les onglets déjà ouverts.
- Le service worker n'enregistre **pas** les fichiers du menu tant que le drapeau est éteint : sinon chaque poste les téléchargerait. Un test exige leur ajout dès que le drapeau change.
- `/reservation/` reste hors du service worker.

## Fichiers hors de la liste prévue

`scripts/public-connected-assets.cjs`, `scripts/build-public-connected.cjs` (compteur affiché) et `deployment/rm015-site-files.json` reçoivent `menu-start.mjs`. Sans cela, la page publiée demanderait un fichier absent. Les trois fichiers du menu n'y sont pas ; un test les exige à l'activation.

## Ce que R1 corrige

- Un appel partait pendant le rappel Auth. Si un autre onglet changeait la session à cet instant, il portait le jeton de l'autre personne. Le serveur le refusait (personne attendue vérifiée), aucune donnée n'était lue. Il ne part plus.
- Avec une horloge de poste en avance, chaque lecture de session renouvelle le jeton et relançait une vérification. D'où la limite d'une par minute.
- La garde des formulaires ne regardait ni le drapeau ni le branchement.
- Le client Auth livré n'utilise pas de verrou exclusif par défaut, mais attend ses rappels. Les essais couvrent les deux modes.

## Ce que R2 corrige : la session exacte, à chaque appel

- **Avant chaque appel**, la session est relue. Le menu compare la personne et l'identifiant de session (`session_id` du jeton), capturés avant d'afficher la rubrique. Cet identifiant reste le même à chaque renouvellement et change à chaque connexion, même avec le même compte.
- **Session absente, d'une autre personne, reconnectée ou non prouvable** (identifiant manquant ou jeton illisible) lors d'un évènement Auth ou d'une lecture par le client Auth : aucun appel, et le menu efface sa rubrique, sa saisie, ses fenêtres et ses traces dans l'onglet, même si aucun évènement Auth n'est arrivé. Il ne revient qu'après rechargement de la page.
- **Les autres espaces ne sont pas touchés** : ils gardent leur règle actuelle. Changer leur comportement demande une décision à part.
- **Le jeton vérifié est lié à l'appel.** Si la session change entre la vérification et l'envoi, le client ne peut pas envoyer l'autre jeton. Une fermeture dans cet intervalle annule l'appel.
- **Session illisible un instant** (réseau) : aucun appel, la saisie reste et l'écran dit hors ligne.
- **Même session renouvelée :** le champ non enregistré, son curseur et le champ actif restent en place.
- La vérification en attente est toujours libérée, même si l'écran n'était plus valable.

## Ce que R3 corrige : aucun geste, aucun évènement

- **Témoin local.** Le menu lit sur place la session rangée par le client Auth : ni réseau, ni verrou, ni renouvellement. Il le fait toutes les 20 s tant que la page est visible, même pendant une saisie, avec une fenêtre ouverte, un appel en attente ou hors ligne. Une seule minuterie, aucun appel au serveur.
- **Tout de suite** quand la page redevient visible ou active, et quand un autre onglet change la session. Page cachée : contenu transparent, aucune relecture ; au retour, la preuve est faite avant de remontrer.
- **Même session :** rien ne bouge, ni élément, ni saisie, ni curseur, ni champ actif.
- **Session absente, autre, ou reconnectée avec le même compte :** effacement immédiat du seul menu, comme en R2.
- **Preuve impossible** (emplacement refusé, contenu illisible, identifiant absent) : menu invisible, muet pour les aides techniques et sans appel. Rien n'est détruit. Il revient seulement à la même session ; à une autre, il est effacé sans réapparaître. Hors ligne avec une session lisible n'est pas ce cas : la saisie reste.
- **Réponse en route.** La session est revérifiée après chaque réponse, réussie ou non, avant que l'écran ne la lise. Sur R2, le brouillon de la première personne entrait dans la page après l'échange. **Cela n'annule rien côté serveur** : une écriture reçue peut avoir été faite. Si la preuve manque au retour, elle reste « à vérifier », puis se confirme sans renvoi.
- **Lecture par le client Auth :** elle peut attendre le réseau ou un verrou. Une seule à la fois, 8 s d'attente au plus, et un résultat tardif n'envoie rien.
- **Essai de la page client :** il attend maintenant que le navigateur ait fini de traiter la réponse « inchangé » avant de vérifier que rien n'est réécrit.

**Ce que le serveur garantit, et ce qu'il ne garantit pas.** Il contrôle la signature du jeton et refuse si la personne ou l'établissement attendu ne correspond pas. Il ne compare **pas** l'identifiant de session : une reconnexion du même compte serait acceptée par lui. Cette protection-là est donc seulement dans la page. L'exiger côté serveur demanderait de changer le SQL, ce qui n'est pas fait. **À trancher avant toute activation.**

## Réconciliation avec #465

Cinq conflits, résolus par union : `v3-connected.html`, `sw.js`, `docs/RELEASE_TRACKER.md` et deux tests de cache. Le nom du cache porte `rm173off1`, `lffiche1` et `lfcontrast1-lfcftouch1` ; les anciennes adresses et tous les suffixes sans repli sont gardés. CSS et JS de #465 identiques à `066f6ee`.

## Minuit

Quand un service de nuit continue après minuit, le contenu et son empreinte restent identiques. Le titre « Au menu aujourd'hui » est pourtant retiré à minuit, puis relu en « Au menu ce soir » : la base borne chaque réponse à minuit. Prouvé en Node (quatre décalages) et en navigateur avec le vrai SQL. Entre les deux, l'encart est absent quelques secondes.

## Preuves locales, données fictives

- Nouveaux essais : 26 Node, 46 dans la vraie page Gestion, 3 dans la vraie page client. Rouges avant le raccord, et rouges sur le premier lot 5 pour les 6 scénarios de R1. R2 : 8 scénarios rouges sur R1, verts ensuite. R3 : 6 essais Node et 13 scénarios rouges sur R2, verts ensuite. Trois scénarios d'enregistrement en route étaient déjà verts sur R2 : non-régression seulement.
- Chaque protection retirée volontairement fait échouer un essai : 83 en tout, dont 34 pour R3.
- Existants : carte du jour 19 et 37 Node, 49 et 31 navigateur, 69 SQL et chaîne réelle ; ensemble Node 1221 réussis, 0 échec, 2 ignorés.
- Réel dans Gestion : connexion, droits et SQL. Simulé : réservations, tables et autres appels du service.

## Limites

- `rm-reception-connected` et `rm-employee-service` échouent ici **comme sur la base exacte**. `rm014-pwa` échoue par moments des deux côtés sur la même attente (16 essais alternés de chaque côté : 7 échecs sur la base, 8 ici).
- Le sous-titre gris des rubriques de Gestion a un contraste de 3,97 à 4,31 pour 4,5 requis, sur toutes les rubriques et avant ce lot.
- Session remplacée dans le même onglet, sans évènement : l'ancien écran peut rester visible jusqu'à 20 s.
- Session illisible alors qu'une fenêtre du menu est ouverte : cette fenêtre invisible bloque le reste de la page jusqu'à la preuve, à Échap ou à un rechargement.
- Onglet caché : état simulé dans le navigateur d'essai, qui ne cache pas vraiment ses onglets.
- Ni Safari, ni appareil réel, ni charge, ni environnement hébergé.

## Retour arrière

Annuler les commits de cette branche rend DEV `066f6ee` (arbre `d563c737`) à l'identique. Aucune donnée à défaire. Après une publication, garder une nouvelle version de cache : ne jamais réutiliser `rm173off1` pour un autre contenu.

## Pour allumer plus tard, sur accord écrit distinct

1. Lever H0, G-ID, G-IP et G-CHARGE ; poser le SQL ; approuver l'adresse de lecture.
2. Gestion : drapeau à `true`, nouvelle version, cinq fichiers dans `sw.js`.
3. Page client ensuite : configuration de `menu-start.mjs`, trois fichiers dans les deux listes, puis `publicPage` dans Gestion.

# Composants employés (RM-RELEASE-05-EMPLOYEE-UX)

Les composants de ce lot sont utilisés par le [poste employé DEV protégé](../audits/RM-RELEASE-05_EMPLOYEE_SERVICE_20261218.md). Source visuelle : maquette validée #346 (`docs/design/rm-release-05-ux/`, branche de la PR) et Design System (`ui/tokens.css`, [foundations.md](foundations.md)).

| Fichier | Rôle |
| --- | --- |
| `ui/employee/rm-employee-ui.mjs` | Lecture des droits serveur, rendus HTML échappés, saisie PIN en mémoire, délégation d'événements, suivi du support |
| `ui/employee/rm-employee-ui.css` | Styles scopés `.rmemp` (palette Live Floor LF19 + jetons `--rmds-*`), clair/sombre, 4 supports |
| `tests/fixtures/rm-employee-ui.fixtures.mjs` | Profils, droits et arrivées **fictifs** |
| `tests/rm-employee-ui.test.cjs` | Tests de composants (Node, sans DOM) |
| `tests/browser/fixtures/rm-employee-ui.html`, `tests/browser/rm-employee-ui.cjs` | Page de fixture et vérification Chromium (`npm run test:employee-ui:browser`) |

## Composants

- **Profils** — `renderProfilePicker({profiles, selectedId})`, `renderProfileCard()` : avatar à la couleur du rang, nom, rôle, rang.
- **PIN** — `createPinEntry({length, onSubmit})` (logique pure) et `mountPinPad(host, {profile, verify, onSuccess, onCancel})` (toucher, souris, clavier physique : chiffres, Retour arrière, Échap).
- **Mon rang / Tout** — `renderScopeFilter(rights, scope)`, `filterArrivals(arrivals, scope, rights)`.
- **Arrivées** — `renderArrivalsPanel()`, `renderArrivalCard()` : états *Arrivé · non installé*, *Attendu*, *En attente*, origine Hôtel/Extérieur, allergies, verrou « X l'accompagne », bouton *Passage sans réservation*, bandeau *Consultation* si lecture seule.
- **Je l'accompagne** — `renderAccompanyPanel({arrival, rights, choice, error})` : deux propositions en groupe radio (flèches), *Autre table sur le plan*, bouton nommé *Installer à T…*, cas *aucun choix* (pas d'installation forcée), conflit (`role="alert"`).
- **Plein écran Service** — `renderServiceShell({layout, rights, scope, planHtml, panelHtml})` et `watchLayout(window, cb)` : `phone` (< 600 px), `tablet-portrait`, `tablet-landscape` (≥ 1024 px paysage), `desktop` (≥ 1280 px). Bouton *Disposition* seulement en tablette paysage et ordinateur **et** si le serveur fournit `can.editLayout === true` (même requête `DISPOSITION_LAYOUT_QUERY` que `rm-livefloor.js`).
- `bindEmployeeUI(root, handlers)` : actions `data-rmemp-action` (`scope`, `accompany`, `accompany-cancel`, `choose`, `pick-on-plan`, `install`, `walk-in`, `switch-user`, `disposition`, `exit-fullscreen`, `pick-profile`).

## Droits : affichés, jamais décidés

`readServerRights(payload)` ne fait que **lire** la réponse du serveur : seul `true` vaut oui ; charge absente ou invalide ⇒ aucune donnée de service affichée, aucune action ; `mine` exige un rang fourni ; le libellé de rôle n'accorde rien. Masquer un bouton n'est pas un contrôle : chaque action doit être revérifiée par le serveur (RLS / RPC) au moment de l'exécution. Aucun droit réel n'est modifié par ce lot.

### Contrat attendu (proposition, à valider avec RM-OPS-02.1/02.2)

```js
{ employeeId, displayName, roleLabel,
  rank: { id, name, color: '#rrggbb' } | null,
  scopes: ['mine', 'all'], defaultScope: 'mine',
  can: { accompany, install, walkIn, editLayout } }      // booléens
// Arrivée : { id, name, pax, time, origin: 'hotel'|'ext', room?, state: 'arrived'|'expected'|'waiting',
//             walkIn?, allergy?, note?, rankIds: [...], claimedBy?, claimPost?, proposals: [{tableId, label, detail}], next? }
```

`rankIds` = rangs des propositions calculées par le serveur ; une arrivée sans rang compatible est exclue de *Mon rang* ; elle n’apparaît que dans *Tout* si le poste dispose expressément de cet accès.

## PIN sans persistance locale

Aucun `<input>` (rien pour l'autocomplétion ni le gestionnaire de mots de passe), aucun stockage (`localStorage`, `sessionStorage`, IndexedDB, cookies, Cache), aucun chiffre dans le DOM (seulement « n chiffres saisis sur 4 »). Les chiffres vivent dans une fermeture, sont effacés dès l'envoi, sur Annuler/Échap, `pagehide` et page masquée. Une annulation invalide tout retour tardif et le composant n'affiche jamais le détail d'une erreur serveur. Le serveur doit délivrer des autorisations à durée et portée limitées ; aucun droit serveur ne découle d'un retour ignoré. Le module ne connaît ni le code attendu ni le nombre d'essais : `verify(pin)` est fourni par l'appelant et doit appeler le serveur (limitation d'essais, journal, verrouillage côté serveur). La fixture de test simule une réponse serveur ; ce n'est pas un contrôle.

## Raccordement (lot suivant, hors de cette PR)

1. Charger `ui/tokens.css` puis `ui/employee/rm-employee-ui.css` sur la page de service ; importer le module depuis le point d'entrée Live Floor.
2. Obtenir les droits depuis un endpoint/RPC serveur (à créer, hors mission) et les passer à `readServerRights()`.
3. Monter `renderServiceShell()` à l'ouverture du plein écran Service ; injecter le plan existant dans `.rmemp-plan` **sans** changer ses menus ; brancher `disposition` sur le bouton `#fullDisposition` existant et `exit-fullscreen` sur la sortie actuelle.
4. Brancher `accompany`/`install` sur les actions serveur prévues par #349 (première installation) une fois fusionnée ; ne pas modifier les fichiers de #349 dans ce lot.
5. Ajouter les deux fichiers `ui/employee/*` à la liste de pré-cache de `sw.js` dans le lot de raccordement (pas ici).

Passage, Live Floor et Coup de feu : mêmes proportions (44/52 px, rayons 14–16 px), mêmes couleurs de statut et libellés ; leurs règles et menus ne sont pas modifiés.

## Vérifié / non vérifié

Vérifié sur fixtures : 390, 768, 834, 1024, 1280, 1440 px × clair/sombre, toucher (`hasTouch`), cibles ≥ 44 px, absence de défilement horizontal, axe-core (aucune violation sérieuse/critique), absence de persistance du PIN. Non vérifié : appareils réels (Safari iPadOS, Android), lecteur d'écran, intégration avec le plan réel, contrat serveur.

## Sessions personnelles (RM-RELEASE-05-SESSIONS)

`ui/employee/rm-employee-session.mjs` fournit l’écran d’ouverture du poste (Restaurant / Réception / Administration), les écrans PIN et verrouillé, la barre de session (réseau, thème, Verrouiller `Alt+V`) et le verrouillage après inactivité. Aucun réseau ni stockage : `rm-employee-station.mjs` appelle la passerelle #355. Réception et Administration renvoient à l’accès protégé existant (méta `rm-manager-origin`). Voir [le rapport](../audits/RM-RELEASE-05-SESSIONS_20261219.md).

# RM-COUPDEFEU-UX-01 — Coup de feu harmonisé avec Live Floor (maquette)

Maquette autonome et interactive : `coup-de-feu-harmonisation-prototype.html` (ouvrir le fichier dans un navigateur, aucun réseau ni dépendance).
Base : DEV `63d391f`. **Données fictives uniquement.** Aucun fichier applicatif, test partagé, style actif, cache, SQL ni workflow n'est modifié.

Paramètres d'URL (utilisés par les captures) : `device=phone|tablet|desktop`, `theme=light|dark`, `screen=release|sheet|move`, `state=meal|over|norights|readonly`, `dlg=ready|busy|error|before`, `choice=T12`.

## Constats dans le code actuel (DEV 63d391f)

| Point | Où | Constat |
|---|---|---|
| Libération | `service-v3-express.mjs` l. 968-977 | Sans `floorSession` : `window.confirm('Confirmez que T6 est vide. Libérer maintenant ?')` (alerte Chrome). Avec : `RestoDialog.confirm` générique (bandeau « RESTOMANAGER », bouton « Libérer » sans nom de table). |
| Fiche installée | `service-v3-express.mjs` l. 516-526 | « Modifier », « Changer de table » et « Libérer la table » rendus au même niveau, sans action principale. |
| Destination | `service-v3-express.mjs` l. 664-670, 678 | `<select>` natif : « Conserver T6 » puis `T12 · Véranda · 6 couverts` en une ligne ; numéro non dominant. Validation par `window.confirm('Confirmez le déplacement du client vers T12.')`. |

## Écran 1 — Dialogue de libération intégré

- Même composant pour les deux chemins (avec ou sans `floorSession`) : `role="alertdialog"`, `aria-modal`, titre `Libérer T6 ?`, description `Confirmez que T6 est vide. Elle reviendra dans les propositions.`, récapitulatif (client, couverts, heure d'installation, fin prévue).
- Actions : **Annuler** (gauche, focus initial, choix sûr) / **Libérer T6** (droite, destructif plein `--rmds-danger-solid`). Le bouton nomme la table.
- Téléphone : feuille basse avec poignée ; tablette/PC : carte centrée 420 px, style Live Floor (rayon 22 px, ombre `.pop`).
- États : *prêt* ; *envoi* (`aria-busy`, deux boutons verrouillés, « Libération… ») ; *service changé* (message `role="alert"` repris du code : « Le service a changé. Vérifiez la table avant de la libérer. », seul « Fermer »).
- Annulation : Échap, voile, glissement de la poignée vers le bas (> 80 px) — tous bloqués pendant l'envoi. Focus piégé (Tab/Maj+Tab) et rendu au bouton déclencheur.
- Réussite : toast existant « T6 libérée · Annuler », focus rendu au titre de la fiche.
- Les gardes existantes (`releasePrompt`, scope, revision, editVersion, tables identiques) restent inchangées ; seule la présentation change.

## Écran 2 — Une seule action principale sur la fiche

Les conditions d'affichage (`canPreviewInstalled`, `belongsToService`, `writesAvailable('editInstalled')`, `canAct`, `RestoExpressRelease`) restent celles du code ; seul l'ordre visuel change.

| État (existant) | Principale | Secondaires |
|---|---|---|
| Repas en cours | **Modifier** | Changer de table · Libérer T6 (contour, texte rouge, jamais plein) |
| Départ à vérifier (fin prévue dépassée, même calcul que le plan) | **Libérer T6** | Modifier · Changer de table |
| Modification indisponible (`writesAvailable('editInstalled')` faux) | **Libérer T6** | note « Modifier et Changer de table : mode complet » |
| Consultation hors service | — | « Dossier hors du service actuel · consultation » |

Repères Live Floor réutilisés : badge de table en Inter Tight, pastille de statut, barre de repas `.prog` (ardoise + dépassement orange), boutons `.btn` / `.btn.main` 48-52 px.

## Écran 3 — Table de destination compacte

- Feuille (téléphone) ou fenêtre 600 px (tablette/PC) à la place du `<select>`.
- **Table actuelle épinglée** en tête : « T6 · Conserver la table actuelle », sélectionnée par défaut.
- Tables regroupées par salle (en-tête discret + nombre), tuiles : **numéro 24 px Inter Tight** dominant, capacité 12 px en secondaire ; groupes (`T3 + T4`) en 20 px. Filtre par salle (puces).
- L'ordre et la liste restent ceux de `adapter().moveInstalled()` : aucun tri ni filtrage métier ajouté.
- Pied : « Conserver T6 » ou « Déplacer vers T12 » ; bandeau « Changement de salle · Salle → Véranda » (texte existant). **Validation tactile en deux temps conservée** : « Déplacer vers T12 » puis « Confirmer T6 → T12 » / « Retour » (focus sur Retour), à la place de `window.confirm`.
- Accessibilité : `role="radiogroup"` / `radio` + `aria-checked`, tabindex itinérant, flèches, Début/Fin, Échap ; cibles ≥ 44 px.

## Jetons

Thème Live Floor (`scripts/live-floor/prototype/live-floor-prototype-v3.html`) : `--act`, `--panel`, `--line`, `--seated`, `--over`, `--free` ; destructif et focus alignés sur `ui/tokens.css` (`--rmds-danger-solid` clair `#a8322b` / sombre `#c0453c`, `--rmds-focus`). Durées 200 ms, ramenées à 0 avec `prefers-reduced-motion`.

## Captures (`captures/`)

00 avant (alerte Chrome) · 01-03 fiche téléphone (repas clair, départ sombre, modification indisponible) · 04-06 libération téléphone (sombre, clair, service changé) · 07-09 destination téléphone (défaut, confirmation, sombre) · 10-12 tablette · 13-15 ordinateur. Téléphone en ×2, tablette/PC en ×1.

## Vérification

`node docs/design/rm-coup-de-feu-ux/parcours-playwright.cjs` (Chromium préinstallé ; hors suite partagée) : 45 contrôles — une action principale par état, focus initial/piégé/rendu, Échap, voile, glissement, envoi verrouillé, alerte, radiogroup clavier, numéro ≥ 2× la légende, cibles ≥ 44 px, absence de défilement horizontal sur les trois formats, mouvement réduit. Résultat : tous passent, aucune erreur console.

**Non vérifié** : lecteur d'écran réel (VoiceOver/TalkBack), appareils physiques, intégration dans `service-v3-express.mjs` (hors périmètre). Le registre `docs/RELEASE_TRACKER.md` n'est pas modifié : la mission limite le livrable à ce dossier.

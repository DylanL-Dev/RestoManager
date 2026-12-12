# RM-LIVEFLOOR-UX-TABLET — Live Floor utilisable en service sur tablette (12/12/2026)

Ticket [#331](https://github.com/DylanL-Dev/RestoManager/issues/331). Base DEV `063eb04`. Agent : Claude Code.
Toutes les captures et mesures utilisent les données fictives des tests (`tests/fixtures/rm-ops-05.cjs` : trois salles fictives dont le petit « Salon », 24 tables, arrivées). Aucune donnée réelle, aucun appel Supabase.

## Changements

Sources : `scripts/live-floor/module/tablet.js` (nouveau), `scripts/live-floor/build.py`, `scripts/live-floor/module/init.js`. Le fichier `rm-livefloor.js` est régénéré avec `build.py` (`--check` OK).

- **Plan prioritaire (600–1280 px, ou tactile jusqu'à 1366 px, mode Service)** : le bandeau tient sur une ligne et les indicateurs se condensent sur une ligne défilable. Le rail reste à 64 px pour garder la sortie. Le passage à l'agencement empilé à 900 px est neutralisé sur tablette. Le téléphone (< 600 px) et le PC (≥ 1281 px, pointeur fin) gardent leur agencement.
- **Panneau Arrivées rétractable** : il passe en surimpression au lieu de réduire le plan. Il est fermé par défaut sur tablette. Le bouton « Arrivées N » reste visible en haut à droite du plan avec son compteur et ouvre le panneau d'un geste. On le ferme avec « Masquer le panneau » ou Échap, et le focus revient au bouton. Un panneau fermé est `inert` et sort du parcours clavier. Choisir une arrivée referme le panneau pour montrer les propositions. Les onglets Arrivées, Alertes, Rangs et Prévision sont repris de la version mobile.
- **Plein écran du plan** : un bouton est ajouté aux commandes de zoom. L'API native est utilisée si elle est disponible. Sinon, l'affichage passe en plein cadre et masque le rail, le bandeau et les indicateurs. La sortie reste visible : bouton « Quitter le plein écran » (focus placé dessus), Échap, ou sortie native, qui est synchronisée. Restent affichés : salles, Plan/Planning, Arrivées, légende, calques et zoom. Le mode Gestion quitte automatiquement le plein écran.
- **Cadrage** : choisir une salle cadre sa géométrie avec marge (comportement existant). Après un zoom, un pincement ou un glissement manuel, un changement de taille du plan conserve l'échelle et le centre. C'est le cas d'un bandeau qui apparaît après une actualisation des réservations, d'une rotation ou du plein écran. Sans geste manuel, le plan est recadré. Le bouton « Ajuster » rétablit le cadrage.
- **Lisibilité et tactile** : les numéros de table s'affichent au minimum à 15 px à l'écran en tactile (12 px avant) avec un liseré de contraste, en clair comme en sombre. En pointeur tactile, les commandes mesurent au moins 44 × 44 px : salles, vues, calques, zoom, plein écran, En direct/Prévision, onglets et boutons des bandeaux. Les zones tactiles des tables ne sont pas agrandies, pour éviter qu'elles se chevauchent sur les tables serrées. Le zoom reste le recours.
- `prefers-reduced-motion` : aucune transition sur le panneau.

Métier inchangé : rôles Restaurant/Réception, lecture seule de Réception, persistance, plans enregistrés, règles d'installation et isolation des établissements. Les mutations passent toujours par les mêmes fonctions.

## Gain de surface utile du plan (`#plan`, px²)

| Vue | Avant | Après | Gain | Plein écran |
| --- | ---: | ---: | ---: | ---: |
| Tablette portrait 768 × 1024 | 440 748 | 529 914 | +20,2 % | 733 440 (+66,4 %) |
| Tablette portrait 834 × 1194 | 559 944 | 708 356 | +26,5 % | 938 250 (+67,6 %) |
| Tablette portrait 1024 × 1366 | 658 726 | 1 104 026 | +67,6 % | 1 328 128 (+101,6 %) |
| **Tablette paysage 1024 × 768** | **279 594** | **543 102** | **+94,2 %** | 715 776 (+156,0 %) |
| Tablette paysage 1194 × 834 | 407 250 | 714 660 | +75,5 % | 913 410 (+124,3 %) |
| Tablette paysage 1280 × 800 | 425 524 | 729 534 | +71,4 % | 935 680 (+119,9 %) |
| Téléphone 390 × 844 | 178 360 | 178 360 | inchangé | 267 540 (+50,0 %) |
| PC 1440 × 900 (pointeur fin) | 627 950 | 627 950 | inchangé | 1 211 040 (+92,9 %) |

Mesures brutes : `assets/rm-livefloor-ux-tablet/mesures-avant.json` et `mesures-apres.json`. Pour l'avant, le même scénario a tourné sur `rm-livefloor.js` de `063eb04` (`LF_TABLET_BEFORE=1`).

## Captures fictives (`assets/rm-livefloor-ux-tablet/`)

Avant/après à 1024 paysage et 768 portrait, panneau ouvert, plein écran, thème sombre, 834, 1280, téléphone 390, PC 1440 et Réception en lecture seule à 1024.

## Tests

- `npm run test:syntax` : 331 fichiers, 0 échec. `npm test` : 578 réussis, 0 échec.
- `npm run test:live-floor:browser` : 17 PASS, dont le nouveau scénario `testLiveFloorTablet`, aussi lançable seul avec `node tests/browser/rm-ops-express.cjs --lf-tablet`. Pour chaque vue, il vérifie l'absence de débordement horizontal (document et Live Floor) et d'élément hors écran. Sur tablette, il vérifie en plus le panneau fermé par défaut, le compteur, les cibles d'au moins 44 px, le plan non réduit à l'ouverture du panneau et Échap avec retour du focus. Sur toutes les vues, il vérifie le cadrage du Salon, le zoom manuel conservé après actualisation, le plein écran (agrandissement, focus, sortie) et l'absence de stockage local. Il couvre aussi Réception en lecture seule à 1024.
- `testLiveFloor` à 834 ouvre désormais le panneau avant de choisir une arrivée (`showPanel`). Le panneau est fermé par défaut sur tablette. Aucune assertion n'a été retirée.

## Limites et points pour Alfred

- `LIVE_FLOOR_VERSION` reste `2027.5-lf11`. Il faut une nouvelle version partagée (`rm-livefloor-connection.mjs`, `v3-connected.html`, `sw.js`, test de version) pour invalider le cache PWA. Ces fichiers n'ont pas été modifiés, comme demandé.
- Rendu testé en Chromium (profil tactile émulé), sans appareil iPad/Android réel. Le plein écran natif n'a pas été vérifié sur Safari iPadOS. Le repli plein cadre est couvert.
- Le chevauchement visuel des numéros de tables très proches (ex. T21/T22) en vue « Toutes » demande toujours de zoomer ou de choisir la salle.
- Branche QA hébergée `alfred/rm-release-04-hosted-dev` non touchée ; aucun test Render DEV.

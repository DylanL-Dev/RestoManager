# RM-05B-FULLSCREEN-FIX — Formulaires plein écran et silhouettes des tables Live Floor

- Ticket : [#378](https://github.com/DylanL-Dev/RestoManager/issues/378) · coordination [#247](https://github.com/DylanL-Dev/RestoManager/issues/247)
- Base DEV : `9a5200df62ebc105b10968fb8747a016df94a8be` (`feature/v3-supabase-full-clone`)
- Branche : `claude/rm-05b-fullscreen-fix` · PR brouillon vers DEV
- Données : service et plan **fictifs** (`tests/fixtures/rm-ops-05.cjs`), aucun appel réseau externe, aucune base, aucune écriture réelle.

## 1. Causes exactes (prouvées avant correction)

### 1.1 Boutons inaccessibles dans les fiches ouvertes depuis Live Floor plein écran

Live Floor pose `document.documentElement.style.overflow = 'hidden'` à son ouverture (`rm-livefloor.js`, `open()`).
En plein écran, le passage Live Floor → Coup de feu (`showExpress(true)`, `#rmExpress[data-live-floor]`) garde
Live Floor monté : le style en ligne reste actif, le document ne défile plus, et la fiche Coup de feu (panneau collant
sans hauteur maximale à partir de 761 px) déborde sous l’écran.

Mesure avant correction, tablette 1024 × 768, Passage express sur T7 :
`Installer 2 couverts en T7` à **y = 1070 → 1128 px** pour une hauteur visible de **768 px**, `elementFromPoint` ne
l’atteint pas ; `html { overflow-y: hidden }`. Les arrivées au-delà de 768 px étaient aussi hors d’atteinte.
Les tests existants ne le voyaient pas car `locator.click()` de Playwright fait défiler programmatiquement
l’élément, ce qu’un doigt ou une molette ne peut pas faire.

### 1.2 Tables « dédoublées » (silhouettes décalées, notamment T1 à T5)

Règle CSS de Live Floor : `.lf[data-full] .rail,.lf[data-full] .top,.lf[data-full] .kpis{display:none}`.
Le sélecteur `.top` visait le bandeau `header.top`, mais il touche aussi le plateau SVG `circle.top` / `rect.top`
de **chaque table**. En plein écran, le plateau opaque disparaît : il ne reste que l’ombre (`.sh`, décalée de
+4 / +7 unités) et la teinte de statut (`.tint`, 14 %), d’où deux silhouettes décalées et la perte du contour de
statut (pointillés « présence à vérifier », contour Prévue, etc.). Plus visible sur les tables à statut (T1 à T5 de
la fixture) et au zoom, puisque le décalage est en unités du plan.

Inspection avant correction (fullscreen 1024 × 768) : 8 groupes `.tb[data-id]`, **0 doublon de nœud**, calques
par table `ch ×4, sh, top, tint (+ ringbg, ring)` ; `getComputedStyle(.top).display = none` pour les 8 tables.
Il n’y a donc **qu’une représentation par table** dans le DOM : le défaut est purement visuel. Ni le plan, ni les
coordonnées, ni les données, ni le moteur ne sont en cause.

## 2. Correctifs

| Fichier | Nature | Détail |
| --- | --- | --- |
| `scripts/live-floor/build.py` → `rm-livefloor.js` (régénéré) | 1 sélecteur | `.lf[data-full] .top` → `.lf[data-full] header.top`. Plateau, ombre, teinte, anneau, badges rang/VIP/allergie/occasion inchangés. |
| `ui/fullscreen-forms/rm-fullscreen-forms.css` (nouveau) | présentation | Actif seulement sous `html.rmFsForms` + `#rmExpress[data-cf27][data-live-floor]` : document défilable, fiche bornée à la hauteur visible avec corps défilant (`overflow-y:auto`, `overscroll-behavior:contain`, pas de défilement horizontal), pieds collants : *Installer le passage*, *occupant distinct*, *Installer* (placement), *Enregistrer / Annuler* (modification et changement de table). Feuille basse téléphone posée au-dessus du clavier. Pastille de découverte de la palette masquée pendant le passage (elle recouvrait *Enregistrer* à 1440 px). |
| `ui/fullscreen-forms/rm-fullscreen-forms.mjs` (nouveau) | présentation | Pose `.rmFsForms` le temps du passage, calcule `--rmff-max` (hauteur visible réelle via `visualViewport`, clavier compris) et `--rmff-kb`, amène la fiche à sa position collante si elle dépasse puis rend la position initiale, replace le champ actif au-dessus du pied quand le clavier s’ouvre, restaure le défilement au retour au plan. Aucune lecture/écriture de données. |

Mode normal (Coup de feu hors Live Floor, Live Floor hors plein écran) : aucune règle ne s’applique
(test statique : tous les sélecteurs commencent par `html.rmFsForms`).

**Conservé expressément** : Live Floor → Coup de feu → « Retour au plan » en plein écran natif ou de repli, même
cadrage (`viewBox` identique), même salle, Live Floor reprend `overflow:hidden` au retour.

## 3. Points de raccord partagés (pour Alfred)

| Fichier partagé | Modification |
| --- | --- |
| `v3-connected.html` | 1 ligne `<script type="module" src="ui/fullscreen-forms/rm-fullscreen-forms.mjs?v=rm05bff1">` (le module charge sa CSS) ; version du script Live Floor `…-rm05c1-rm05b1`. |
| `rm-livefloor-connection.mjs` | import `./rm-livefloor.js?v=2027.5-lf19-passage1-rm05b1` (invalidation du cache HTTP). |
| `sw.js` | `CACHE` `…-sess2-rm05bff1-boot27v1` ; 3 URL versionnées ajoutées à `DEV_RELEASE_IMPORTS`. |
| `package.json` | script `test:rm05b:browser`. |

Aucun chevauchement de fichier avec #377 (`ui/live-floor/*`), #365 (`ui/employee/*`, Edge), #372 (`ui/reception/*`).
Lors du raccord de #377 : `rm-livefloor-connection.mjs`, `v3-connected.html` et `sw.js` seront communs —
conserver les deux suffixes de version et les deux entrées de cache.

## 4. Recette (Chromium 1243 headless, émulation)

`npm run test:rm05b:browser` (nouveau) — pour chaque vue : plan plein écran + zoom ×2 / dézoom (une silhouette
par table, plateau rendu, ombre conservée), Passage express, Installation (T15), Modification et Changement de
table (T5) avec fenêtre de confirmation, clavier virtuel émulé, absence de défilement horizontal, corps de fiche
défilant sans entraîner le document, retour au plan.

| Vue | Taille | Thème | Plein écran | Résultat |
| --- | --- | --- | --- | --- |
| PC | 1440 × 900 | clair | natif | PASS |
| PC | 1280 × 800 | sombre | natif | PASS |
| Tablette paysage | 1024 × 768 | clair | natif | PASS (+ validation réelle au pointeur, 1 écriture fictive) |
| Tablette portrait | 834 × 1194 | sombre | natif | PASS |
| Téléphone portrait | 390 × 844 | clair | repli | PASS |
| Téléphone paysage | 844 × 390 | sombre | repli | PASS |
| Deux postes | 1024 × 768 + 390 × 844 | clair / sombre | natif / repli | PASS : installation du poste A visible au poste B, une silhouette par table |

Preuve rouge → vert : sans `rm-livefloor.js` corrigé, échec « plateau de chaque table visible » ; sans le module,
échec `Installer … {"top":1069.6,"bottom":1127.6,"visible":768,"hit":false}`.

Non-régression : `npm run test:syntax` (362 fichiers, 0 échec), `npm test` (619/619),
`rm-ops-express.cjs --live-floor` (toutes PASS), `rm-ops-express.cjs --sheet` (PASS),
`rm-livefloor-persistence.cjs` (PASS), `scripts/live-floor/build.py --check` (OK).

## 5. Limites — à contrôler sur appareils physiques

- **Clavier virtuel émulé** : `visualViewport.height` réduit artificiellement (comportement iOS, sans
  redimensionnement de page). Le comportement Android (redimensionnement de la page) n’est couvert que par le
  calcul générique. À vérifier sur iPad / iPhone Safari et tablette Android Chrome.
- **Plein écran natif** : Chromium headless ; iOS Safari n’offre pas l’API sur iPhone (le repli est testé).
- Zoom navigateur (Ctrl +/−) non émulé ; seul le zoom du plan l’est.
- Téléphone paysage + clavier : la fiche garde un pied visible mais un corps très court (≈ 120 px) — c’est la
  limite physique de l’écran.
- Coup de feu ouvert hors Live Floor n’est pas modifié (le document y défile déjà normalement).

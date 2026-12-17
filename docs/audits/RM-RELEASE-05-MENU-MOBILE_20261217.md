# RM-RELEASE-05-MENU-MOBILE — Menu du compte Restaurant sur téléphone (17/12/2026)

Coordination #247 · feuille de route #258 · base DEV `e5bc110` · branche `claude/charming-wright-dvoh6r`.

## Problème constaté (avant)

Menu `#mobileAccountMenu` (icône profil en haut à droite, ≤ 900 px) : Live Floor, Mode Coup de feu,
Actualiser les données et Se déconnecter étaient empilés à 44 px **sans aucun espace** (0 px mesuré entre
chaque bouton), sans séparation entre les accès écrans et les actions du compte. En sombre, « Se déconnecter »
perdait sa couleur d'alerte (règle générique `button:not(.primary)` plus spécifique).

## Correctif (CSS ciblé)

- `service-v3-express.css` (bloc final `@media(max-width:900px)`, déjà la feuille qui compacte ce menu) :
  - cibles tactiles **48 px**, rayon 12 px, 8 px entre Live Floor et Coup de feu, 6 px entre Actualiser et Se déconnecter ;
  - groupe « écrans » (Live Floor, Coup de feu) séparé du groupe « compte » (Actualiser, Se déconnecter) par un filet et 21 px ;
  - identité compactée : rôle + badge « Session active » sur une ligne (retour à la ligne si libellé long), nom en dessous ;
  - synchronisation en carte compacte ; pastille d'état ok / en attente / erreur conservée, fond teinté en cas d'erreur ;
  - libellés longs : retour à la ligne, aucune troncature ; écran court : défilement interne (`overscroll-behavior: contain`) ;
  - « Se déconnecter » retrouve sa couleur d'alerte en sombre (`#ffb4b0`).
- `service-v3-express.mjs` / `service-v3-screens.js` : suffixe de version `-menu1` des deux imports pour invalider le cache navigateur.
  `sw.js` inchangé (stratégie réseau d'abord, et fichier modifié par #349).

Inchangés : ordre DOM (Coup de feu reste juste avant Actualiser, contrat testé par `rm-ops-express`), liens,
position sous le bouton profil, `aria-expanded`, fermeture (Échap avec retour du focus, toucher extérieur,
navigation inférieure), droits Réception, tablette/PC. Aucun changement backend, données, permissions, Supabase.

## Tests (réels, Chromium local, données fictives, aucune écriture ni requête externe)

| Commande | Résultat |
| --- | --- |
| `npm run test:syntax` | 340 fichiers, 0 échec |
| `npm test` | 598 réussis, 0 échec |
| `npm run test:account-menu:browser` (nouveau) | PASS — 320/360/390/430 px clair et sombre, 320×400 libellé long, Réception 390, tablette 834, PC 1280 |
| `npm run test:express:browser` (non-régression) | PASS (exit 0) |

Le nouveau test vérifie : boutons ≥ 44 px (mesuré 48), ≥ 6 px entre chaque bouton, ≥ 16 px entre Coup de feu et
Actualiser, aucun libellé tronqué, aucun défilement horizontal, menu ancré sous le profil et dans l'écran,
défilement sur écran court avec Se déconnecter atteignable, Échap + retour du focus, fermeture au toucher extérieur,
navigation inférieure visible, couleur d'alerte de Se déconnecter dans les deux thèmes, Réception sans Coup de feu.

Note environnement : le Playwright du projet attend Chromium 1194 ; le test accepte `CHROMIUM_PATH`
(comme `mission2/3` et `rm-employee-ui`).

## Captures (fictives)

Avant | après, dans [`RM-RELEASE-05-MENU-MOBILE_assets/`](RM-RELEASE-05-MENU-MOBILE_assets/) :
`avant-apres-{320,360,390,430}-{light,dark}.png`, puis `apres-320x400-long.png`, `apres-390-reception.png`,
`apres-834.png`, `apres-1280.png`.

## Non vérifié

- Appareils physiques iOS/Android (Safari iOS non testé ; WebKit non lancé).
- Recette hébergée Render (aucun déploiement effectué).

## Retour arrière

Revenir le commit : suppression du bloc CSS final et des deux suffixes `-menu1`. Aucune donnée concernée.

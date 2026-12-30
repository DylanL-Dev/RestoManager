# LF413-FOCUS-01 — « Ajouter un client » : focus clavier caché par le récapitulatif

Ticket #457. Base DEV exacte `8859ecebd0b60ee3eca6ea4afd2146348625c17c`. Affichage seulement : moteur, maintien, réseau, droits et SQL inchangés.

## Cause

L'ancien code attendait une image, puis demandait un défilement **doux et relatif**. Trois faits mesurés sur DEV :

1. **Une correction périmée efface la bonne.** Trace CPU×6 : « Dîner » a encore une correction en attente quand « 19:00 » reçoit le focus. Le créneau demande 80 px, puis « Dîner » demande 0,1 px. Le second défilement doux remplace le premier : la page s'arrête, 68 px restent cachés. Focus, fenêtre et récapitulatif n'ont pas bougé.
2. **La page défile déjà en douceur** (`scroll-behavior: smooth`). Le défilement du navigateur et la correction se concurrencent.
3. **Rien ne corrige ensuite** : ni quand le navigateur a fini de défiler, ni quand le récapitulatif grandit. De plus, Chromium n'applique pas `:focus-visible` au champ date atteint par Maj+Tab : aucune correction ne partait.

**Part du banc de test.** L'horloge fictive de Playwright peut inverser deux images, ce qui amplifie le cas 1. Avec l'horloge réelle, un Tab simple passe 5 fois sur 5 sur DEV en CPU×6. Les rafales de Tab, Maj+Tab à 200 % et le récapitulatif agrandi y échouent bien : le défaut n'est pas qu'un artefact.

## Correction

Dans `ui/add-client/add-client-view.mjs` :

- une seule correction en attente, toujours pour le contrôle actif, sans animation ;
- revue à la fin du défilement du navigateur, au redimensionnement et quand le récapitulatif change de taille ;
- arrêt dès que le focus part, que la personne fait défiler ou clique, ou que l'écran se ferme ;
- un contrôle plus grand que la place libre garde son début visible.

Le focus n'est jamais déplacé. `scroll-padding` n'a pas été ajouté : il agirait sur toute la page. La hauteur de la barre basse reste à 72 px dans tous les formats mesurés, son calcul n'a pas été touché.

## Preuves

Données fictives, Chromium local.

| Contrôle | DEV `8859ece` | Candidat |
|---|---|---|
| Assertion existante, CPU×6, 10 essais | 9 échecs | 0 échec |
| Quatre nouveaux cas clavier | 4 en échec | 4 réussis |
| `npm test` | — | 1016 réussis, 0 échec, 2 ignorés, puis 18/18 |
| Chaîne « Ajouter un client », mission3, reprise d'accompagnement | — | 6 suites réussies |
| Assemblage à blanc avec #456 | — | `npm test` 1019 réussis, 0 échec ; 3 suites navigateur réussies |

`rm-add-client-mobile.cjs` : assertion existante et seuil d'un pixel inchangés. Quatre cas ajoutés, en horloge réelle : 320 (CPU×4), 360 sombre à mouvement réduit, 390 (CPU×6) et 844×390. Texte à 100, 130 et 200 % (paysage : 100 et 130 % ; 390 : 100 et 200 %), Tab, Maj+Tab, rafales, récapitulatif agrandi, maintien resynchronisé, alerte hors connexion, défilement de la personne, clic et fermeture.

## Versions et raccord

Les fichiers du module s'importent par version exacte : `rmac4` devient `rmac5` partout, dans `sw.js` (neuf fichiers, nom du cache, refus d'une version absente) et dans `v3-connected.html` (une balise).

- **#455** : fusion à blanc sans conflit sur `59a841ed`.
- **#456** (`49c17c35`, non modifiée) : conflit dans `sw.js` et `v3-connected.html`, sur les versions seulement. Garder la version de #456, puis y appliquer `?v=rmac4` → `?v=rmac5`, `-rmac4-` → `-rmac4-rmac5-` dans `CACHE` et `|^rmac4|` → `|^rmac4|^rmac5|`. Le registre garde les deux entrées.

## Limites

- Aucun essai sur appareil réel, Safari, Firefox ou environnement hébergé. Sans l'événement `scrollend`, un navigateur ancien ne fait pas la revue de fin de défilement.
- 320×640 à 200 % : les boutons de jour sont plus hauts que la place libre ; leur début est visible, pas leur bas.
- Paysage à 200 % non couvert : le récapitulatif y occupe presque tout l'écran.
- Le contour de focus du champ date dépend de `:focus-visible` et peut manquer en Maj+Tab. Déjà vrai sur DEV, non modifié.

Retour arrière : annuler la fusion. Aucune donnée à reprendre.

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
- un champ activé à la souris ou au toucher, directement ou par son libellé, ne fait jamais défiler la page ; le suivi clavier reprend au Tab suivant ;
- dans un champ, Début, Fin et les flèches déplacent le curseur sans arrêter le suivi ; Page haut et Page bas l'arrêtent ;
- un contrôle plus grand que la place libre est calé par le haut : son début reste visible. La CI de `6e6414b` a montré que ce n'était pas le cas en Maj+Tab à 844×390, texte 200 %, avec la police de repli (49 px coupés) ; reproduit puis corrigé sans changer le test.

Le focus n'est jamais déplacé. `scroll-padding` n'a pas été ajouté : il agirait sur toute la page. La hauteur de la barre basse reste à 72 px dans tous les formats mesurés, son calcul n'a pas été touché.

## Relecture : souris et toucher

Risque signalé par Emma, **reproduit sur `cae6c202`** : `:focus-visible` s'applique aussi à un champ texte cliqué ou touché. Mesuré en souris (640×720) et en toucher émulé (390×844), sur le champ et sur son libellé :

| Champ en partie caché | Activation | Fenêtre réduite (clavier logiciel) | Récapitulatif agrandi |
|---|---|---|---|
| Allergies (zone de texte), avant | saut de 32 px | — | 70 px de plus |
| Chambre, avant | aucun | 115 px en souris, 20 px au toucher | aucun |
| Les deux, après | 0 | 0 | 0 |

Un focus posé sans pointeur ni touche (aide technique) reste montré. Seconde réserve d'Emma, reproduite sur `0c71df5` : après un clic, le champ quitté puis repris par une aide technique n'était plus montré. Le marquage ne dure maintenant que le geste, puis tant que le champ reste actif. Testé par le champ et par son libellé, focus perdu ou passé à un autre champ, et après un second appui. Reprendre par programme un champ **déjà** actif n'émet aucun événement de focus : l'écran ne peut pas le voir. Contrepartie voulue : un champ touché en partie caché n'est plus ramené par l'écran ; seul le navigateur peut le faire.

## Preuves

Données fictives, Chromium local.

| Contrôle | DEV `8859ece` | Candidat |
|---|---|---|
| Assertion existante, CPU×6, 10 essais | 9 échecs | 0 échec |
| Quatre premiers cas clavier | 4 en échec | 4 réussis |
| Souris et toucher (témoin : `cae6c202`) | 2 en échec | 2 réussis |
| `npm test` | — | 1016 réussis, 0 échec, 2 ignorés, puis 18/18 |
| Chaîne « Ajouter un client », mission3, reprise d'accompagnement | — | 6 suites réussies |
| Assemblage à blanc avec #456 | — | `npm test` 1019 réussis, 0 échec ; 3 suites navigateur réussies |

`rm-add-client-mobile.cjs` : assertion existante et seuil d'un pixel inchangés. Sept cas ajoutés, en horloge réelle : clavier à 320 (CPU×4), 360 sombre à mouvement réduit, 390 (CPU×6), 844×390 et 640×360 (écran 1280×720 zoomé à 200 %), puis souris et toucher. Texte à 100, 130 et 200 % (390 : 100 et 200 % ; 640×360 : 100 %), Tab, Maj+Tab, rafales, récapitulatif agrandi, maintien resynchronisé, alerte hors connexion, défilement de la personne, clic et fermeture.

## Versions et raccord

Les fichiers du module s'importent par version exacte : `rmac4` devient `rmac5` partout, dans `sw.js` (neuf fichiers, nom du cache, refus d'une version absente) et dans `v3-connected.html` (une balise).

- **#455** : fusion à blanc sans conflit sur `59a841ed`.
- **#456** (`49c17c35`, non modifiée) : conflit dans `sw.js` et `v3-connected.html`, sur les versions seulement. Garder la version de #456, puis y appliquer `?v=rmac4` → `?v=rmac5`, `-rmac4-` → `-rmac4-rmac5-` dans `CACHE` et `|^rmac4|` → `|^rmac4|^rmac5|`. Le registre garde les deux entrées.

## Limites

- Aucun essai sur appareil réel, Safari, Firefox ou environnement hébergé. Sans l'événement `scrollend`, un navigateur ancien ne fait pas la revue de fin de défilement.
- 320×640 à 200 % : les boutons de jour sont plus hauts que la place libre ; leur début est visible, pas leur bas.
- Paysage à texte 200 % : le récapitulatif occupe presque tout l'écran, seul le début du contrôle est garanti.
- Zoom 200 % : fenêtre CSS équivalente (640×360), pas la commande de zoom du navigateur.
- Zoom 400 % (320×256) non couvert : le récapitulatif recouvre les créneaux, déjà sur DEV.
- Clavier logiciel émulé par réduction de la fenêtre, pas essayé sur un vrai téléphone.
- Le contour de focus du champ date dépend de `:focus-visible` et peut manquer en Maj+Tab. Déjà vrai sur DEV, non modifié.

Retour arrière : annuler la fusion. Aucune donnée à reprendre.

---

## Reprise du 31/12/2026 sur DEV `45d2ed90`

Tout ce qui précède décrit #458 sur son ancienne base et reste tel quel. #458 (`003062e1`) n'est plus fusionnable : DEV a reçu entre-temps les mentions, les reçus et `rmac6`. Le correctif est reporté sur la base exacte `45d2ed903de3c771cb3342f0c3fe73b3530c7dd3`, en local, sans publication.

**Repris.** Le seul bloc focus de `add-client-view.mjs`, identique ligne pour ligne à #458, et `stopKeeping()` à la fermeture. Les mentions, la construction de la demande, le récapitulatif, les reçus, les droits et les appels privés de DEV ne changent pas.

**Non repris.** Les trois tests PostgreSQL, déjà couverts sur DEV, et le diagnostic ajouté à `mission2.cjs`. La cause de l'ancien échec CI n'est pas établie.

**Versions.** `rmac6` devient `rmac7` dans le module, dans dix ressources de `sw.js` et dans une balise de `v3-connected.html`. Le nom du cache et le refus d'une version absente gardent `rmac5` et `rmac6`. La section « Versions et raccord » ci-dessus, avec `rmac5`, est historique.

**Zone mentions.** Elle est reconstruite quand l'accès arrive ou disparaît. Quatre cas ajoutés :

- page réelle, 390×844 et 844×390 : accès reçu pendant une saisie, zone parcourue au Tab, au Maj+Tab et en rafale, aucun maintien ni appel supplémentaire ;
- vue seule, souris puis toucher : contrôle actif retiré avec la zone sans défilement, zone retrouvée ensuite, aucun saut au clic, même après reconstruction.

| Contrôle (données fictives) | DEV `45d2ed90` | Candidat |
|---|---|---|
| Assertion d'origine, CPU×6, 10 essais | 8 échecs | 0 échec |
| Cinq cas clavier d'origine | 4 en échec, 360 sombre réussi | 5 réussis |
| Souris et toucher d'origine | 2 en échec (saut au clic) | 2 réussis |
| Mentions, vue seule, 5 essais | 5 échecs sur 5 (saut au clic) | 5 réussites sur 5 |
| Mentions, page réelle | réussis | réussis |

Les deux cas mentions en page réelle protègent d'une régression ; ils ne démontrent pas le défaut. Pendant l'essai complet sur DEV, « cadrage sombre » a aussi échoué (créneau caché de 60 px).

`npm test` : 1138 réussis, 0 échec, 2 ignorés, puis 18/18. Mission2 normale : 14/14, navigateur 13/13. Réussis aussi : chaîne « Ajouter un client », mission3, reprise d'accompagnement, confirmation concurrente, ouverture du maintien, cohérence, plein écran (1 cas ignoré : touche Échap réelle) et Réception Hôtel. Le banc mobile et mission2 passent aussi avec Chromium 141.

**Réserve hors lot.** `lf366-hotel-post-journey.cjs` dépasse son délai de 8 s quand la machine est chargée, sur DEV comme ici ; seul, il réussit des deux côtés. Il ne charge aucun fichier modifié.

Les limites ci-dessus restent valables : aucun appareil réel, Safari, Firefox ni environnement hébergé. Retour arrière : annuler la fusion, aucune donnée à reprendre. Si `rmac7` a déjà été servi, republier l'ancien contenu sous une version nouvelle plutôt que réutiliser `rmac6`.

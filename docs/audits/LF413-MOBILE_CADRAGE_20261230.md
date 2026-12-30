# LF413-MOBILE — cadrage, barre basse et stabilité de « Ajouter un client »

Base : DEV `0ddb2a04ec35ca940ce0546577dca8aef4a2d206`. Références : #413, #398, #317. Données fictives uniquement.

## Cause de la vérification répétée

Chaque synchronisation (`supabase-snapshot`, `connection-state`, `arrival-basis`) relit les créneaux, ce qui est voulu. Mais l'écran affichait chaque étape intermédiaire : grille vidée (`NOT_SYNCED`), « Vérification… », « À revérifier » (seuil des arrivées effacé puis relu), « Disponible ». La grille entière était reconstruite à chaque étape et « Table maintenue » basculait en « Table proposée », alors que ni le créneau ni le maintien n'avaient changé. Aucun défaut serveur.

## Correction

- **Affichage** : pendant une relecture, le dernier état lu reste en place 2,5 s au plus. Une mention « vérification en cours… » apparaît après 0,9 s. Au-delà, l'état réel s'affiche.
- **Verdict** : inchangé. Il est toujours vidé pendant la relecture et la confirmation attend un verdict neuf. Pendant une synchronisation courte, le bouton reste actif ; l'appui attend ce verdict au lieu d'être refusé.
- **Jamais retenus** : état lu pour une autre saisie (date, service, couverts, chambre ou type de client), complet, chambre prise, fermé, trop grand, hors connexion, droits retirés, maintien libéré ou expiré.
- **Reconstruction** : les boutons sont mis à jour sur place ; un contenu identique n'est ni réécrit ni annoncé de nouveau.
- **Cadrage** : colonnes calculées sur la place réelle et la taille du texte ; marges imbriquées réduites ; sélection sans décalage ; récapitulatif de 159 à 126 px à 390 px ; contrôle atteint au clavier toujours visible au-dessus.
- **Barre basse** : une pastille discrète derrière l'icône de la page ouverte ; « Ajouter » garde un simple contour ; même graisse partout, donc aucun décalage ; clignotement d'icône retiré.
- **Défaut voisin trouvé** : à 1024 px, les boutons « Combien » ne faisaient que 13 px de large (37 px à 1440). Corrigé.

Non lié : `tests/browser/rm-design-01-rooms-raccord.cjs` (hors CI) échoue en local à `testReception`, à l'identique sur DEV sans ce lot. Cause non établie.

## Contrôles

`tests/browser/rm-add-client-mobile.cjs`, lancé par `rm-add-client-ux.cjs` : 320, 360, 390, 430, 768, 844 × 390, 1024, 1440 ; texte à 100, 130 et 200 %, avec Inter puis une police plus large ; deux thèmes ; marges, cibles, chevauchements, contraste, clavier, barre basse, trois synchronisations de suite, synchronisation bloquée, coupure réseau, refus réel, droits retirés, envoi unique. Les quatre blocs échouent sur le code de DEV.

## À composer par Alfred

Versions de cache de `service-v3.css`, `rm-ux-pack.css` et des modules `ui/add-client` (`rmac3`), dans `v3-connected.html`, `sw.js`, `add-client-mount.mjs` et l'entrée. Sans elles, un téléphone déjà ouvert peut garder les anciens fichiers.

## Limites

- Chromium seulement : pas encore vu sur le téléphone de Dylan ni en PWA installée.
- À 320 px, ou avec un texte très agrandi, dates et créneaux passent sur deux colonnes, voire une.
- Le récapitulatif reste collé en bas : il recouvre encore une partie du formulaire pendant le défilement.

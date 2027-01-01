# #173 Carte du jour, lot 3 : lecture par QR (révision R2)

État : **local, non raccordé, éteint, non publié**. Part du lot 2, correction 3 (commit `a09b5a0b`, arbre `e2c1d963`). Fichiers neufs uniquement : aucun fichier existant n'est modifié, SQL compris. R2 remplace l'arbre `a395fdb9` (R1), qui remplaçait `499658dd` ; seuls des fichiers du lot 3 changent.

## Ce que change R2

Le lecteur **et** la page appliquent en plus ce que le SQL garantit déjà :

1. **Borne** : `validUntil` ne dépasse la fin d'aucun service affiché (égalité permise).
2. **Jour** : tous les services portent la même date, aujourd'hui à Paris ou la veille. Demain, avant-veille et mélange sont refusés. L'heure du serveur est convertie en heure de Paris ; la veille est celle du calendrier, donc juste aux changements d'heure et le 29 février.
3. **« Inchangé »** : la page revérifie les services déjà affichés avec la nouvelle borne et la nouvelle date.
4. **Allergènes, page** : chaque code doit être un texte ; `[['milk'],['milk']]` est refusé. Liste connue et sans doublon, donc 14 codes au plus.

Tout écart : 503 sans détail côté lecteur, retrait dès la réponse côté page. La réponse ne dit pas si un service est fermé : une date de la veille est acceptée si sa fin est encore à venir, sans autre preuve qu'il soit ouvert.

## Ce que change R1

1. **Erreur pendant une relecture** (500, 503, 403, 429, JSON invalide, forme refusée, réseau coupé) : l'encart part dès la première réponse fausse, et au bout de 4 s si le serveur ne répond pas. Rien d'ancien pendant l'attente ; seule une nouvelle réponse valide le réaffiche. S'il était déplié, il revient déplié. Focus et défilement ne bougent pas ; si la personne lisait l'encart au clavier, le focus va au titre et n'est pas repris au retour.
2. **Réponse de la base** : chaque valeur est contrôlée (type, taille, format, bornes) par le lecteur **et** par la page, puis recopiée champ par champ par le lecteur. Dates et heures en forme canonique et réelles ; fin de service après l'heure du serveur ; 2 services et 60 plats au plus ; service entièrement épuisé refusé. Tout écart donne un 503 sans détail.
3. **Configuration** : liste non vide d'origines HTTPS exactes, sans joker ; plafond entier de 1 à 100000, comme en SQL ; sinon 503 sans lecture. Réponse de la limite : autorisé avec 0, refusé avec 1 à 60, sinon 503.
4. **T18** : parcours de réservation complet comparé entre page sans encart, encart affiché, éteint, en panne pendant Turnstile et en panne dès l'ouverture.

## Contenu

| Fichier | Rôle |
|---|---|
| `reservation/menu-model.mjs` | contrat strict, textes, horloge des 60 s |
| `reservation/menu.mjs`, `menu.css` | l'encart ; rien ne démarre sans `enabled:true`, aucune page ne le charge |
| `supabase/proposals/rm-daily-menu/reader/rm-menu-reader.mjs` | lecteur dédié, fermé par défaut ; ni point d'entrée, ni adaptateur de base, ni déploiement |
| `tests/rm-daily-menu-public.test.cjs` | 37 tests, horloge d'essai |
| `tests/browser/rm-daily-menu-public.cjs` | 31 scénarios, vraie page `live.html`, en HTTPS local (certificat jetable, `openssl` requis) |

## Règles

- **Même QR** : même adresse, même `restaurant=`. L'encart se place avant le bloc de réservation, replié.
- **Absent de la page** sans menu, service masqué, jour fermé, tout épuisé (règle SQL du lot 1), erreur ou limite atteinte : ni titre, ni espace, ni message.
- **60 s au plus** : le compte part avant l'envoi de la requête. Relecture entre 45 et 50 s (décalage seulement négatif), retrait à 59 s au plus tard. Première erreur : retrait immédiat, un nouvel essai après 0,5 s, puis attentes croissantes. La fin du service (`validUntil`) l'emporte si elle est plus proche.
- **Page cachée, rechargée ou retrouvée par retour arrière** : l'encart est retiré tout de suite, l'appel annulé, aucune lecture. Au retour, rien ne s'affiche avant une réponse neuve.
- **Relecture normale, page visible** : le contenu encore valable reste affiché pendant la requête, puis est remplacé d'un coup. Le retirer à chaque fois ferait clignoter l'encart.
- **Exclusions** : lien `#manage`, modification (repérée aussi par le bouton « Conserver… », même sans lien dans l'adresse), étapes 2 et 3, reçu, erreur, portail fermé, Hôtel non ouvert. Seule la présence du lien est regardée, jamais sa valeur.
- **Réservation** : Turnstile, focus et saisie intacts ; le défilement est compensé. Seule écriture hors de l'encart : le message « La suggestion n'est plus affichée. » dans la zone d'annonce existante, si la personne la lisait au clavier.
- **Lecteur** : origine exacte, GET seul, deux paramètres, limite avant lecture, réponse contrôlée valeur par valeur puis reconstruite, erreurs sans détail. Aucun secret, aucun `service_role`, aucun import `rm015-*`.

## Vérifié

| Contrôle | Résultat |
|---|---|
| Horloge, textes, lecteur (Node) | 37/37 |
| Navigateur Chromium | 31/31 |
| Retrait en Gestion, horloge réelle | disparu en 48,1 à 52,3 s, une page lisant encore, l'autre sans réponse du serveur (neuf mesures sur R2 ; R1 : neuf, 48,3 à 52,3 s) |
| Sabotages | 131/131 détectés : 28 d'origine, 73 pour R1, 30 pour R2 |
| `npm test`, syntaxe | conformes |

**Réel dans le banc** : `live.html`, `live.mjs`, `portal.css`, modules du lot 3, lecteur, fonctions SQL du menu sur PostgreSQL 17, contrôle CORS entre deux origines.
**Simulé** : service de réservation, Turnstile, adresse du client. Le banc ajoute lui-même l'encart à la page et donne un droit d'essai à un rôle jetable.
R1 : tests écrits et vus rouges avant la correction, puis rejoués sur l'ancien code. Lot 3 d'origine : tests Node avant le code, scénarios navigateur après (prouvés par les sabotages).
R2 : même méthode. Le scénario « service de nuit » (vrai SQL) passait déjà : c'est une non-régression. Deux jeux d'essai acceptés portaient la date du 29 février 2028 avec une heure du serveur en 2027 : ils sont maintenant cohérents. Cinq types de sabotages gardent leur but avec un nouveau repère dans le code.
R1 : deux contrôles d'origine ont dû changer. Node « soixante secondes » : la borne est maintenant mesurée avec un `ttl` de 30 s, car une panne retire l'encart avant elle. Navigateur « serveur muet » : retrait attendu à 54 s, et non plus à 59 s.

## Limites

- **G-ID, G-IP, G-CHARGE et H0 restent bloquants.** L'identité de base, l'en-tête d'adresse et la valeur de la limite ne sont pas choisis ; sans eux, le lecteur répond 503. Aucun essai de charge.
- Les 60 s valent pour une page visible et active. Téléphone en veille : retrait dans la seconde qui suit le réveil.
- Une suggestion publiée peut mettre jusqu'à 5 min à apparaître sur une page déjà ouverte sans menu ; un nouveau scan la montre tout de suite.
- T18 compare les requêtes et réponses du service **simulé** : il prouve que l'encart ne change rien côté page, pas que le vrai service répond bien.
- Chromium seulement : ni Safari, ni téléphone réel, ni lecteur d'écran.

## Raccord, plus tard et sur accord écrit

Deux lignes dans `reservation/live.html` (feuille et script de démarrage), l'adresse du lecteur dans la configuration, puis le test navigateur dans `package.json`. `live.mjs` reste identique ; un test échoue si ses repères changent.

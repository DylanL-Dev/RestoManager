# LF366 — Gestion Responsable de la Réception et choix du nom sur le poste

Base stricte : #455 `9a4bf47f`. Inactif : deux drapeaux éteints, aucune application hébergée, aucun raccord dans l'application.

## Parcours livré

1. **Responsable** (Gestion › Réception de l'hôtel) : ajoute un salarié (nom, droits, PIN), associe un poste par QR ou lien, choisit les noms autorisés sur ce poste. Il change un PIN, des droits, retire un profil ou un poste.
2. **Poste** : associé une fois, il se rouvre seul après un rechargement. Il montre les seuls noms autorisés ; le salarié touche le sien et saisit son PIN.
3. **Relais** : « Changer de profil » ferme la session et revient aux noms. Une saisie non envoyée demande un second geste. Verrouillage après 2 minutes sans geste (à valider).

Le réceptionniste ne reçoit aucun compte Supabase. L'écran Responsable n'apparaît que si le serveur accepte `list` pour ce compte.

## Contrat A — noms autorisés (`roster-v1`)

- Lien explicite poste ↔ profil, posé par le Responsable. Aucun lien : aucun nom.
- Le poste reçoit identifiant et nom, rien d'autre. L'établissement vient de la preuve du poste.
- L'ouverture exige le lien : un profil non autorisé est traité comme inconnu, même avec sa référence et son bon PIN. La passerelle perd l'accès direct à `open_session`.
- Retrait d'un lien : session fermée sur ce poste.

## Contrat B — association durable (`device-v1`)

- L'appareil crée une clé P-256 **non exportable**, gardée dans IndexedDB. Ni preuve de poste, ni jeton, ni PIN n'est écrit dans le navigateur.
- Au rechargement : épreuve de 60 secondes liée à l'origine, signature, preuve neuve. L'ancienne preuve et la session ouverte meurent : le PIN est de nouveau exigé.
- Chaque épreuve sert une fois. Aucune écriture en base avant une signature valide.
- Un seul écran actif par poste ; un second onglet reprend la main, visiblement.
- Limites : un script malveillant sur l'origine du poste pourrait utiliser la clé pendant sa présence, sans pouvoir l'emporter. Effacer les données du navigateur impose un nouveau code ; Safari peut les effacer sans usage prolongé.

## Pourquoi deux schémas séparés

Le contrôle de catalogue et les replis de #455 refusent toute fonction ou tout déclencheur ajouté à `hotel_reception_private`. Les contrats vivent donc à côté, sans modifier un objet de #455, hors un droit d'exécution retiré puis rendu au repli. Vérifié : contrat des réservations conforme après installation, repli de #455 par établissement toujours opérant, catalogue identique après retrait.

`edge-post.mjs` enveloppe `edge.mjs` sans le modifier. Drapeau du poste allumé, un serveur sans ces contrats (400 ou 404) ferme le poste et le dit. Le code et la référence de #455 n'existent que drapeau éteint.

## Fichiers partagés

| Fichier | Aussi modifié par | État ici |
|---|---|---|
| `ui/reception-hotel/hotel-pin-station.mjs`, `hotel-reception-desk.{mjs,css}`, `hotel-reception-dev.mjs`, `reception-hotel-dev.html` | #447, #455 | Modifiés, ajouts seulement ; parcours de #455 inchangé drapeau éteint |
| `docs/RELEASE_TRACKER.md` | #452, #455, #458, #459 | Une entrée ajoutée |
| `v3-connected-auth.js` | #445 | **Non modifié**, raccord ci-dessous |
| `v3-connected.html`, `sw.js` | #440, #444, #445, #458 | **Non modifiés** |
| `package.json` | #445, #446, #447, #449, #455 | **Non modifié** ; les deux suites restent à y inscrire |

## Raccord et entrée Edge

Voir [LF366_RACCORD_INTEGRATION_20261231.md](LF366_RACCORD_INTEGRATION_20261231.md) : outil, patch exact, matrice et ordre de cache.

## Preuves locales

- `tests/postgres/lf366-hotel-post.cjs` : 10 groupes, dont l'ancienne association refusée de 94 octets à 16 Kio.
- `tests/browser/lf366-hotel-post-journey.cjs` : 6 groupes, par l'entrée Edge complète et ses textes SQL réels.
- `tests/browser/lf366-hotel-post-negatif.cjs` : 17 groupes. `tests/browser/lf366-hotel-raccord.cjs` : 9 groupes dans la vraie page Gestion.
- `tests/lf366-hotel-post.test.cjs` : 7 contrôles. Non-régression : navigateur #455 4 groupes, unitaires du poste 9.
- `npm test` complet : vert sur `2a506541` (1026), non relancé depuis, à la demande.

## Bloquant avant usage réel

1. SQL de #455, puis contrats A et B : décision et préflight séparés.
2. Rôle de connexion `rm_hotel_reception_login`, membre de la seule passerelle, et deux secrets Edge : à créer par le propriétaire.
3. Origine HTTPS dédiée au poste, avec en-têtes stricts.
4. #440, #445 et #458 intégrés et réalignés, puis raccord.
5. CI : aucune ne tourne sur #459 et #460 ; `package.json` (partagé) doit recevoir les nouvelles suites.

## Non vérifié

Supabase réel (GoTrue simulé, postgres.js remplacé par psql), appareils physiques, Safari, lecteur d'écran, durée réelle de l'association. Coût hébergé inconnu.

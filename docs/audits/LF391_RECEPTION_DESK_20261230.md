# LF391 — Nouvel espace Réception de l'hôtel

Base : DEV `8282829b`. Module autonome `ui/reception-desk/`. Rien n'est activé : sans raccord, aucun fichier n'est chargé.

![Avant, après](LF391_RECEPTION_DESK_assets/01-avant-apres.jpg)
![PC](LF391_RECEPTION_DESK_assets/02-pc.jpg)
![Téléphone](LF391_RECEPTION_DESK_assets/03-telephone.jpg)
![Tablette](LF391_RECEPTION_DESK_assets/04-tablette.jpg)

Données fictives.

## Ce que voit la Réception

| Écran | Contenu |
|---|---|
| Suivi | prochain client, réservations par jour et par service, recherche, modifier, prévenir, annuler |
| Nouvelle réservation | chambre, couverts, jour, heure, consignes, récapitulatif, confirmation |
| Disponibilités | places libres relevées par le serveur, données comme indication |
| Notifications | À lire, Aujourd'hui, Historique (7 jours conservés par le serveur) |

Aucune table, aucun rang, aucun client Restaurant, aucune commande d'arrivée ou de départ. Les droits ne changent pas : mêmes
passerelles, mêmes RPC et même compte que l'espace actuel. L'aide ouvre le guide existant du métier Réception.

## Ce que le serveur permet vraiment

| Sujet | Constat | Choix |
|---|---|---|
| Client extérieur | le contrat #445 n'est pas activé | choix « Hôtel / Extérieur » affiché seulement si la lecture v2 répond ; sinon « appelez le restaurant » |
| Modifier un extérieur | `reception_manage_booking_v1` refuse ces réservations | aucun bouton Modifier ou Annuler |
| Créneaux sans chambre | le serveur répond `ROOM_REQUIRED` | aucun verdict affiché avant la chambre |
| Places libres | capacité physique (#384), pas une garantie | « C'est une indication : la place se confirme avec la réservation » |
| Notifications personnelles | l'accusé de lecture est commun à l'établissement | l'écran le dit ; rien n'est marqué lu automatiquement. Le personnel demande un lot serveur |
| Profil et code | aucun serveur ne délivre de session Réception par profil | `desk-profiles.mjs` prêt et testé avec un port fictif, jamais branché ni affiché |

Contrat attendu pour les profils : en tête de `ui/reception-desk/desk-profiles.mjs`. Ces profils ne sont pas ceux d'Accueil Restaurant.

## Raccord

| Base | Fichier |
|---|---|
| DEV `8282829b` | `LF391_RECEPTION_DESK_raccord.patch` |
| #442 `19b4dee6` | `LF391_RECEPTION_DESK_raccord_442.patch` |

Il touche `v3-connected.html` (balise `restomanager-reception-desk`, livrée `off`), `ui/reception/connected.mjs` (choix de l'écran),
`sw.js` (cache) et l'ancre de texte d'un test RM406. **À faire à la publication** : changer le `?v=` de `connected.mjs` dans
`v3-connected-auth.js`, avec `sw.js` et les tests qui figent cette version. Le patch ne touche pas ce fichier d'authentification.

Activer : balise à `on`, sur DEV seulement. Revenir : balise à `off`, ou `?reception=historique`. Un fichier manquant ou une erreur
au montage ramène aussi l'espace actuel.

## Preuves

- `npm run test:reception-desk:browser` : 20 scénarios dans la vraie page, avec un service fictif qui suit les contrats. Enchaîné à `test:display`, donc lancé par la CI.
- Réponse perdue : une seule réservation. Créneau pris, chambre déjà réservée, fiche modifiée ailleurs, hors ligne, accès retiré.
- 11 formats de 360 à 1920 px, clair et sombre, texte à 100 % puis 125 % avec une police large. Contrôle axe à 390, 820 et 1440 px.
- Raccord posé sur chacune des deux bases : 20/20 et `npm test` sans échec.

## Limites

Chromium seulement. Pas d'essai sur appareil réel, avec un vrai compte ou sur le site hébergé. Extérieur et profils sont vérifiés avec
un service fictif, pas avec le serveur.

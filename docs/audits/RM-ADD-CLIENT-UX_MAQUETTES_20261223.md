# RM-ADD-CLIENT-UX — Refonte de l’écran « Ajouter un client » (Restaurant) — maquettes — 23/12/2026

Demande de Dylan du 23/12/2026 : avis sur l’écran `v3-connected.html#reservationForm` côté Restaurant, puis maquettes de refonte, **approuvées par Dylan** pour transmission à Alfred. Identifiant provisoire `RM-ADD-CLIENT-UX`, à remplacer par celui de la mission si Alfred en ouvre une.

Ce lot est **documentaire** : aucun fichier applicatif modifié, aucune base, aucun déploiement. Base DEV `5df2f3aa74dfdece45b652a6f5fd295de714a559` (#391).

## 1. État actuel observé

Rendu local de DEV `5df2f3a` avec le banc fictif de `tests/browser/mission2.cjs` (compte Restaurant `fb_admin`), PC 1440, tablette 1024 et téléphone 390, en clair et en sombre. `dev.livefloor.fr` n’était pas joignable depuis l’environnement : la version publiée peut différer. Captures : `RM-ADD-CLIENT-UX_assets/actuel-*.png`.

| # | Constat | Gravité | Vérifié |
|---|---|---|---|
| 1 | Texte « Charge des arrivées : undefined / undefined déjà attendus entre undefined. » : `RestoRush.evaluate` renvoie `{blocked:false, invalid:true}` hors service (`service-v3-rush.js:13`), et `service-v3.js:952` affiche les champs sans tester `invalid`. | Bug visible | Code lu + rendu |
| 2 | Messages contradictoires sur le même écran : « Aucun service ouvert à cette heure », créneaux 20:45–23:00 « 36 places libres » et « Seuil conseillé d’arrivées dépassé » pour 1 couvert. | Confusion | Rendu sur données fictives, à confirmer sur DEV |
| 3 | Couverts choisis **après** les créneaux, alors que les places dépendent de la taille du groupe. | UX | Rendu |
| 4 | Doublons : champ « Heure » et grille de créneaux ; champ « Couverts » et boutons 1 à 8+. | UX | Rendu |
| 5 | Écran très long (~2 700 px sur téléphone) ; messages d’état placés **sous** « Ajouter la réservation ». | UX | Rendu |
| 6 | Mode sombre incomplet : cartes de créneaux, boutons de couverts et bloc « Maintien » restent blancs ; légende peu contrastée. | UI / accessibilité | Rendu |
| 7 | Bloc « Tables · Maintien pour vous · 3 min » (compte à rebours, Prolonger/Abandonner, case grise non explicite) très technique. | UX | Rendu |
| 8 | Étapes sans libellés sur téléphone ; icônes « – » ambiguës ; astuce « Ctrl K » qui recouvre un créneau sur PC ; en-tête encore « RestoManager » (#394). | Mineur | Rendu |

## 2. Proposition (maquettes)

Captures : `RM-ADD-CLIENT-UX_assets/telephone-et-pc-clair.png`, `pc-sombre-alerte-et-mentions.png`, `telephone-clair-sombre-section-ouverte.png`. Sources des maquettes (format canevas Design, données fictives, non exécutables dans l’application) : `RM-ADD-CLIENT-UX_assets/source/`. Maquette interactive privée de Dylan, à partager avec Alfred si besoin : https://claude.ai/artifact/DcgLry22csPmGFJe6r9iNi

Une seule colonne qui suit l’appel téléphonique (deux colonnes sur PC, récapitulatif à droite) :

1. **Qui** — segment Client hôtel / Extérieur ; Chambre (hôtel seulement) ; Nom (facultatif).
2. **Quand et combien** — jours rapides (Aujourd’hui, Demain, jour suivant, Calendrier), puis couverts 1…7 et 8+ ; « Nombre exact » n’apparaît qu’avec 8+.
3. **Créneau** — Déjeuner / Dîner ; cartes recalculées pour le nombre de couverts, un seul état par carte : Disponible, Limité (peu de places après cette réservation), Affluence (beaucoup d’arrivées), Complet (barré, désactivé) ; légende d’une ligne ; téléphone : 9 créneaux puis « Voir N autres horaires ». Le champ « Heure » disparaît.
4. **Table proposée** — une ligne + « Changer ».
5. **Pour le service** — replié sur téléphone (« Ajouter » / « Masquer », titre résumant les choix, défilement automatique vers la section, respect de la réduction des animations), ouvert sur PC. Ordre : Allergies signalées, Mentions (VIP, Habitué — bascules indépendantes), Occasion (Aucune, Anniversaire, Anniversaire de mariage, Autre occasion → « Préciser l’occasion »), Demandes et notes. « Aucune date de naissance demandée » conservé.
6. **Récapitulatif + bouton**, fixés en bas sur téléphone (au-dessus de la navigation), colonne droite sur PC : « mer. 23 · 20:45 · 4 couverts », table « gardée pendant la saisie » (remplace le compte à rebours), mentions choisies, **une seule alerte au maximum, avant le bouton**, avec action en un geste (« Proposer 20:45 au client » ; la réservation reste possible).

Repères visuels : charte verte existante (`#103f35` barre, `#0b6b50` action en clair, `#3ddc97` en sombre), Inter, cibles ≥ 44 px, contrastes AA visés, icônes Lucide, marque LiveFloor. Jetons exacts dans `renderVals()` des sources (`L` clair, `D` sombre).

## 3. Intégration proposée (à arbitrer par Alfred)

| Lot | Contenu | Dépendances | Risque |
|---|---|---|---|
| 0 | Corriger #1 (ne rien afficher ou phrase claire si `invalid`) et clarifier #2 | Aucune | Faible |
| 1 | Réorganisation de l’écran (#3 à #5, #7, #8) en conservant identifiants de champs, RPC et brouillon (`booking-draft.js`, `service-v3-screens.js`, `service-v3-add-choice.js`) | Après #384 (capacité réelle) et #393 (Réception) | Moyen |
| 2 | Mode sombre complet (#6) | Lot 1 | Faible |
| 3 | Mentions VIP / Habitué / occasion actives | Activation du contrat privé `supabase/proposals/rm-reception-ux-final/guest-mentions-private-v1` (non appliqué) ; d’ici là : un seul texte discret sous les boutons, sans griser la section | Validation Dylan |

Les valeurs des maquettes (places, seuils, tables, horaires) sont fictives : l’intégration doit utiliser exclusivement les RPC existantes (#372/#384), sans capacité inventée.

## 4. Non vérifié / limites

- Version publiée sur `dev.livefloor.fr` non consultée (hôte non joignable) ; constat #2 observé seulement sur données fictives.
- Maquettes non testées sur appareil physique ; l’appui sur « Ajouter » (section service) et le défilement automatique n’ont pas été testés dans un navigateur, seule la logique a été exécutée.
- « Changer » (table) et le calendrier ne sont pas maquettés.

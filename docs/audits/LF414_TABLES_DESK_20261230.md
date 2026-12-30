# LF414 — Écran Tables complet du Responsable

Référence : maquette interactive validée le 30/12/2026. Socle : DEV `80e0877fce6e622fae32ef6401d91b93f7aee9c0`. Suivi : #414, commentaire 8219147192.
Brouillon : ni raccordé, ni activé, ni publié. Captures avec données fictives.

![PC, avant et après](LF414_TABLES_DESK_assets/01-avant-apres-pc.jpg)
![Téléphone, avant puis après](LF414_TABLES_DESK_assets/02-telephone.jpg)
![Tablettes](LF414_TABLES_DESK_assets/03-tablettes.jpg)
![Fiche, thème sombre](LF414_TABLES_DESK_assets/04-fiche-pc-sombre.jpg)

## Maquette → contrôleurs réels

| Élément | Raccord |
|---|---|
| Tables / Live Floor / Coup de feu | `RestoLiveFloor.open()`, lanceur Coup de feu existant ; le focus revient au bouton |
| Menu court | `RestoScreens.request()`, avec sa garde « saisie non enregistrée » |
| Notifications, aide, thème, déconnexion | Modules de la page |
| État, horloge, cartes, filtres, recherche | Modèle Tables V2 existant |
| Installer | `createLiveAdapter().seat()`, mêmes propositions que Coup de feu ; un échange est annoncé avant de confirmer |
| Passage | `walkIn()`, table seule ou fusion autorisée, occupant distinct confirmé |
| Changer de table | `editInstalled()` |
| Départ | `RestoQuickRelease.releaseShared()`, deux gestes humains, annulable 8 secondes |
| Absent | `RestoChangeSharedStatus()`, après confirmation |
| Suivi des arrivées | `RestoRush`, sur la capacité réellement ouverte |
| Capacité | Ouverte, libre et réservable séparées ; réserve et salle fermée non comptées |
| Statistiques | Même source et même définition que Gestion → Rapports |
| Rang sur la carte | Lecture seule de l'attribution du service, si elle existe |

Aucune commande serveur nouvelle, aucun stockage. Une carte ne change d'état qu'avec un nouvel instantané du service.

## Écarts volontaires avec la maquette

1. **Prolonger** n'est pas affiché. Le serveur refuse de modifier l'heure de fin d'un client installé. « Encore à table » ferme la fiche et la table reste occupée. Un vrai bouton demande une évolution SQL.
2. **« Je l'accompagne »** devient **« Installer »** sur le compte Responsable partagé. La prise en charge exclusive n'existe que depuis une session personnelle. Si un poste accompagne déjà le client, l'installation est bloquée.
3. Le bandeau et le menu court habillent l'écran Tables. Réservations, Ajouter, Passages et Gestion gardent leur en-tête actuel.
4. Une table réservée plus tard ne propose pas de passage sur sa carte. Elle reste choisissable dans la fiche Passage, avec « Réservée à 21:15 ».

## Retour depuis Gestion

L'écran n'est plus détruit en changeant de page : même salle, même filtre, même position, y compris si la synchronisation est en cours au retour. L'ancien tableau de bord ne réapparaît pas. Cela ne concerne que ce nouvel écran : le correctif d'Alfred sur `tables-connect.mjs` reste utile à la V2 actuelle.

## Raccordement, à appliquer par Alfred

`LF414_TABLES_DESK_raccord.patch` contient tout, sans rien changer à l'écran : un script dans `v3-connected.html`, sept fichiers et une version dans `sw.js`, et les tests existants ajustés.

- Vérifié sur une copie de DEV `80e0877f` avec le patch : `npm test` et `rm-tables-v2-connect` 19/19.
- #440 et #442 touchent aussi `sw.js` et `v3-connected.html` : appliquer ce diff après eux.
- Activation, décision à part : balise `restomanager-tables-v2` de `on` à `desk`.
- Retour : remettre `on` (V2 actuelle) ou `off` (historique). Un poste seul : `?tables=historique` ou « Écran précédent » dans le menu.
- Fichier manquant ou erreur au montage : l'écran historique reste en place.

## Vérifications

- `rm-tables-desk` : 27/27 dans la vraie page, avec un service fictif partagé : deux postes synchronisés, prise en charge ailleurs, version périmée, réponse perdue, salles en réserve ou non attestées, rangs présents ou absents, allergie, hors ligne, compte retiré, clavier, replis.
- 11 formats de 360 à 1920 px, clair et sombre, texte 100 et 125 % : géométrie ; axe sur quatre largeurs et sur la fiche.
- Écrans existants : `rm-tables-v2` 17/17, `rm-tables-v2-station` 18/18, `npm test`.

## Limites

- Chromium seulement. Ni appareil réel, ni compte connecté, ni écriture sur le serveur DEV : les refus du serveur sont reproduits par un service fictif.
- Après une mise à jour, l'image précédente peut rester jusqu'à 1,2 seconde, le temps que l'état des salles soit relu. Les gestes relisent toujours l'état réel.

# LF-TABLES-UX — Tables V2, raccordé en brouillon, drapeaux OFF (27/12/2026)

Base DEV `dbda9a8`, mise à jour avec `1535b1d` (#400 et #412). Reprend les maquettes V2 validées (#410, `3fdacbf`). **Raccordé à l'écran Tables du Responsable (lecture seule) et au poste employé. Les deux drapeaux sont OFF.** Aucune RPC, migration, permission ni règle n'est ajoutée.

## 1. Fichiers

| Fichier | Rôle |
|---|---|
| `ui/tables-v2/tables-access.mjs` | Droits projetés par le serveur : Responsable ou employé PIN |
| `ui/tables-v2/tables-sources.mjs` | Lectures existantes vers un instantané commun, capacités |
| `ui/tables-v2/tables-model.mjs` | États, fusions, tri, filtres, arrivées |
| `ui/tables-v2/tables-view.mjs`, `tables-badges.mjs`, `tables-icons.mjs`, `tables-v2.css` | Écran, repères, icônes Lucide |
| `ui/tables-v2/tables-mount.mjs` | Drapeau, montage, session, repli |
| `ui/tables-v2/tables-entry.mjs`, `tables-connect.mjs` | Drapeau et raccord à `v3-connected.html` |
| `ui/tables-v2/tables-station.mjs` | Raccord au poste employé |
| `tests/rm-tables-v2.test.cjs` | 17 tests, inclus dans `npm test` |
| `tests/browser/rm-tables-v2.cjs`, `-connect.cjs`, `-station.cjs` | Composant, vraie page Responsable, vrai poste employé |

Fichiers partagés modifiés : `v3-connected.html` (balise et script), `sw.js` (versions exactes), `package.json` (tests), `employee-station.html` (balise, version), `ui/employee/rm-employee-station.mjs` (ouverture, fermeture, gestes), `scripts/build-rm366-station.cjs` et son test (12 fichiers de plus dans le paquet du poste). `app-release.json` est inchangé : rien n'est publié.

## 2. Règles

- **États** : `tableStatus()` et `serviceIndicators()` du Coup de feu. Une réservation à plus de 15 min laisse la table « Libre jusqu'à », comme dans Live Floor. Une table dépassée reste occupée.
- **Filtres** : chaque carte est dans un seul filtre. Toutes = Libres + Attendus + Présents + À vérifier + salles en réserve ou fermées. Une fusion compte une fois.
- **Tri** : numéro (1, 2, 10), à traiter d'abord, nombre de places.
- **Recherche** : `findServiceRecords()`, dans toutes les salles.
- **Actions** : aucune côté Responsable, voir le lot 3. Ni « Arrivé », ni libération, ni déplacement, ni « 15 min de plus ».

### État des salles : échec fermé
La projection des salles (#384) doit être activée, complète et du même instantané. Absente, désactivée, en retard ou périmée :
- aucune table n'est annoncée « Libre » : « État à vérifier », avec un avertissement en haut ;
- les clients installés, attendus et en retard restent visibles, comme « Vérifier le départ » ;
- ni passage, ni « Je l'accompagne », ni « Installer ». Le poste employé relit cet état au clic. L'interface actuelle garde ses gestes.

Projection attestée : ouverte, en réserve et fermée restent distinctes. Une table promise plus tard dans une salle en réserve ou fermée n'est plus annoncée « Libre ». Un client déjà promis dans une telle salle peut toujours être accompagné, comme le permet le contrat existant.

### Capacités

| Valeur | Source |
|---|---|
| Places physiques, salles ouvertes | Serveur, par `RestoArrivalBasis` (`rm384_room_states_v1`) |
| Places libres, réservables | `calculateServiceRoomCapacity` (#384) |

Les deux dernières ne s'affichent que si le total ouvert du moteur est celui du serveur. Sinon : « À vérifier ». Aucune valeur n'est obtenue par soustraction dans l'écran.

### Droits

| Cas | Affichage |
|---|---|
| Rangs désactivés (`all`, `rank: null`) | Tout le service, seulement si le serveur l'autorise |
| Rangs activés (`mine`) | Rang projeté, qui est le rang de renfort pendant un renfort |
| PIN valide, aucun périmètre | Écran non monté : l'interface actuelle du poste reste en place |
| Politique 1 absente, contrat inconnu ou contradictoire | Écran non monté |
| Fraîcheur perdue (poste employé) | Les données client quittent la page en 1 s au plus, fiche comprise |
| Service, rang, renfort, un droit ou la session change | Vue vidée et fiche fermée (`employeeWorkScopeKey` de #412) |
| Autre employé, périmètre retiré, verrouillage | Écran détruit, interface actuelle rendue |
| Réception | Jamais montée |

- **Allergies** : exigent `can.allergies === true`. Sinon la note n'est pas décodée et n'atteint pas le DOM. L'employé est averti que les allergies ne s'affichent pas.
- **Mentions** : seulement depuis `guestMentions` (#393).
- **« Je l'accompagne »** (#405) : seulement si attesté et frais. La projection actuelle ne donne pas de prénom : on lit « Un autre poste accompagne ». Le port `firstNameOf` attend un champ serveur autorisé.

## 3. Raccord

### Lot 1 — Responsable, lecture seule : raccordé
- Balise `restomanager-tables-v2`, livrée à `off`, canal DEV seulement. OFF : un seul petit fichier est lu, rien ne change.
- ON : l'écran remplace les indicateurs, l'occupation, les tables et les prochaines arrivées. Ces blocs restent dans la page, masqués et à jour.
- **« Agir sur une table »** rend l'ancien écran et ses actions jusqu'à la prochaine visite.
- L'ancien écran revient aussi si un guide est ouvert, si le compte change, si un fichier est illisible ou avec `?tables=historique`.

### Lot 2 — Poste employé : raccordé
- Balise `rm-employee-tables-v2`, livrée à `off`. ON : bouton « Ouvrir les tables », visible seulement avec la politique 1 et un périmètre attesté.
- `generation` est un identifiant opaque créé à chaque ouverture de session. Il est obligatoire et sans lien avec le jeton. La même personne qui revient retrouve un écran vide.
- L'écran est détruit avec le plan Live Floor, avant le remplacement de la racine : verrouillage, autre utilisateur, hors ligne, onglet masqué, droit, rang, renfort ou service changé.
- Donnée de plus de 5 s : clients retirés, même sans réponse du réseau.

### Lot 3 — Actions
| Poste | État |
|---|---|
| Employé : « Je l'accompagne », « Installer », « Vérifier le départ » | Raccordées aux gestes existants du poste. Relecture du serveur et du droit au clic, puis contrôle serveur de l'action. L'installation et le départ se confirment dans le panneau actuel |
| Employé : passage, changement de durée | Non raccordés |
| Responsable : toutes | Neutralisées. Le compte partagé ne permet pas de savoir qui accompagne ; il faut d'abord décider qui peut agir depuis cet écran |

Aucune libération automatique. Le serveur n'envoie pas de prénom : on lit « Un autre poste accompagne ».

### Rapprochement avec #413
Essai de fusion jetable avec `16f995c` : un seul conflit, la ligne `CACHE` de `sw.js`. `npm test` et les deux vraies pages passent une fois la ligne résolue. Refait avec `2bdbcb2` : même conflit unique. Les deux drapeaux activés ensemble : « Ajouter un client » 38 sur 38, Tables 19 sur 19.

1. Fusionner #413 d'abord, puis mettre #414 à jour avec DEV.
2. `sw.js` : garder les deux marqueurs, dans l'ordre `-rmsec0304b-rmac3-rmtv1-`, et les deux listes de fichiers.
3. `v3-connected.html`, `package.json`, `docs/RELEASE_TRACKER.md` : fusion automatique, garder les deux ajouts.
4. `app-release.json` : une entrée par activation, au moment de la publication seulement.
5. Relancer la CI, puis activer un seul drapeau à la fois : Responsable, puis poste employé.

### Retour arrière
Remettre la balise à `off` : aucune donnée à défaire. Lot complet : annuler la fusion.

## 4. Tests, données fictives

- `npm test` : 882 tests, 880 réussis, 0 échec, 2 ignorés (déjà ignorés sans ce lot). Syntaxe : 493 fichiers, 0 erreur.
- **Vraie page Responsable : 19 sur 19.** OFF, projection en retard, en erreur puis rétablie, mêmes chiffres que l'ancien écran, salles et capacités, retour aux actions, deux établissements, compte retiré, réseau perdu, guide, fichiers illisibles, quatre formats en clair et sombre, plein écran, avec et sans mouvements réduits.
- **Vrai poste employé : 18 sur 18.** Adresse actuelle du poste, projection absente, périmée, perdue au clic puis rétablie, trois états de salle. Deux employés, même personne reconnectée, réponse tardive, rang, renfort, rangs OFF, allergies, salle en réserve, réseau perdu ou lent, double appui, client pris ailleurs, droit retiré au clic.
- Composant : 17 sur 17. Reprise #405 et Live Floor : réussis, sans changement.
- Avec l'ancien modèle, les cinq nouveaux tests d'état des salles échouent.
- Sans la fermeture, sans la limite de 5 s ou sans la relecture au clic, le test correspondant échoue.
- Le navigateur de test ne peut joindre aucun serveur distant.

| Responsable | Poste employé |
|---|---|
| ![](RM-UI-PILOT_TABLES-V2_assets/raccord-responsable-pc.jpg) | ![](RM-UI-PILOT_TABLES-V2_assets/raccord-poste-tablette.jpg) |

## 5. Limites

- Aucun essai avec Supabase, sur un appareil réel, dans Safari ou Firefox, ni avec un lecteur d'écran.
- **Salles sur le poste natif** : `livefloor-employee-dev.onrender.com` ne figure pas dans les adresses qui activent la projection des salles (`placement-scope.mjs`). **Bloquant :** le nouvel écran y affiche donc « État à vérifier » pour toutes les salles. Montrer les trois états demande une autorisation distincte de cette adresse et une recette du contrat #384. La liste n'est pas modifiée ici ; le drapeau du poste reste OFF. L'interface actuelle ne signale toujours pas l'état des salles sur cette adresse.
- Responsable hors ligne : les données restent consultables avec un avertissement, comme aujourd'hui. Le poste employé les efface.
- « Suivi des arrivées » reste sous le nouvel écran, inchangé.

![Salles non attestées, téléphone](RM-UI-PILOT_TABLES-V2_assets/poste-salles-a-verifier.jpg)

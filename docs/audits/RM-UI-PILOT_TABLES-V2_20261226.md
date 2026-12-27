# RM-UI-PILOT-PARALLELE — Tables V2, prêt à raccorder (26/12/2026)

Base DEV `dbda9a8`, mise à jour avec `1535b1d` (#400 et #412). Reprend les maquettes V2 validées (#410, `3fdacbf`). **Non raccordé, drapeau OFF, lecture seule.** Aucun fichier partagé n'est modifié, aucune RPC ni migration n'est ajoutée.

## 1. Fichiers

| Fichier | Rôle |
|---|---|
| `ui/tables-v2/tables-access.mjs` | Droits projetés par le serveur : Responsable ou employé PIN |
| `ui/tables-v2/tables-sources.mjs` | Lectures existantes vers un instantané commun, capacités |
| `ui/tables-v2/tables-model.mjs` | États, fusions, tri, filtres, arrivées |
| `ui/tables-v2/tables-view.mjs`, `tables-badges.mjs`, `tables-icons.mjs`, `tables-v2.css` | Écran, repères, icônes Lucide |
| `ui/tables-v2/tables-mount.mjs` | Drapeau, montage, session, repli |
| `tests/rm-tables-v2.test.cjs` | 14 tests, inclus dans `npm test` |
| `tests/browser/rm-tables-v2.cjs` | Composant seul, puis vraie page |

## 2. Règles

- **États** : `tableStatus()` et `serviceIndicators()` du Coup de feu. Une réservation à plus de 15 min laisse la table « Libre jusqu'à », comme dans Live Floor. Une table dépassée reste occupée.
- **Filtres** : chaque carte est dans un seul filtre. Toutes = Libres + Attendus + Présents + À vérifier + salles non ouvertes. Une fusion compte une fois.
- **Tri** : numéro (1, 2, 10), à traiter d'abord, nombre de places.
- **Recherche** : `findServiceRecords()`, dans toutes les salles.
- **Actions** : aucune en présentation Responsable. Le port `actions` existe, mais reste vide. Ni « Arrivé », ni libération, ni déplacement, ni « 15 min de plus ».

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

## 3. Raccord, réservé à Alfred

```js
const m = await import('./ui/tables-v2/tables-mount.mjs?v=rmtv1'), box = document.getElementById('tables');
const screen = m.mountManagerTables(window, {
  enabled: m.tablesV2Enabled(window, { approved: true }), // sans approved : null, rien ne change
  container: box, legacy: [...box.children], plan: () => TableStore.get(),
});
```

1. Charger `ui/tokens.css`, puis `ui/tables-v2/tables-v2.css`. Ajouter les fichiers au cache de `sw.js` et le script navigateur à `package.json`.
2. Pour avoir les tables dès le premier écran, passer aussi les blocs placés au-dessus (indicateurs, occupation) dans `legacy`. Dans cet exemple, ils restent au-dessus.
3. Poste employé : `mountEmployeeTables(window, { enabled, container, legacy, session, decodeDetails: decodeBookingDetails, events })`. #412 est livrée : les salles s'affichent aussi avec les rangs désactivés. `session()` peut fournir `generation`, une valeur opaque qui change à chaque nouvelle session.
4. Poste employé : appeler `destroy()` avant tout remplacement de la racine (`paint()` de #412). Garder ce branchement OFF jusqu'à la recette authentifiée de #412.
5. Actions : brancher les gestes existants par `actions` après les recettes #405 et #412. L'hôte relit le serveur et la permission du rang ou du renfort au moment du clic.

**Repli** : `?tables=historique`, `screen.fallback()`, échec du montage ou changement de compte.

## 4. Tests

- `npm test` : 879 tests, 877 réussis, 0 échec, 2 ignorés (déjà ignorés sans ce lot). Syntaxe : 469 fichiers, 0 erreur.
- `node tests/browser/rm-tables-v2.cjs` : 17 sur 17. Téléphone, tablette et PC, portrait et paysage, plein écran, clair et sombre, avec et sans mouvements réduits. Vérifie débordements, cibles d'au moins 44 px, contrastes, clavier, droits et vraie page `v3-connected.html` avec un serveur fictif.
- L'audit visuel et le test des allergies échouent bien quand on injecte un défaut.
- Mêmes tests réussis après fusion locale jetable avec #412 (`08fa235`).

| Téléphone sombre | Employé, rang B |
|---|---|
| ![](RM-UI-PILOT_TABLES-V2_assets/responsable-telephone-sombre.jpg) | ![](RM-UI-PILOT_TABLES-V2_assets/employe-rang-tablette.jpg) |

![Responsable](RM-UI-PILOT_TABLES-V2_assets/responsable-pc-clair.jpg)

## 5. Risques et limites

- Compte Responsable hors ligne : les données restent consultables avec un avertissement, comme dans l'écran actuel. Seul le poste employé les efface.
- Jamais essayé avec Supabase, sur un appareil réel, dans Safari ou Firefox, ni avec un lecteur d'écran.
- Places libres et réservables : prouvées en test unitaire, pas dans la vraie page, où elles affichent « À vérifier » faute de projection des salles.
- « Suivi des arrivées », statistiques et sélecteur Tables / Live Floor / Coup de feu de la maquette ne sont pas repris : ils appartiennent à la page partagée.
- `docs/RELEASE_TRACKER.md` est réservé par la mission : son entrée reste à ajouter.

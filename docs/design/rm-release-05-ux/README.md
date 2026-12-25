# RM-RELEASE-05 — Live Floor : arrivées sans table définitive (maquette)

Mission `RM-RELEASE-05-UX-MOCKUP` · base DEV `feature/v3-supabase-full-clone` LF19 (`985fb4b`) · tickets #266 (vision RM-OPS-02) et #258 (tableau de livraison) · compte rendu dans #247.

**Exploration UX uniquement.** Aucun fichier applicatif, moteur, SQL, cache, test partagé ou configuration n'est modifié. Données entièrement fictives, aucun accès réseau, aucune autorisation réelle simulée (pas de PIN, pas de contrat serveur).

## Fichiers

| Fichier | Contenu |
| --- | --- |
| `live-floor-arrivees-prototype.html` | Prototype unique, autonome et interactif. S'ouvre directement dans un navigateur. |
| `captures/01…16.png` | Parcours et cas limites : tablette paysage (01–08), téléphone (09–11), ordinateur (12), passage sans réservation (13–16). |
| `parcours-playwright.cjs` | Preuve de parcours rejouable (43 vérifications et régénération des captures) : `node docs/design/rm-release-05-ux/parcours-playwright.cjs`. |

La barre « Commandes de la maquette » (bordure pointillée, hors produit) change le support, le thème, le poste et le cas. Paramètres d'URL équivalents : `?device=tablet|phone|pc&theme=light|dark&role=server|manager|host|reception&scenario=normal|taken|none`.

## Parcours principal (tablette paysage, prioritaire)

1. **Mon rang / Tout.** Un·e serveur·se ouvre sur *Mon rang* : les tables des autres rangs sont estompées et les arrivées sans proposition dans son rang sont regroupées sous un lien « 1 autre arrivée hors de votre rang · voir Tout ». Responsable, Accueil restaurant et Réception n'ont pas de rang : *Tout le service* seulement.
2. **Arrivées.** Réservations existantes au statut « Confirmée · table à attribuer », avec l'état *Arrivé · non installé* ou *Attendu*, l'origine (Hôtel · Ch. / Extérieur), les allergies et les notes.
3. **Je l'accompagne.** Le client est réservé à ce poste (« Léa l'accompagne · les autres postes le voient »). Les **deux propositions** sont numérotées 1 et 2 sur le plan et dans le volet. La proposition 1 est présélectionnée.
4. **Changer avant Installer.** Le client peut changer d'avis : toucher la proposition 2, ou « Autre table sur le plan » puis une table libre compatible. Une table occupée ou incompatible est refusée. Le bouton principal nomme toujours la table (« Installer à T14 ») et reste visible en bas du volet.
5. **Retour au plan.** Après Installer, le volet revient aux Arrivées, le plan garde son cadrage, la table passe « installée » avec une pulsation brève (aucune avec `prefers-reduced-motion`). Un bandeau propose **Annuler** pendant 7 s.

## Passage sans réservation

Bouton **« Passage sans réservation »** en tête des Arrivées (raccourci `P`), pour les postes qui peuvent installer uniquement :

1. **Combien de personnes ?** 1 à 8+ (gros boutons, 2 par défaut), **Extérieur / Client hôtel** (chambre facultative), nom facultatif.
2. Le volet annonce tout de suite si une table est libre (« 3 tables libres maintenant · T7 et T9 proposées, sans toucher aux réservations prévues »).
3. **Je l'accompagne** → même parcours que pour une réservation : deux propositions, changement possible, **Installer à T…**, retour au plan.
4. **Rien n'est enregistré avant Installer.** « Modifier le passage » revient au formulaire, déjà rempli, sans rien créer.
5. **Pas de table** (ex. 7 ou 8+ pers.) : prochaine possibilité indicative, puis **Ajouter en attente**. Le passage apparaît en tête des Arrivées (« En attente · pas de table », « Passage · sans réservation »).

Seules les tables **libres maintenant** sont proposées : une table « prévue » pour une réservation n'est jamais donnée à un passage. La Réception hôtel n'a pas ce bouton.

## Cas couverts

| Cas | Comportement maquetté |
| --- | --- |
| **Table prise entre deux postes** | Au moment d'installer, T9 vient d'être prise par « Accueil · tablette 2 ». Message : « Rien n'a été modifié pour Famille Exemple », T9 apparaît en pointillés rouges, les propositions sont recalculées (T14, T7). Aucune installation automatique sur la suivante : le poste confirme avec le client. |
| **Client déjà accompagné** | « Hugo l'accompagne · Accueil · tablette 2 » remplace le bouton : un seul poste accompagne un client. |
| **Aucun choix** | Groupe Fictif (8 pers.) : « Aucune table compatible libre », prochaine possibilité *indicative*, « Garder en attente » ou « Prévenir le responsable ». Aucun bouton Installer, aucune installation forcée. |
| **Accueil restaurant vs Réception hôtel** | L'Accueil restaurant accompagne et installe. La Réception hôtel est en **Consultation** (cadenas, bandeau explicatif) : elle voit arrivées et plan mais n'a aucun bouton d'action, et toucher une table ne déclenche rien. |

## Supports, thèmes, clavier

- **Tablette paysage (1180 × 820)** : rail, plan, volet Arrivées de 340 px.
- **Téléphone (390 × 844)** : plan en haut, feuille Arrivées en bas (réduite à une barre en consultation, ouverte pendant l'accompagnement) ; bascule Mon rang / Tout pleine largeur. Pas de défilement horizontal à 390 px.
- **Ordinateur (1440 × 900)** : volet épinglé de 380 px, légende des statuts visible.
- **Thèmes clair et sombre** : couleurs du Live Floor LF19 (`light-dark()` de `rm-livefloor.js`) ; page autour sur les jetons `--rmds-*`.
- **Clavier** : `Tab` parcourt barre, plan et volet ; `A` va aux Arrivées ; `P` ouvre un passage ; `↑ ↓` dans la liste et entre propositions (groupe radio) ; `1` / `2` choisissent une proposition ; `Entrée` / `Espace` sur une table du plan la choisit ; `Échap` annule l'accompagnement et rend le focus au bouton d'origine. Après installation, le focus va à la table installée. Annonces `aria-live` à chaque étape.

## Choix UX

- **Une seule action principale par écran**, nommée par la table (« Installer à T9 »), à 52 px.
- **Pas de confirmation supplémentaire** après Installer : le geste est déjà délibéré (choix + bouton nommé) et *Annuler* reste disponible. À arbitrer avec la confirmation Coup de feu existante.
- **« Je l'accompagne » réserve le client, pas la table** : les propositions restent révisables jusqu'à l'installation (« arrivé » ≠ « installé », #266).
- **Le conflit ne bascule jamais en silence** vers une autre table : il explique, montre la table prise et recalcule.
- **Libellés existants repris** : Arrivées, Installer, Mon rang, Consultation · Réception, Rang de…

## Limites et points à confirmer

- **Rien n'est réel** : pas de moteur de placement (propositions codées en dur), pas de Realtime, pas de verrou serveur. Le verrou « X l'accompagne », la détection de conflit et la prochaine possibilité sont des **hypothèses d'interface** à valider avec RM-OPS-02.1/02.2 (contrat serveur hors mission).
- PIN ou changement d'utilisateur non représentés (hors mission).
- Le plan de téléphone est petit (cadrage fixe) ; le zoom et le déplacement LF19 ne sont pas reproduits.
- « Mon rang » se base sur les tables proposées pour filtrer les arrivées : règle à confirmer (une arrivée n'a pas encore de rang).
- Passage : la durée de repas présumée (pour savoir si une table prévue plus tard peut quand même servir) n'est pas modélisée ; la maquette exclut simplement toute table prévue.
- Durée de l'annulation (7 s) et raccourcis clavier (`A`, `1`, `2`) : propositions, à vérifier contre les raccourcis existants.
- `docs/RELEASE_TRACKER.md` n'est pas mis à jour : la mission limite les écritures à ce dossier.

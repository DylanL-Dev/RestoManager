# RM-RECEPTION-UX — Espace Réception hôtel (maquette)

Ticket #360. Maquette interactive **autonome**, DEV uniquement, données **100 % fictives**. Aucun raccordement Auth, SQL ou moteur, aucun appel réseau (`connect-src 'none'`), aucun stockage navigateur. Tout est dans ce dossier ; aucun fichier applicatif, jeton commun, moteur, workflow, `sw.js` ni registre n’est modifié.

## Ouvrir

Depuis la racine du dépôt : `npx http-server -c-1 .` (ou tout serveur statique), puis `/docs/design/rm-reception-ux/index.html`.
La maquette lit **sans les modifier** `ui/tokens.css` (Design System), `ui/employee/rm-employee-ui.css` (composants employés #350 : profils, avatar, pavé PIN, puces, alertes) et `lucide-local.js` (icônes Lucide).

Le bandeau en pointillés **« Commandes de la maquette »** est hors produit : gabarit PC / tablette / téléphone, thème système / clair / sombre, coupure réseau, notification du restaurant, refus d’accès simulés, réinitialisation. **PIN fictif : 2580.**

## Parcours proposé

1. **Ouverture du poste, reprise de #359 sans changement** : « Qui prend le service ? », onglets *Restaurant · Réception · Administration* (Réception présélectionnée sur un poste Réception), profils Réception de *Gestion › Équipe*, PIN à 4 chiffres (pavé + clavier, essais restants, verrouillage au 3ᵉ échec), barre de session avec **Verrouiller** (`Alt+V`) et **Changer d’utilisateur**. Les espaces Restaurant et Administration renvoient à la maquette #359 (non reproduits ici, rien n’est modifié dans son dossier).
2. **Navigation Réception à quatre entrées** : *Réservations* (suivi), *Nouvelle réservation* (`Alt+N`), *Disponibilités*, *Notifications* (badge du nombre de non lues). Colonne latérale sur PC, barre horizontale sur tablette, barre basse aux libellés courts sur téléphone (*Suivi, Nouvelle, Places, Alertes*).
3. **Suivi** : réservations restaurant des clients de l’hôtel groupées par service et par jour, filtre *Aujourd’hui / Demain / À venir*, recherche par nom ou chambre, statuts *Confirmée, Arrivée au restaurant, Heure modifiée par le restaurant, Annulée*. Actions : **Modifier**, **Prévenir le restaurant** (motif + message), **Annuler** (dialogue de confirmation, `Échap` pour garder).
4. **Création / modification** : nom, chambre, couverts (1 à 12, au-delà groupe à traiter avec le restaurant), jour, service, créneau de 15 min avec places restantes **en couverts**. Bouton « Vérifier et réserver » : vérification serveur simulée, puis confirmation, notification et mise en évidence dans le suivi.
5. **Alternatives si le créneau est indisponible**, dans deux cas :
   - créneau déjà *Complet*, *Trop peu de places* ou *Momentanément bloqué* au moment du choix ;
   - créneau affiché disponible mais **complété depuis un autre poste** au moment de confirmer (cas 20:00 ce soir).
   Jusqu’à trois créneaux du même service, les plus proches, puis la même heure un jour suivant ; jamais un créneau passé (règle de `allowedAlternative`). Un clic sélectionne l’alternative en conservant la saisie.
6. **Conflit de chambre** : une chambre qui a déjà une réservation sur le même service est signalée avec la réservation existante, pour la modifier au lieu d’en créer une seconde.
7. **Disponibilités** : par jour et pour N couverts, jauge des couverts réservés par créneau, places restantes et raccourci **Réserver** vers le formulaire pré-rempli.
8. **Notifications essentielles uniquement** : confirmations, annulations, changement d’heure décidé par le restaurant (la réservation passe en *Heure modifiée par le restaurant*), arrivée du client au restaurant, saturation d’un service. Ouvrir la liste efface le badge.
9. **Hors connexion** : bandeau avec dernière synchronisation, consultation seule ; création, modification, annulation et « Prévenir le restaurant » désactivées ; disponibilités marquées *À revérifier* ; PIN non vérifiable ; reprise automatique au retour du réseau.
10. **Refus d’accès** (écran dédié, code de refus, « Décision du serveur ») :
    - `REFUS-ROLE` : un profil Serveur ouvre un lien direct vers la Réception ; session fermée ;
    - `REFUS-ETABLISSEMENT` : lien vers une réservation d’un autre établissement ; rien n’en est affiché ;
    - `REFUS-TABLES` : une action de table (installer, libérer, déplacer, regrouper) appelée depuis la Réception ;
    - `REFUS-DROITS-RETIRES` : droits retirés par un responsable pendant la session ; la prochaine action est refusée, non enregistrée, et la session est fermée.

**Exclus de l’espace Réception** : Live Floor, Coup de feu, rangs, tables, fusions et détails techniques. Les preuves vérifient l’absence de ce vocabulaire sur chaque écran Réception (seul l’écran de refus `REFUS-TABLES` nomme les tables pour expliquer le refus). Les fonctions Restaurant ne sont pas touchées.

## Ce qui est simulé ici et ce qui doit être raccordé côté serveur (#355)

| Comportement | Dans cette maquette | À raccorder ensuite (socle unique #355 + moteur existant) |
| --- | --- | --- |
| PIN, essais, verrouillage du profil | comparés en JavaScript au PIN fictif 2580 | vérification, limitation d’essais, verrouillage et journal **côté serveur** (contrat #351/#355) |
| Session Réception, `Verrouiller`, `Changer d’utilisateur` | état en mémoire | session employé distincte et révocable du socle #355 |
| Droits Réception (rôle, établissement) | refus déclenchés depuis les commandes de la maquette | contrôle **à chaque appel** côté serveur, y compris accès directs aux fonctions ; rôle Réception autorisé, établissement associé au poste |
| Aucune action de table en Réception | boutons absents + écran `REFUS-TABLES` | refus serveur des fonctions de service sur les tables pour le rôle Réception ; masquer un bouton n’est pas un contrôle |
| Disponibilités et places restantes | tableau fictif de couverts par créneau | moteur de réservation et de disponibilité existant (`booking-availability.js`, `reservation-engine.js`…), **sans dupliquer ni modifier ses règles** ; la maquette ne fait qu’en traduire les états |
| Vérification au moment de confirmer, créneau complété ailleurs | délai de 0,7 s puis résultat scénarisé | transaction serveur qui revérifie la capacité et renvoie les alternatives |
| Alternatives | calcul local (même service le plus proche, puis jour suivant, jamais passé) | proposées à partir du moteur existant ; ordre de présentation à valider |
| Conflit de chambre | même chambre + même service | règle `room_conflict` existante du moteur |
| Notifications | liste en mémoire, bouton « Recevoir une notification » | flux serveur filtré pour le rôle Réception et l’établissement (aucune donnée de salle) |
| Hors connexion | interrupteur de la maquette | détection réseau réelle ; aucune écriture en file d’attente locale |

Correspondance des états du moteur (`booking-availability.js`) vers le vocabulaire Réception, sans mention des tables : `available` → *Disponible / Dernières places* ; `fully_booked` et `incompatible_capacity` → *Complet / Trop peu de places* ; `temporary_hold` → *Momentanément bloqué* ; `room_conflict` → message de chambre ; `offline` → *À revérifier* ; `out_of_service` → créneau non proposé.

## Preuves de parcours

`PW_CHROMIUM=/opt/pw-browsers/chromium node docs/design/rm-reception-ux/preuves-parcours.cjs` (après `npm ci` pour axe-core). Résultat détaillé : [`preuves-resultats.json`](preuves-resultats.json). Captures fictives : [`captures/`](captures/), préfixe `pc|tablette|telephone` × `clair|sombre`.

Dernière exécution (Chromium 1440×900, 834×1112 tactile, 390×844 tactile, clair et sombre) : **409/409 vérifications réussies**.

| Parcours | Captures |
| --- | --- |
| Ouverture du poste #359, onglet Réception, flèches | `*-01-ouverture-reception` |
| PIN erroné puis correct, focus sur le titre | (vérifications) |
| Suivi, recherche par chambre | `*-02-suivi` |
| `Alt+N`, créneau complet → alternatives, flèches sur les créneaux | `*-03-alternatives-complet` |
| Créneau complété ailleurs à la confirmation → alternatives → création | `*-04-alternatives-apres-verification`, `*-05-creation-confirmee` |
| Conflit de chambre, focus sur le champ | (vérifications) |
| Disponibilités, « Réserver » pré-remplit le créneau | `*-06-disponibilites` |
| Notification du restaurant (heure modifiée), badge effacé à l’ouverture | `*-07-notifications` |
| Annulation : dialogue modal, `Échap` rend le focus, confirmation | `*-08-annulation` |
| Hors connexion : bandeau, écritures coupées, *À revérifier* | `*-09-hors-connexion` |
| `Alt+V` puis reprise par PIN | (vérifications) |
| Refus : action de table, autre établissement, droits retirés, profil Serveur | `*-10`, `*-11`, `*-12` |

Vérifié aussi à chaque gabarit et thème : pas de défilement horizontal, cibles tactiles ≥ 44 px, navigation basse pleine largeur sur téléphone, axe-core sans violation grave ou critique, absence de vocabulaire tables / rangs / fusions / Live Floor / Coup de feu, aucune erreur JavaScript, aucun `localStorage`/`sessionStorage`, aucune requête hors du serveur local.

## Limites

- **Maquette** : tous les contrôles listés ci-dessus sont simulés dans le navigateur. Rien n’est raccordé au moteur ni au socle #355 ; le raccordement, les refus serveur, l’isolation des établissements et l’absence de régression Restaurant restent à vérifier lors de l’étape suivante du ticket #360.
- Capacité par créneau, nombre et ordre des alternatives, plafond de 12 couverts, durée de verrouillage (30 s) : propositions à valider.
- Sur tablette et téléphone, le libellé visible de la navigation est court (*Places*, *Alertes*) alors que le nom accessible reste long (*Disponibilités*, *Notifications*) : à harmoniser si l’on vise strictement le critère WCAG 2.5.3.
- Non vérifié : appareils réels (Safari iPadOS, Android), lecteur d’écran, contrat serveur définitif.
- La maquette nécessite les trois fichiers communs listés plus haut ; copiée hors du dépôt, elle perd styles et icônes.
- `docs/RELEASE_TRACKER.md` n’est pas mis à jour : la mission limite l’écriture à `docs/design/rm-reception-ux/` (écart avec AGENTS.md §7 à arbitrer, comme pour #359).

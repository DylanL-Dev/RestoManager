# RM-RECEPTION-UX-FINAL-SUITE — rapport (22/12/2026)

Mission P0, suite du ticket #360 (qui reste ouvert). Base DEV `feature/v3-supabase-full-clone` `5df2f3a` (#391 publié). Branche `claude/rm-reception-ux-final-suite`, PR brouillon vers DEV. Aucune fusion, aucun déploiement, aucune migration appliquée, aucun accès à des données réelles.

## 1. Jauges « Places libres sur tables ouvertes » (contrat #384)

- `ui/reception/capacity-gateway.mjs` consomme `rm384_reception_slot_capacity_v1(p_starts)` (candidat #384 `825bbc7`, Alfred) par lots de 8 instants. Seuls des instants sont transmis : ni couverts, ni chambre.
- Une jauge n'apparaît que pour `status: 'known'` avec `0 ≤ freeSeats ≤ openSeats` (entiers), le même instant que demandé et `observedAt` frais (≤ 2 min, pas dans le futur). `unknown`, `unavailable`, une forme invalide, une valeur périmée, une erreur réseau ou l'absence de connexion donnent « Places à revérifier », sans chiffre ni jauge.
- RPC absente (`PGRST202`/`42883`) ou refusée (`42501`) : contrat inactif, plus aucun appel, aucune jauge ni légende. La Réception reste celle de #391.
- La capacité physique est lue **par jour**. Changer le nombre de couverts ne déclenche aucune nouvelle lecture et ne modifie pas les jauges : seuls les verdicts `reception_availability_v1` (compatibilité du groupe ou de la chambre, alternatives) sont revérifiés.
- Animation fidèle à `37650fe` : remplissage de gauche à droite en 720 ms (`cubic-bezier(.22, 1, .36, 1)`), 35 ms de décalage par ligne sur l'ensemble des services, rejoué à l'arrivée dans Disponibilités et à chaque changement de jour. Les mises à jour se font sur place : les valeurs glissent en 320 ms sans rejouer le remplissage. Avec `prefers-reduced-motion: reduce`, ni animation ni transition.
- Les réponses obsolètes sont ignorées (jeton de version + jour courant + espace actif) : changements de jour rapides, réponse lente arrivée après une plus récente, espace quitté, passage hors connexion.
- **Pas d'affichage dans le produit avant le raccord** (décision Dylan, #360) : `RM384_CAPACITY_RACCORD = false` dans `ui/reception/connected.mjs`. Le raccord #384 (Alfred) passera cette constante à `true` une fois la RPC validée et autorisée sur DEV.

## 2. Mentions VIP, habitué et occasions (allergies distinctes)

Proposition privée `supabase/proposals/rm-reception-ux-final/guest-mentions-private-v1.PROPOSAL.sql`, toujours **non appliquée** :

- **Révision ABA corrigée** : un effacement laisse une pierre tombale (`mentions null`, révision + 1). La révision ne revient jamais à 0 : un poste resté sur une lecture antérieure à la suppression est refusé (`RM001`). Effacer une réservation qui n'a jamais eu de mention n'écrit rien.
- **Aucun accès historique** : lecture et écriture limitées aux réservations terminées depuis moins de 24 h. La lecture se fait par identifiants autorisés (200 au plus), jamais par parcours libre.
- **Droits** : profil `staff_profiles` actif du même établissement uniquement. La Réception n'a accès qu'aux clients hôtel et n'écrit qu'avant l'installation. Le Restaurant (`fb_admin`) accède à tout son établissement, jusqu'à l'installation comprise. `anon`, les comptes sans profil ou inactifs et les autres établissements sont refusés. La table est dans le schéma `private`, avec RLS, sans droit direct et hors Realtime.
- **Synchronisation entre postes** : chaque écriture incrémente le compteur existant `public.restaurant_service_changes` (révision seule, aucun contenu). Les postes rechargent alors l'instantané autorisé (abonnement existant, reconnexion comprise) et relisent les mentions par RPC. Côté Réception, la relecture se fait au chargement, à chaque actualisation, au retour du réseau et au retour sur l'onglet.
- **Projection Restaurant / Live Floor / Coup de feu** : `service-sync.js` lit `guest_mentions_read_v1` **dans la même barrière de révision** que l'instantané et ajoute `guest_mentions` aux seules réservations renvoyées par le serveur. Les badges existants (`lf-guest-mentions*`, icônes Lucide Crown/Star/Cake/Heart/PartyPopper) s'affichent alors dans Live Floor (`rm-livefloor-data.mjs`) et dans Coup de feu (`service-v3-express.mjs`) sans autre changement. Sans contrat actif ou en cas d'échec, aucun champ n'est ajouté et aucune mention n'apparaît.
- **Repli sûr** : `ROLLBACK.sql` retire seulement les RPC ; la table privée et les mentions sont conservées. Une ré-application les retrouve (`create table if not exists`). Aucune purge n'est fournie : elle demanderait une autorisation précise.
- **Commandes sans contrat actif** : elles restent désactivées, sans succès simulé (inchangé depuis #391).
- **Logs** : aucune journalisation de mentions ajoutée. Les messages d'erreur SQL ne contiennent aucune donnée client.

## 3. Tests (résultats réels, fixtures fictives, aucune base hébergée)

| Suite | Résultat |
| --- | --- |
| `npm run test:syntax` | 404 fichiers, 0 échec |
| `npm test` | **666/666** (dont 7 nouveaux dans `tests/rm-reception-ux-final-suite.test.cjs`) |
| `tests/postgres/rm-reception-ux-final.cjs --local` (PostgreSQL 16 jetable, socket Unix) | **10/10** : droits positifs et négatifs, Réception hôtel, statut avant installation, forme stricte, Realtime/cascade, repli sûr et ré-application, **ABA suppression/recréation**, **conflit concurrent réel (2 sessions)**, **signal de révision sans contenu**, **aucun accès historique** |
| `tests/browser/rm-reception-capacity.cjs` (nouveau) | **13/13** : 5 formats (téléphone portrait 390×844 et paysage 844×390, tablette portrait 834×1194 et paysage 1194×834, PC 1440×900) en clair et sombre (720 ms, délais 0/35/70… ms, libellé, valeurs, `unknown` sans jauge, débordement, clavier), couverts sans relecture ni rejeu, changement de jour avec réponse obsolète ignorée, valeurs périmées, réseau, hors connexion, `prefers-reduced-motion`, contrat absent |
| `tests/browser/rm-reception-connected.cjs` | 10/10 (pierre tombale vérifiée) |
| `tests/browser/rm-reception-server.cjs`, `rm-reception-space.cjs`, `rm-reception-availability-panel.cjs` | réussis (6 configurations chacun) |
| Non-régression Restaurant/Live Floor : `rm-ops-express.cjs --live-floor`, `rm-livefloor-persistence.cjs` | réussis |

Captures : `docs/audits/rm-reception-ux-final-suite/captures/` (10 captures, 5 formats × clair/sombre, valeurs fictives, montrant le composant avec le contrat simulé).

## 4. Limites et dépendances signalées

- **Jauges** : pas visibles dans le produit tant que le raccord #384 n'est pas fait (la constante est à `false`). Le contrat #384 et son SQL appartiennent à Alfred et n'ont pas été modifiés.
- **Contrôle de rang/poste** : côté serveur, seuls les profils authentifiés `reception` et `fb_admin` existent aujourd'hui. Un employé limité à son rang (sessions employé, proposition `employee-isolation`, désactivée) n'a aucun droit `EXECUTE` sur ces RPC. Filtrer les mentions par section de rang demandera le raccord de cette proposition, en mission séparée. L'édition Live Floor reste réservée au responsable dans l'interface.
- **Édition depuis Live Floor** : la projection est en lecture seule. Live Floor écrit encore via le contrat public historique (`set_guest_mentions_v1`, non appliqué), donc l'édition y reste désactivée. Faire écrire Live Floor sur le contrat privé est une mission suivante, ciblée.
- **Non vérifié** : Supabase DEV hébergé (rien n'a été appliqué), appareils physiques, lecteur d'écran.

## 5. Absence d'activation hébergée

Aucun fichier dans `supabase/migrations/` (vérifié par test), aucune commande Supabase, aucun déploiement. Aucun fichier `service-rooms/` ou `supabase/proposals/rm-service-rooms/` modifié, aucun changement du moteur, de MAIN, de V3, de PROD ou du DNS.

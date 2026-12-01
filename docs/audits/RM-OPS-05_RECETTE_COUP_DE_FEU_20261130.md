# RM-OPS-05 — Recette intensive Coup de feu

Recette isolée du 30/11/2026 sur la branche issue de DEV `0e18018`. Le jeu d'essai représente **192 couverts, 49 dossiers et 24 tables**. Il comporte trois salles actives et une salle fermée. Les 192 couverts appartiennent au service du soir de 18 h à 23 h 59. À 20 h, cinq groupes sont attendus simultanément. Le service comprend aussi des retards, un client arrivé, un passage installé, des départs déclarés, deux maintiens dont un expiré, des réservations futures et des fusions. L'horloge est fixée en heure de Paris. Les noms, chambres et identifiants sont fictifs.

## T2 et T6

- **T2, 20 h et 21 h 15.** Avec 90 minutes, la première réservation se termine à 21 h 30. Le chevauchement est de 15 minutes. Sur un instantané fictif qui contient déjà les deux dossiers, la validation classique désigne le premier comme conflit et le moteur refuse de conserver ou d'installer l'un ou l'autre sur T2. Le test utilise aussi le parcours PostgreSQL classique de maintien et de confirmation : l'enregistrement de 21 h 15 est refusé avec `23P01`. Le créneau de 21 h 30 est accepté. Avec une durée de 75 minutes, les deux plages se touchent et la validation accepte 21 h 15. L'origine des deux affectations observées sur Render reste à établir. [Liste classique des deux dossiers fictifs](assets/rm-ops-05/rm-ops-05-t2-classique-1440.png)
- **T6, passage d'une personne à 20 h.** T6 a quatre places. Sa réservation future de 21 h 15 entre dans la fenêtre du passage de 20 h à 21 h 30. Le moteur, la simulation et le calcul classique l'écartent. Avec le même passage à 19 h 45 pour 90 minutes, ou à 20 h pour 75 minutes, T6 redevient éligible. À 20 h 01 pour 90 minutes, elle est de nouveau exclue. PostgreSQL confirme le refus pour un créneau réservé 75 minutes après l'arrivée et accepte le passage si ce créneau commence 95 minutes après. La cause exacte côté Render dépend de l'état de T6 et du réglage de durée au moment du signalement. [Propositions pour un passage sur mobile](assets/rm-ops-05/rm-ops-05-passage-390.png)

## Contrôle table par table

Passage d'un couvert à 20 h pour 90 minutes, toutes salles. Ici, les trois calculs retournent les mêmes huit tables. La dernière colonne indique séparément la décision pour la réservation fictive 501, quatre couverts, prévue à 20 h sur T1. Les codes, plans, motifs émis et rangs des propositions sont conservés dans le [résultat exhaustif](assets/rm-ops-05/tables.json).

| Table | Salle | Passage 1 couvert | Motif à 20 h | Réservation 501 · connecté / simulation |
| --- | --- | --- | --- | --- |
| T1 | Principale | Écartée | Réservation à 20 h | Table prévue / table prévue |
| T2 | Principale | Écartée | Réservations à 20 h et 21 h 15 qui se chevauchent de 15 min | Chaîne / aucun plan sûr |
| T3 | Principale | Écartée | Autre réservation à 20 h | Permutation / permutation, dans « Autre table » |
| T4 | Principale | Écartée | Installé à 18 h 10, départ non déclaré | Installé protégé / installé protégé |
| T5 | Principale | Écartée | Passage installé à 18 h 55 | Installé protégé / installé protégé |
| T6 | Principale | Écartée | Réservation à 21 h 15 dans la fenêtre du passage | Permutation / permutation |
| T7 | Principale | Proposée | Réservation à 21 h 30, exactement à la fin de la fenêtre | Direct / direct |
| T8 | Principale | Proposée | Départ déclaré | Direct / direct |
| T9 | Salon | Écartée | Maintien actif à 20 h | Maintien / maintien |
| T10 | Salon | Proposée | Maintien expiré à 19 h 59 | Direct / direct |
| T11 | Salon | Écartée | Fusion T11/T12 réservée à 20 h 40 | Fusion protégée / aucun plan sûr |
| T12 | Salon | Écartée | Fusion T11/T12 réservée à 20 h 40 | Fusion protégée / aucun plan sûr |
| T13 | Salon | Écartée | Réservation en retard depuis 19 h 10 | Chaîne / aucun plan sûr |
| T14 | Salon | Proposée | Créneau libre | Direct / direct |
| T15 | Salon | Écartée | Client arrivé à 19 h 55, créneau en cours | Aucun plan sûr / aucun plan sûr |
| T16 | Salon | Proposée | Deux places et créneau libre | Capacité insuffisante / capacité insuffisante |
| T17 | Terrasse | Écartée | Réservation à 20 h | Chaîne / aucun plan sûr |
| T18 | Terrasse | Proposée | Créneau libre | Direct / direct |
| T19 | Terrasse | Écartée | Réservation à 20 h | Chaîne / aucun plan sûr |
| T20 | Terrasse | Écartée | Réservation à 20 h 45 dans la fenêtre du passage | Chaîne / aucun plan sûr |
| T21 | Terrasse | Proposée | Créneau libre, table liée à T22 | Direct / direct |
| T22 | Terrasse | Proposée | Créneau libre, table liée à T21 | Direct / direct |
| T23 | Terrasse | Écartée | Table désactivée | Hors plan actif / hors plan actif |
| T24 | Fermée | Écartée | Salle fermée | Hors plan actif / hors plan actif |

Limiter l'affichage à la Terrasse donne T18, T21 et T22. Pour sept couverts, Coup de feu connecté propose T21+T22 et protège T11+T12. La simulation locale ne propose pas de groupe fusionné pour ce passage. Elle ne trouve pas non plus les chaînes de réaffectation proposées en connecté. Le mode classique refuse le transfert individuel vers la T3 déjà réservée et propose une destination libre, T14. [Ordinateur](assets/rm-ops-05/rm-ops-05-passage-1440.png) · [Tablette](assets/rm-ops-05/rm-ops-05-passage-834.png) · [Mode classique](assets/rm-ops-05/rm-ops-05-permutation-classique-1440.png) · [Simulation](assets/rm-ops-05/rm-ops-05-simulation-834.png)

## Permutation et salle occupée

| Action | Résultat observé |
| --- | --- |
| Réaffecter avant l'arrivée | Le scénario PostgreSQL V4-04 exécute une permutation avant le service avec `p_seat=false`. Les deux tables changent en une transaction. Les deux statuts restent `reserved` et les heures d'installation restent vides. Les interfaces testées proposent une réaffectation individuelle vers une table libre ou une installation accompagnée d'une permutation. La permutation seule de deux dossiers en conflit reste sans parcours dédié. |
| Permuter et installer | La simulation montre que 503 passera de T3 à T1 avant la confirmation. Après confirmation, 501 est installé sur T3 et 503 reste attendu sur T1. En connecté, la suite existante vérifie le libellé explicite « Permuter et installer », l'appel correspondant et la réception du nouvel état. Les PostgreSQL B3 et V4 vérifient l'atomicité et le refus d'une confirmation concurrente. |
| Protéger les clients déjà installés | Le moteur et la simulation refusent T4 et T5 aux plans automatiques, même après l'heure de départ théorique. Les autres installés restent inchangés après permutation. Les suites SQL couvrent le refus de déplacer un installé dans un plan, les révisions périmées, l'isolation des établissements et les tentatives concurrentes. |
| Déplacer volontairement un installé | Sur tablette, la commande « Changer de table » propose T8 et demande explicitement confirmation. Refuser laisse le stockage fictif identique. Accepter change la table, conserve l'heure d'installation et les autres dossiers. PostgreSQL vérifie le déplacement sous contrôle de révision, le refus d'une destination incompatible et la conservation de l'heure d'installation. |
| Libérer et synchroniser | Un instantané partagé signale le départ de T4. Deux sessions Chromium indépendantes, 390 et 1440 px, la proposent aussitôt. Une troisième session conserve l'état initial jusqu'à réception d'un instantané. Le lot B3 PostgreSQL valide en parallèle deux confirmations concurrentes et vérifie qu'une seule peut réussir. |

[Confirmation de permutation dans la simulation](assets/rm-ops-05/rm-ops-05-permuter-et-installer-834.png) · [Fiche de déplacement volontaire](assets/rm-ops-05/rm-ops-05-deplacement-explicite-834.png)

## Anomalies reproduites et propositions

1. **Destination valide masquée lors d'un déplacement.** Le passage de T5 est installé à 18 h 55. Son occupation SQL se termine à 20 h 25. T20 est libre jusque 20 h 45. La fiche de déplacement réutilise pourtant la recherche d'un nouveau passage jusqu'à 21 h 30 et masque T20. Le test PostgreSQL reproduit ce cas avec une destination libre pendant 45 minutes et une occupation résiduelle de 25 minutes. Le nouveau passage est refusé et le déplacement volontaire est accepté. Pour le déplacement, calculer les destinations avec la même fin d'occupation que le RPC à partir de `seated_at`, en gardant la confirmation explicite, le contrôle d'occupation et la révision serveur. Appliquer ce calcul à la simulation.
2. **Prévision classique trop optimiste après minuit.** Une réservation de la veille prévue de 23 h 30 à 1 h est ignorée par la prévision classique à 0 h 15. Le moteur de placement protège la table avec le même instantané. Comparer les intervalles en minutes absolues sur les deux dates, en gardant le contrôle serveur à l'enregistrement.
3. **La permutation de préparation manque dans l'interface.** Exposer une commande « Permuter les réservations » avec récapitulatif des tables et des statuts. Vérifier les versions des deux dossiers juste avant l'opération et laisser « Permuter et installer » comme commande distincte. Sur un dossier déjà installé, continuer à réserver le déplacement à la fiche et à sa confirmation explicite.
4. **Tables filtrées sans explication dans le passage.** Ajouter une vue « Toutes les tables » sur demande, avec le motif bloquant et le prochain créneau pertinent. Les cas T6, T9, T11/T12 et T24 doivent être distinguables. Faire consommer à la simulation les mêmes règles et motifs, y compris les groupes fusionnés et les chaînes supportées par le moteur connecté.
5. **Écarts connus du contrat historique v3.** Dans la base de référence restaurée, une installation anticipée peut être acceptée par `apply_smart_placement_v3` si la vérification s'appuie sur le créneau prévu. Le SQL de préparation B2 renforce son verrou sans changer cette comparaison. Un second cas montre que `change_reservation_status_v3` peut installer sur la table réattribuée par un collègue entre lecture et validation. L'API proposée v4 refuse ces deux cas. Cartographier les points d'entrée encore sur v3 et privilégier une garde commune sur la fenêtre d'occupation réelle, la table attendue et les versions avant toute évolution. La présence de ces écarts dans la base restaurée ne permet pas de les attribuer à l'incident T2 sur Render.

## Exécution et périmètre

| Contrôle | Résultat |
| --- | --- |
| `npm ci --offline`, `npm run test:syntax`, `npm test` | Dépendances restaurées, 305 fichiers analysés, 103 tests réussis |
| `node tests/rm-ops-05-audit.cjs` | 24 tables contrôlées individuellement, trois calculs comparés, contrôles limites T2 et T6 et passage de minuit |
| `node tests/browser/rm-ops-express.cjs --ops05` | Chromium 390, 834 et 1440 px, client classique, Coup de feu connecté sur instantanés fictifs et simulation. Vérification des captures, des actions et des deux sessions. Le navigateur bloque le réseau extérieur et la recette n'émet aucune écriture RPC. |
| `npm run test:display` | Suite navigateur existante réussie, dont Coup de feu, parcours Restaurant et Réception, simulation et stress B3 de 200 couverts |
| `npm run test:rm-ops:postgres` | 33 cas réussis, avec T2 et T6, pré-arrivée, droits, clients installés et concurrence |
| `node tests/postgres/rm-ops-quick-release.cjs` | Contrats B3 et RM-OPS-04, dont fusions, libération, concurrence, déplacement sur fenêtre résiduelle et retour arrière local |
| `node tests/supabase/mission3.cjs --dev-snapshot --express-service-v2` | Bloqué avant scénarios. Le stockage de Docker est saturé lors de la récupération de `supabase/realtime:v2.151.3`. Le transport Realtime de bout en bout reste à vérifier. |

Les tests écrivent uniquement dans le stockage local du navigateur et les conteneurs PostgreSQL jetables. L'audit observe le code de DEV et formule des correctifs. Il ne consulte pas les réservations de Render DEV et ne modifie aucun comportement de l'application. Aucune migration hébergée, fusion, publication ou modification de la PR #301, de MAIN, de V3 ou de Supabase PROD.

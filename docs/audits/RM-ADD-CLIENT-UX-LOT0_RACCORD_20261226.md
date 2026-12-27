# RM-ADD-CLIENT-UX-LOT0 — raccord DEV du 26 décembre 2026

PR #400, branche existante `claude/rm-add-client-ux-lot0`. Base vérifiée DEV `dbda9a8`. Le lot est une correction limitée du formulaire actuel ; #399 reste indépendant et NON monté.

## Diagnostic et correctif
Depuis #395 et #406, le moteur et l’aperçu possèdent déjà des gardes pour `rush.invalid`, `capacity_pending` et `shared_limit_pending`. Ne pas remplacer ces protections par l’ancienne implémentation Claude. Deux défauts résiduels ont été reproduits : sélection des horaires génériques en cas de créneau fermé ; message de refus proposant à tort un autre créneau alors que la vérification des seuils/capacité est encore en cours. Les deux seules lignes fonctionnelles modifiées dans `service-v3.js` utilisent les horaires réellement ouverts du jour et demandent de réessayer en cas de donnée temporairement inconnue. Réservation non enregistrée dans ces deux cas, aucun calcul, RPC, permission, disponibilité ou logique métier modifié.

## Tests et cache
- 7 tests ciblés : 5 reproductions négatives sur la base historique, 7/7 après. Avec les 5 suites de non-régression arrivée et les tests PWA : 38/38 locaux. La version URL `-lot0fix1` est précachée et ne revient pas au JS non versionné si elle manque ; les références #405/#406 sont conservées.
- Suite locale `npm test`: 840 succès, 2 ignorés, 3 échecs d’environnement RM015 (module absent et métadonnées Git absentes de l’archive). Ne pas les présenter comme un succès CI ; CI exacte requise.
- Recette Chromium actualisée : véritable formulaire HTML et CSS, fonctions `refreshAvailability` et listener submit extraits sans reproduire leurs règles, moteur réel, réponse RestoRush synthétique bornée, aucune requête réseau ni écriture réelle, PC/tablette/mobile, clair/sombre et réduction des animations. Vérifie date réellement ouverte, dimanche fermé, seuil/capacité en attente, valeur valide du seuil et absence de débordement. Le Chromium local n’a pas pu être démarré (binaire absent ; téléchargement bloqué), donc tests navigateur à exécuter dans le runner GitHub existant via `test:add-client:browser`. Aucune prétention de recette hébergée ou physique.
- L’ancienne preuve Claude du 23/12, ses captures et son rapport restent conservés comme historique.

## Coordination et publication
PR brouillon seulement, sans modification de workflow ni SQL, sans fusion ni publication. Priorité P0 #412 maintenue ; réconcilier explicitement les changements de cache et package après son intégration avant toute fusion #400. Aucun changement de MAIN, V3, Supabase PROD, données réelles ou secrets. Accord écrit de Dylan requis pour fusion/déploiement.

# LF-452 GATE-01A — laboratoire local

Proposition hors migrations pour la base Git DEV `38eddf53e8209ebff03f57ac007361a9be1ab884`. Le parcours normal reste sous sa clôture globale et le repli le laisse OFF. Le worker et l’opérateur ont des connexions PostgreSQL distinctes. Les clients reçoivent une connexion directe dédiée via le code appelant. Le pilote doit exposer le tag de fin de commande PostgreSQL sous `result.command`.

Le SQL vérifie un rôle effectif, un tenant lié et un contexte privé limité au backend et à la transaction. L’opérateur ne peut pas valider une transaction partiellement exécutée. Une contrainte différée impose le scellement après la seconde preuve STOP. Le contexte est inactif entre la méthode et le sceau. Le worker clôt son contexte avant de rendre son résultat. La passerelle de réservation conserve son annulation canonique, appelée avec le seul dossier et le payload validés par le nettoyage.

Le banc Windows démarre PostgreSQL 17 sur `127.0.0.1`, avec SCRAM et deux identités synthétiques. Il installe les migrations métier déjà utilisées par les suites RM015, puis applique la préparation GATE dans ce seul cluster.

```powershell
node tests/postgres/lf452-gate-01a-acl.cjs 'C:/Program Files/PostgreSQL/17/bin' 'C:/chemin/preuves-locales'
node --test supabase/proposals/lf-mail-gate-01a/operator-v7.test.cjs supabase/proposals/lf-mail-gate-01a/worker-direct.test.mjs
```

Le répertoire des preuves doit exister. `baseline-v2.sql` provient de la référence vérifiée. `install.sql` applique les composants GATE dans une transaction. L’audit refuse un droit hérité de `PUBLIC`, notamment `TEMP`. Le banc établit lui-même la topologie de fixture après avoir vérifié ce refus. `rollback.sql` exige le tuple durable OFF, les empreintes des données observées et les définitions de fonctions attendues. Il rétablit les quatre définitions partagées et retire les nouveaux objets, avec une fonction de mail normal maintenue OFF.

Relecture requise avant toute autre topologie. La vérification TLS du pilote et le raccord au vérificateur STOP indépendant appartiennent à cette relecture. Le worker direct refuse `reconcile`.

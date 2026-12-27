# LF366 — pilote authentifié et opérations DEV séparées

Ce dossier complète le [raccord et la matrice](LF366_RACCORD_RECETTE_PROTEGEE_20261226.md). Le produit a toujours pour base exacte `dbda9a8`, candidat `b15cc6a` et raccord `99a1952`. La recette authentifiée est distincte de Mission 3, tentative 2 du run [51958763194](https://github.com/DylanL-Dev/RestoManager/actions/runs/51958763194/attempts/2). Aucun test hébergé, accès Supabase ou SQL de recette n’a été exécuté pour ce livrable.

`app-release.json` annonce le candidat `2026.12.26-lf366-rangs-facultatifs-dev`, inactif par défaut et soumis à validation. Le manifeste conserve la version courante vérifiée du paquet #405. Le contrôleur de publication exige que `currentVersion` soit identique à la balise HTML. L’annonce est donc une note du candidat et ne déclenche aucun changement d’identité PWA. Le script de preuves contrôle la métadonnée et les références de cache séparément.

## Commande de recette

Le job protégé existant reste sur sa branche réservée. Après validation par Alfred du SHA du lanceur, du projet, des règles de branche, des versions Edge et Render et de la fenêtre de service, utiliser un checkout exact du produit et un checkout distinct du lanceur. Installer uniquement les dépendances verrouillées du produit et Chromium dans le runner approuvé. Lancer une seule tâche par laboratoire, sans annulation concurrente ni redémarrage dans la même tentative. Fournir les identifiants fictifs historiques par les secrets déjà approuvés `RM_QA_RESTAURANT_PASSWORD` et `RM_QA_RECEPTION_PASSWORD`. Le runner garde les mots de passe, PIN, clés, codes et jetons en mémoire. Ne pas exporter les logs de navigateur, traces, captures, état Playwright ou fichiers d’environnement.

Depuis le checkout ou la copie approuvée du pilote, la commande locale du job protégé est la suivante. Les variables de contexte GitHub sont celles de ce job. En dehors du contexte GitHub attesté, le script refuse d’engager la recette.

```bash
RM366_QA_LIVE=1 \
RM366_QA_ENVIRONMENT=rm-qa-render-dev \
RM366_QA_INPUT="$RUNNER_TEMP/lf366-attempt.json" \
RM366_QA_PRODUCT="$GITHUB_WORKSPACE/candidate" \
RM366_QA_JOURNAL="$RUNNER_TEMP/lf366-journal.ndjson" \
  bash tests/browser/lf366-qa/run-protected.example.sh
```

`qa366-hosted.cjs` réutilise le contrôle GoTrue suivi de la ligne `staff_profiles` sous le même bearer, le filtrage d’origine et de parcours, les actifs exacts du candidat, les deux sessions Restaurant et le poste natif de la recette #405. Il monte le vrai module Gestion « Équipe et accès » dans une page de test bornée sous chacune des origines Restaurant, sans monter le reste du shell Gestion. Il utilise le vrai point d’entrée du poste, des contextes Playwright séparés, l’appairage à usage unique et la projection réelle de l’Edge. Les modules sont servis au navigateur depuis le checkout. Le prévol compare séparément les octets rendus par les origines DEV sur le manifeste, le worker, les 17 URL exactes côté Restaurant et les références correspondantes côté poste, selon le paquet station exact. Les WebSockets, les workers du navigateur fonctionnel et les routes non listées sont fermés. Le test de cache local vérifie les comportements du service worker.

Le pilote vérifie la matrice OFF et ON, les droits d’A, B et H, le retrait immédiat des notes fictives après révocation lors du prochain instantané, la reprise sans nouvel appel d’accompagnement après rechargement et sur le plan, le refus concurrent de B et le refus legacy `CLAIMED_ELSEWHERE` sur RA, puis la nouvelle prise de B après changement de portée et l’installation via Coup de feu. Le verrouillage confirme le refus serveur d’un ancien jeton. Le renfort de 15 minutes est vérifié par sa portée réelle, l’échéance lue sur l’horloge serveur et l’invalidation après changement d’attribution. L’échéance doit être la plus proche entre la fin logique de session et le plafond demandé. L’expiration naturelle reste couverte par Mission 3 en PostgreSQL isolé. Le pilote ne modifie pas l’horloge et ne prolonge pas le service pour attendre cette échéance.

## Manifeste privé et journal explicite

Le manifeste partagé avec le runner contient les champs `repository`, `environment`, `runnerRef`, `approvedRunnerSha`, `run`, `attempt`, `tenant`, `backend`, `address`, `start`, `end`, `ranks`, `tables`, `reservations`, `productSha`, `managerDeploys`, `stationDeploy`, `edgeVersion`, `armedAt`, `armReceipt` et `lf405Before`. `start/end` viennent de `service_at()` et sont vérifiés dans chaque instantané. `managerDeploys` suit l’ordre des deux origines de `guard.cjs`. `armReceipt` est le SHA-256 du relevé SQL d’armement approuvé. Il sert de référence au rapprochement du journal, sans remplacer la vérification du projet dans le connecteur ni du contexte GitHub. Noms, liens et mots de passe des comptes sont absents de ce JSON et du journal.

Le journal NDJSON est créé une seule fois en mode privé. L’en-tête enregistre les références approuvées et les seuls UUID synthétiques de la tentative. Les lignes contrôlées enregistrent UTC, étape, verdict, ID de profil/poste connu, dossiers, versions lues, révision observée et échéance du renfort. Les mots de passe, bearer d’Auth, codes d’association, PIN, jetons, noms réseau inattendus et corps de requête/réponse sont exclus. Une requête hors matrice, un seul prévol insuffisant ou un échec de fermeture renvoie un code non nul. Le retour `PASS` couvre le pilote UI/Edge et les révocations via le contrat. Le postflight SQL indépendant reste nécessaire.

## SQL via le connecteur DEV

`connector.sql` est un template, pas une migration. Le rendu est hors ligne et produit du SQL standard sans métacommande `psql`. Vérifier le projet DEV exact dans le connecteur avant toute lecture ou écriture future et exécuter chaque texte dans la seule session propriétaire approuvée. Ne pas lancer les phases d’écriture à partir du job Playwright. Comparer le catalogue #405 avant le SQL produit et après le retour avec [catalog.sql](../../tests/browser/lf366-qa/catalog.sql). Le livrable de catalogue inactif est la proposition exacte `employee-optional-ranks-v1.PROPOSAL.sql`, qui crée seulement le schéma et n’arme aucun tenant. Les autorisations de SQL produit, Edge et exécution du pilote restent séparées.

Pour chaque phase, compléter `confirm` dans le manifeste privé avec la valeur littérale `QA366/<run>/<attempt>/<phase>`, puis produire le texte demandé. La substitution n’accepte qu’une liste fermée de champs et refuse une rupture du littéral SQL.

```bash
node tests/browser/lf366-qa/render-sql.cjs inactive "$RUNNER_TEMP/lf366-sql.json"
node tests/browser/lf366-qa/render-sql.cjs arm "$RUNNER_TEMP/lf366-sql.json"
node tests/browser/lf366-qa/render-sql.cjs disarm "$RUNNER_TEMP/lf366-sql.json"
node tests/browser/lf366-qa/render-sql.cjs clean "$RUNNER_TEMP/lf366-sql.json"
node tests/browser/lf366-qa/render-sql.cjs postflight "$RUNNER_TEMP/lf366-sql.json"
```

- `inactive` vérifie l’absence de politique, les deux vrais rangs, quatre tables actives exactes, un plan publié, la fenêtre de service et les trois seules réservations assignées. Les trois noms portent le préfixe de la tentative. Pour RA, les notes sont exactement le préfixe suivi de `-RA-NOTE`, puis `ALLERGIES À VÉRIFIER : ` suivi du préfixe et de `-RA-SANTE` sur la deuxième ligne. Les dossiers sont provisionnés séparément dans ce seul laboratoire.
- `arm` répète ces gardes sous le même verrou que les mutations Restaurant, exige le marqueur #405 déjà armé par le propriétaire du laboratoire et crée seulement le réglage OFF sans permissions. `policy_updated_at` est le `armedAt` du reçu. Le pilote continue uniquement si la fenêtre restante permet le parcours et si l’armement précède la tentative de moins de trente minutes.
- Après la fermeture du navigateur, les profils, postes, sessions et prises sont révoqués par leur contrat ou récupérés via les seuls noms complets de la tentative. Annuler les dossiers restants via le contrat approuvé. RA déjà libérée reste éligible au nettoyage. Collecter `stoppedAt` avec l’horloge du connecteur après les dernières mutations Edge. Transmettre les dictionnaires des IDs exacts `profiles` (`A/B/H`), `posts` (`P1/P2`) et `managerIds` dans le JSON opérateur. `disarm` retire les permissions et la politique du seul laboratoire après contrôle du reçu, de l’inventaire et du drainage. `clean` retire uniquement les identités révoquées et les trois dossiers exacts annulés ou libérés. `postflight` vérifie l’absence des résidus et préserve le marqueur #405 ainsi que la monotonie de la révision.
- Les phases ordinaires conservent `employee_actions` et `lf366_work_audit`. Si un rollback physique est demandé, utiliser une approbation séparée et archiver d’abord l’audit de la tentative. Le rendu `archive-for-physical-rollback` exige `archiveSha256` et `workAuditIds`, dont la totalité doit correspondre aux lignes #366 de la tentative et au propriétaire autorisé. Toute autre ligne, y compris historique, bloque la purge. Les lignes `employee_actions` ne sont jamais purgées. Après contrôle indépendant de la table #366 vide et seulement sur autorisation SQL de retour, lancer le rollback produit exact. Si un audit historique bloque le rollback, garder le catalogue désarmé et les traces intactes.

## Contrôles locaux ciblés

```bash
node --test tests/browser/lf366-qa/guard.test.cjs tests/browser/lf366-qa/pilot.test.cjs
QA366_CHROMIUM=/usr/bin/chromium node --test tests/browser/lf366-qa/pilot-browser.test.cjs
node --test tests/lf405-cache.test.cjs tests/rm-release-05-cache.test.cjs
node tests/browser/lf366-qa/candidate.cjs
node tests/browser/lf366-qa/qa366-hosted.cjs --self-test
```

Le test Chromium local utilise des réponses Auth et Edge fournies en mémoire. Il vérifie la soumission unique du vrai formulaire Gestion et l’appairage suivi du PIN sans rang, sans requête hébergée. Les templates du connecteur sont rendus et contrôlés localement comme texte. L’attestation du déploiement, les réponses Edge et la syntaxe effective sur le catalogue hébergé seront vérifiées par Alfred sur le périmètre autorisé.

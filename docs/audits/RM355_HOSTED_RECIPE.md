# #355 · Harnais de recette à relire

Le candidat reste épinglé à `0ff6967ffe0e1fa89753882cb3f43a6a4d441562`. Ce dossier est indépendant du dépôt. Alfred examine les trois fichiers de `tests/browser/` et le workflow séparé avant de les reprendre sur la branche d’exécution protégée. Le workflow reprend la condition de push, la sérialisation et l’environnement `rm-qa-render-dev` du workflow seating. Le préflight ne reçoit aucun secret. Le job hébergé requiert l’approbation native de l’environnement. Conserver les approbateurs, la restriction de branche et l’interdiction d’auto-approbation si elle est configurée. Aucune exécution hébergée n’a été lancée.

## Préparer la fenêtre DEV

- Après revue, confirmer côté Render et Supabase les protections du runbook, l’absence de journalisation des valeurs sensibles et le refus par défaut. Alfred assure l’ouverture bornée du rôle et du seul laboratoire `6a750000-0000-4000-8000-000000000001`, puis leur fermeture. Réserver la fenêtre à ce run. Le harnais vérifie le challenge Basic avant authentification du poste et vérifie les en-têtes de protection sur l’entrée authentifiée.
- Réutiliser le compte synthétique Restaurant A et le seul secret GitHub existant `RM_QA_RESTAURANT_PASSWORD`. Après avoir vérifié l'identité, le runner crée une clé Basic aléatoire de 256 bits, limitée à l'origine station et conservée en mémoire. Il affiche seulement la valeur de vérification unidirectionnelle `RM355_STATION_VERIFIER` (pas une clé utilisable) ; pendant l'attente bornée de sept minutes, l'opérateur configure ce condensat sur le service QA existant, vérifie le challenge 401 et ouvre la fenêtre Supabase. Garder la remise à 503 sans condensat comme repli. Aucun jeton en URL ni trace, capture ou export.
- Renseigner la variable d’environnement GitHub `RM355_QA_FIXTURES_JSON` avec les identifiants synthétiques existants. Le schéma contient `restaurant`, `service: {day, key}`, deux `ranks: [{id, reservations, seated, reservationsWithNotifications}]` et deux `posts: [{id, name}]`. `reservations` est la liste exhaustive des réservations visibles sur le rang, `seated` le nombre attendu d’installés, et `reservationsWithNotifications` les réservations dont une notification non lue doit être visible. Les deux identités de poste doivent être dédiées et figurer comme postes en attente, nommés exactement `RM355-QA-Poste-1` et `RM355-QA-Poste-2`. Alfred les prépare via le mécanisme existant. Le harnais renouvelle les codes de ces deux postes, les associe et révoque uniquement les postes effectivement pris en charge. Une révocation laisse une trace et consomme l’identité de poste. Un nouveau run exige de nouveaux postes jetables en attente.
- Pour lancer le workflow après revue et mise en place des fixtures, le commit sur la branche protégée commence par `test(qa): exécuter la recette authentifiée RM355`. Alfred approuve le job protégé après le préflight. Le compte et le périmètre sont vérifiés avant activation des mutations du navigateur. Le navigateur Responsable vérifie les fixtures visibles dans les deux rangs avant que le harnais crée des profils.

## Ce que prouve le job

Le job charge uniquement les fichiers candidat nommés dans la liste d’interception, sous l’origine Responsable approuvée. Les autres requêtes de lecture utilisent les origines HTTPS d’origine. Les sessions Auth, les lectures Supabase et les appels Edge empruntent les chemins réels. Le routage n’injecte ni origine ni jeton. La liste positive des opérations et l’armement à usage unique cloisonnent l’écriture côté harnais. Les permissions du serveur continuent de s’appliquer.

Le scénario couvre la configuration Responsable, les PIN aléatoires éphémères, les deux associations, les instantanés par rang, les compteurs et notifications positifs, la navigation Live Floor, Coup de feu et Passage, le relais A → B après actualisation et le refus de l’ancienne session. Les réservations restent en lecture seule. Une phase séparée sur les fixtures approuvées doit encore valider les écritures métier concurrentes, l’installation et le départ dans les deux moteurs, ainsi que le flux Passage complet. Le job vérifie la date et le type de service configurés. Il faut programmer un constat après minuit à Paris pour tester le dîner de la veille. Les profils Chrome émulés ne couvrent pas le clavier tactile, la veille, la perte réseau et sa reprise sur téléphone, tablette et PC physiques.

Le nettoyage demande la révocation des seuls profils créés pour ce run et des postes jetables touchés, puis relit l’inventaire serveur. Après interruption de runner, timeout global ou fermeture avant vérification, Alfred ferme d’abord le gateway et le site QA, remet le rôle en `NOLOGIN`, désactive le laboratoire et contrôle les seules fixtures dans le périmètre autorisé. En cas de repli du module complet, appliquer la procédure SQL du runbook avec validation distincte.

## Vérifier sans secret

```sh
node --check tests/browser/rm355-hosted.cjs
RM355_CANDIDATE=/path/to/candidate node --test tests/browser/rm355-hosted.test.cjs
```

Pour ajouter le cas Chromium hors ligne, installer les dépendances épinglées dans le checkout candidat et renseigner `RM355_OFFLINE_CHROMIUM` avec le chemin du binaire Chromium. Ce cas sert les fichiers locaux au navigateur et bloque le DNS. Il ne contacte ni Render ni Supabase.

# RM366 — association autonome des appareils Restaurant (candidat DEV inactif)

Architecture approuvée par Dylan le 25/12 : le responsable crée les appareils de son établissement sans pré-provisionnement technique. Ce lot est un **brouillon préparatoire**, jamais une autorisation d'activation hébergée.

## Sécurité et compatibilité
- La proposition SQL garde le PK de poste opaque, charge une provenance explicite, préserve la FK Auth pour les identités historiques ainsi que les sessions, claims, journal et ACL/RLS. La gestion native reste inactive par défaut. Le verrou tenant, l'authentification manager et le code d'association à usage unique sont conservés. Une limite technique anti-abus par heure roulante est configurable mais aucune valeur de production n'est imposée. Le repli après émission native désactive seulement les nouvelles associations : les appareils ne sont ni effacés ni convertis.
- Interface : verdict explicite serveur canEnroll/autonomousEnrollment, fallback historique uniquement si les deux champs manquent et count valide ; texte non technique et aucun faux comptage ; rangs exacts sauvegardés, aucun rôle nouveau, rang vide normalisé à null. Passerelle : statut 429 limité au refus de création correspondant, anciennes protections inchangées.
- Poste : un résultat tardif de l'association ne remplace jamais un nouveau poste / une session ; justificatif strict 64 hex, aucune relance automatique. Code potentiellement consommé en cas de réponse tardive : demander au responsable de vérifier l'état et de renouveler si nécessaire.
- Paquet dédié `node scripts/build-rm366-station.cjs --origin=https://STATION-DEV-A-VALIDER --output=/fresh/path`. Cette commande ne publie rien. Origine exacte HTTPS distincte des deux sites manager et du laboratoire QA. 28 actifs autorisés (pas de shell manager, login, config Auth, service worker). `robots.txt` ajouté ; headers HTTP retournés pour validation de l'hébergement, à appliquer séparément avant utilisation. Le marqueur client exact ne remplace pas l'autorisation CORS/serveur. Le compte administratif reste protégé par Supabase Auth ; le PIN Réception n'est pas activé dans ce lot.

## Contrôles
- 42/42 tests Node UI/Edge isolés ; 5/5 nouveaux tests package station, origine et réponses d'association par scénarios. Ils utilisent des fixtures fictives, ne prouvent aucun accès réel.
- Test PostgreSQL ajouté à l'actuel job isolé (conteneur réseau none), sans changer de workflow ou de protection. Il vérifie la compilation et les valeurs exactes de pg_get_functiondef attendues, les autorisations, les cascades, la concurrence, les codes, les rangs, le repli et les données intactes. Le vrai résultat GitHub reste attendu.
- Pas de configuration Supabase hébergée, nouveau service Render, origine réellement autorisée, DNS, dépense ou donnée réelle. Pas de publication. Les versions manager/asset SW seront raccordées après coordination avec #406 et #405 ; pas de déploiement partiel.

## Pré-requis pour livraison
1. CI exacte, recette PostgreSQL isolée, examen independent des invariants et notamment du service_at (les rangs du service réel peuvent différer du planning hebdomadaire ; ne pas inventer de rang).
2. Choisir et autoriser une origine dédiée, coût nul vérifié, headers HTTPS/CORS/404 et lien manager ; séparer laboratoire/prod, pas de réutilisation.
3. Autoriser distinctement la migration et l'activation Edge sur DEV exacts ; vérifier ACL/RLS/propriétaires et possibilité de retour arrière. Activer le provisionnement natif seulement après la recette du poste, valeur technique de budget à valider.
4. Recette authentifiée sur deux postes, Android et PC/tablette : employé, PIN, rang, association, connexion personnelle, Live Floor/Coup de feu, verrouillage et changement ; rôles/tenant/refus, révocation, accès administration/Réception distinct. Validation physique et juridique avec Dylan avant usage réel.

MAIN, V3, Supabase PROD, domaines officiels, secrets et données réelles : inchangés.


## 25 décembre — candidature backend isolée (non activée)

Le poste statique DEV dédié, déjà autorisé, est hébergé mais son origine backend reste refusée. Le présent commit teste uniquement la frontière serveur avant raccord UI : séparation SHA256 native/legacy (HMAC PIN inchangé), adresse de poste projetée selon provenance persistée, budget natif sans repli sur le pool historique, choix explicite jour/service de rangs persistés avec calendrier #395, sans modifier la durée/session runtime. Le changement de rang futur ne libère pas les prises en charge d’un autre service. Les 17 tests locaux de gateway passent et la suite PostgreSQL isolée couvre les quatre fonctions existantes, les ACL/RLS, l’ancienne session, les preuves d’audience, le calendrier, le rollback et les rôles. La suite PostgreSQL révisée n’est pas encore exécutée. UI et PWA du candidat ancien non publiables — à raccorder ensuite sans chevaucher #406 ; nouveau SHA, vérification CI et recette authentifiée obligatoires. Aucun workflow modifié, aucun SQL/Edge/Auth/secret/activation hébergé, aucune publication, site statique toujours épinglé à d5a9031 et auto-deploy désactivé. Pas de nouveau frais ou DNS.

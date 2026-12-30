# Recette locale du PIN personnel Réception Hôtel

Le candidat applicatif est `010026b47b4a3d001b9e47b4c3ac4c0a1ed9b6f1` (#447). Cette branche ajoute uniquement une recette manuelle. La recette du candidat sur PostgreSQL jetable est verte avec un substitut de GoTrue. Le scénario ci-dessous utilise GoTrue réel. Son exécution reste à faire sur un poste avec Docker utilisable.

## Revue du contrat de session

- L’Edge envoie le bearer Responsable reçu à `/auth/v1/user` sur le projet fixé, sans redirection. Après succès, elle exige `sub` identique à l’utilisateur renvoyé et un `session_id` au format UUID. PostgreSQL recoupe cet identifiant avec l’utilisateur et l’échéance dans `auth.sessions`, puis vérifie le rôle `fb_admin` actif et l’armement du tenant. Le corps de la requête ne porte ni acteur, ni établissement.
- Cette preuve établit une session Auth valide. Le contrat n’impose ni `aal2` ni authentification fraîche. Le niveau exigé pour émettre ou révoquer des identifiants Hôtel doit être confirmé avant activation. Il doit être vérifié côté serveur si la politique Responsable exige un second facteur. Le banc teste la déconnexion GoTrue réelle. Si l’ancien bearer permet encore une gestion Responsable, c’est un échec de recette qui bloque l’activation. L’essai force aussi l’échéance dans le vrai catalogue Auth pour contrôler la frontière SQL.
- Les appels poste refusent l’en-tête Authorization. Ils exigent un justificatif de poste associé et les preuves correspondant à l’opération. Une session ouverte ne confère que l’identité Hôtel. Les protections sont le rôle SQL restreint, les preuves, les vérifications de tenant et la révocation. Les contrôles d’origine limitent l’usage navigateur en complément. Aucun accès à la Réception Auth historique, au contrat métier LF391 ou à Accueil Restaurant ne dérive du PIN.
- La session Hôtel peut durer huit heures. La recette appelle `close` et prouve qu’une fermeture tardive ne ferme pas le jeton qui l’a remplacée. Le futur client doit verrouiller lors du changement d’employé et de l’inactivité, effacer le PIN et retirer le jeton de l’interface dès le verrouillage. Ne jamais mettre les preuves dans le journal, les captures ou les URL.

## Lancer la recette

Depuis un checkout de `codex/qa-lf366-hotel-pin-live-auth`, avec Node 22+ et un Docker local capable de lancer deux conteneurs, récupérer les images épinglées du scénario si elles manquent.

```sh
docker --host=unix:///var/run/docker.sock pull 'postgres:17-bookworm@sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994'
docker --host=unix:///var/run/docker.sock pull 'docker.io/supabase/gotrue:v2.197.0@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b'
node --check tests/supabase/lf366-hotel-pin-real-auth.cjs
NODE_USE_ENV_PROXY=0 node tests/supabase/lf366-hotel-pin-real-auth.cjs
```

Le script ne prend aucun URL, identifiant ni secret en entrée. Il génère une clé Auth, des mots de passe et un secret PIN éphémères. GoTrue écoute uniquement sur loopback côté hôte. PostgreSQL n’expose aucun port. Le runner crée trois comptes fictifs dans le vrai GoTrue, dont deux Responsables sur deux établissements et un compte Réception. L’appel à GoTrue depuis le vérificateur du candidat est redirigé par l’adaptateur de test vers le serveur loopback et produit une vraie réponse Auth. Le handler Edge exact est invoqué en processus Node. Le transport SQL de test utilise `psql` sous `SET LOCAL ROLE`. Un résultat vert ne couvre donc ni le déploiement Deno, ni le proxy Supabase, ni le pilote réseau postgres.js, ni les appareils ou écrans réels.

## Verdicts et nettoyage

1. Les deux JWT Responsables issus d’une connexion réelle n’agissent que sur leur établissement. Le compte Réception, le bearer inconnu, le module désarmé et les rôles API directs sont refusés.
2. Les deux contextes poste indépendants s’associent à usage unique. Un code révoqué et une origine Restaurant sont refusés. Le poste A ne peut ouvrir le profil B et réciproquement. Les jetons de session ne sont pas interchangeables. Les opérations métier et l’accès direct aux réservations sont refusés.
3. L’ancien bearer est refusé après le logout GoTrue local. La base refuse aussi la session Responsable expirée et le rôle Responsable retiré. Le verrouillage tardif respecte la session de remplacement. Le repli conserve les deux profils, finit les sessions et coupe l’ACL fonctionnelle.

Le code retour attendu est zéro avec trois lignes `PASS`. Archiver seulement le SHA candidat, le SHA recette, le verdict, la version Docker/Node et les digests. Le banc retire ses deux conteneurs, ses volumes temporaires, son réseau et ses fichiers de configuration. En cas d’arrêt forcé, supprimer uniquement les ressources du préfixe de ce run identifié dans le message de nettoyage. Ne jamais employer `docker system prune`. Aucun workflow, service hébergé ou accès partagé n’est nécessaire.

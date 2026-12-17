# Contrat serveur des postes employés

Base vérifiée sur la tête de la [PR #351](https://github.com/DylanL-Dev/RestoManager/pull/351), commit `5b0ee5efb9b8c576bb2dd8f9fb7098c60d7422b0`. La proposition SQL est autonome vis-à-vis du contrat de #351. Elle s’appuie sur les tables métier existantes et les rangs par service de Live Floor.

## Frontière d’accès

Le futur service privé authentifie le poste par possession d’un justificatif opaque aléatoire de 32 octets. L’enrôlement par un Responsable devra associer ce justificatif à un utilisateur Auth dédié et à un établissement. Le poste recevra uniquement son justificatif opaque. La création du compte dédié et la remise du justificatif restent à raccorder. L’enrôlement n’est pas accessible au rôle SQL de ce lot.

Le contrat SQL résout l’identité et l’établissement à partir du condensat du justificatif. L’identité doit exister dans Auth et être absente de `staff_profiles`, y compris des profils historiques inactifs. L’établissement doit avoir un module activé et le poste doit être valide. La suppression de l’identité Auth retire le poste et sa session par clé étrangère. La révocation du justificatif se fait sur le poste, et sa rotation exige de retirer la session dans la même transaction.

Le rôle `rm_employee_isolation_service` reçoit le droit d’exécuter quatre fonctions privées. Il est créé sans connexion, sans appartenance aux rôles API ni aux rôles métier, et sans accès direct aux tables privées. Les tables utilisent RLS sans politique d’accès. Le futur service devra utiliser une connexion SQL dédiée, réservée au serveur, autorisée uniquement à utiliser ce rôle. Le catalogue de la cible devra confirmer l’absence de droits métier effectifs, notamment ceux accordés à `PUBLIC`, et l’absence de ce rôle dans PostgREST. Les assertions portent ici sur le catalogue de test du dépôt, enrichi des rôles et dépendances nécessaires.

## Contrat et raccordement

| Appel privé | Résultat |
| --- | --- |
| `list_profiles` | Profils utilisables du poste et du service courant, sans état des essais. |
| `open_session` | Validation de la preuve du PIN et création d’une session opaque. Une ouverture remplace le jeton précédent du poste. |
| `close_session` | Révocation de la session associée au poste et au condensat du jeton. |
| `authorize_reservation_action` | Booléen d’autorisation pour une demande précise. Les seules entrées métier sont l’action et l’identifiant de réservation. |

Le futur service validera un PIN de quatre chiffres ASCII et produira un HMAC-SHA-256 avec une clé détenue hors base, en liant la preuve à l’identifiant du profil. La base reçoit la preuve par paramètre lié et compare son encodage hexadécimal à un vérificateur bcrypt salé. L’enrôlement des profils devra employer la même dérivation. Les corps de requête, justificatifs, preuves, jetons et paramètres secrets doivent être exclus de la journalisation. Un refus par PIN retourne un résultat générique. Le service doit valider la transaction même sur un refus pour conserver le compteur. Les verrous sérialisent les essais par poste puis par profil. Les seuils sont de cinq échecs par profil et de dix par poste, avec un délai de quinze minutes à partir du dernier échec compté.

La session est liée au poste, à l’établissement, au profil et au service. Seul le condensat du jeton est conservé. La session expire à la fin du service ou au bout de huit heures, selon la première échéance. Chaque décision revérifie le service courant, le statut du poste et du profil, l’expiration et la révocation. Le dîner reste celui de la veille jusqu’à 05 h, heure de Paris.

Le prédicat `accompany` ne renvoie vrai que pour un profil serveur, une réservation admissible du service courant et un rang de ce même service. Chaque table affectée doit être active, appartenir à l’établissement et figurer dans le rang. Les réservations sans table, les affectations mixtes et les actions d’administration sont refusées. L’accueil restaurant peut ouvrir une session, avec un refus pour toutes les actions de cette tranche. Les parcours Responsable et Réception hôtel continuent d’utiliser leurs droits historiques. Aucun appel de ce lot n’écrit sur les données métier.

Avant raccordement avec les composants de #350, il reste à implémenter l’enrôlement et le transport privé, puis à vérifier la décision et l’écriture métier dans la même transaction. Une décision rendue par ce contrat isolé ne doit pas servir de permission réutilisable pour une écriture ultérieure.

## Recette

```bash
bash tests/postgres/rm-release-05-employee-isolation.sh
```

Le script instancie PostgreSQL 16 sans réseau avec un stockage jetable, charge un catalogue de test du dépôt et utilise exclusivement des fixtures fictives. Il vérifie notamment les refus SQL sur les droits Responsable, le cloisonnement des établissements et des rangs, le dîner après minuit, l’expiration et les révocations, ainsi que les limites d’essais en concurrence. Le module reste désactivé par défaut. La recette couvre la frontière SQL et les données de test.

Validation dans le checkout Cloud le 17 décembre 2026 avec 32 assertions PostgreSQL réussies, 598 tests unitaires réussis et 340 fichiers vérifiés par le contrôle de syntaxe. Le diff des cinq fichiers est disjoint de celui de la PR #349.

# LF366 — Identité personnelle et PIN Réception Hôtel

Base réconciliée avec DEV publié `73e38ea3c206df3a6f4b6e27d033e3c1bde3b79a`. Proposition inerte hors des migrations et des entrées Edge actives. Le module Restaurant actuel limite ses profils `server` et `host` au service. `host` possède la portée de tout l'établissement sur les actions Restaurant. L'onglet Hôtel/Réception renvoie encore vers Supabase Auth. Le nouveau module a une audience, un schéma privé, un rôle SQL, une origine poste et des preuves distincts. [Contrat Restaurant existant](RM-RELEASE-05-SESSIONS_20261219.md)

## Accès et parcours

| Canal | Opération | Preuve et effet |
|---|---|---|
| Responsable | `list`, `create-profile`, `rotate-pin`, `revoke-profile`, `issue-post`, `revoke-post` | Le bearer est vérifié par GoTrue sur le projet DEV exact. La base recoupe la même session Auth, le Responsable `fb_admin` actif et son établissement. La liste couvre uniquement les alias et les postes actifs ou en association de cet établissement. |
| Poste Hôtel | `pair` | Code aléatoire à usage unique, dix minutes. L'émetteur du code doit toujours être Responsable actif dans le même établissement. Réponse avec un justificatif aléatoire dédié au poste. |
| Poste Hôtel | `open` | Justificatif du poste, référence opaque du profil communiquée par le Responsable et PIN personnel à quatre chiffres. Un succès remplace la session précédente du même poste dans la transaction. Aucun annuaire côté poste. |
| Poste Hôtel | `session`, `close` | Justificatif du poste et jeton opaque de la session. Expiration absolue de huit heures. Aucun prolongement au polling. La rotation de PIN et les révocations finissent les sessions concernées. Une fermeture retardée ne peut pas fermer le nouveau jeton. |

Le seul droit renvoyé est l'identité de session Hôtel. Les réservations, les notifications, le placement, les tables, l'installation, le départ, la gestion administrateur et les rangs sont désactivés pour cette session. LF391 reste le contrat de réservation du compte Réception existant. Un futur raccord des réservations au PIN devra autoriser explicitement un acteur issu de la preuve Hôtel dans les primitives métier. La preuve du poste ne doit jamais devenir un JWT Auth, une identité `staff_profiles` empruntée ou un jeton Responsable. Le parcours personnel ne réutilise pas l'alias partagé.

La base applique une fenêtre fixe de quinze minutes, cinq échecs par profil et dix par poste. L'émission est plafonnée à douze associations par heure et par établissement. Le PIN transite dans le corps HTTPS de l'opération puis devient HMAC dédié à l'audience Hôtel suivi de bcrypt dans la base. Les trois preuves aléatoires (association, poste, session) sont hachées avec des domaines séparés. Le stockage se limite aux alias courts, références opaques, liens d'établissement, acteur de création/révocation, temporisations et empreintes. Aucun accès direct aux tables du module depuis Auth ou PostgREST.

## Raccord futur et repli

Composer `edge.mjs` dans une Edge distincte, avec `hotelReceptionHandler`, `hotelReceptionVerifyManager` et `hotelReceptionDb`. Le handler refuse l'origine station Restaurant et les origines Responsable comme origine poste. Fixer une seule origine HTTPS Hôtel à examiner lors du raccord. Valider l'isolation des cookies, l'absence d'en-tête Authorization au poste (y compris avec compte Responsable ouvert ailleurs), le verrouillage au changement de profil et après inactivité, et l'effacement du PIN et du jeton de session au verrouillage. L'intégration UI devra supprimer le code d'association de l'URL avant toute requête et confirmer `close`, ou afficher un verrouillage en échec. Les réponses ont `no-store` et `no-referrer`. Les journaux de transport ne doivent inclure ni corps, ni PIN, ni URL avec code, ni preuves d'appareil/session, ni JWT.

Avant activation séparée, vérifier le catalogue de `staff_profiles`, `auth.sessions` et `extensions` sur un clone autorisé. Relire les propriétaires et ACL. Provisionner un login dédié sans droit direct, uniquement autorisé à prendre le rôle `rm_hotel_reception_gateway`, et une clé HMAC d'usage exclusif. Le flag d'Edge et l'armement de l'établissement doivent être actifs ensemble. Le repli révoque l'accès SQL, désarme et expire les preuves en attente. Il conserve les profils, postes, réservations et données d'audit. Définir avec le responsable du traitement la durée de conservation des traces et la purge des preuves périmées avant activation.

## Scénario et suites séparées

`node tests/postgres/lf366-hotel-reception-pin.cjs` lance PostgreSQL jetable sans réseau. Le job PostgreSQL de Mission 3 l'appelle depuis le script npm existant. La résolution d'identité côté GoTrue est simulée dans ce scénario. L'autorisation du profil Responsable, le lien à la session Auth, les ACL, l'association concurrente à usage unique, les refus inter-établissements, les plafonds, les rotations et révocations sont exécutés en SQL. Une recette distincte devra éprouver GoTrue réel, le raccord Edge et deux appareils Hôtel sur un laboratoire isolé autorisé.

- Notifications personnelles : stocker lecture, archivage et masquage par établissement, employé et événement. Le statut partagé antérieur ne fixe pas les compteurs personnels. Conserver l'événement d'origine et la réservation.
- « 15 min de plus » Manager : chantier séparé. Revalider la capacité et la version au moment de l'action explicite. Ne jamais déplacer ni libérer automatiquement un client installé.

## Compatibilité du parcours DEV publié

L’association accepte le collage direct du code opaque et temporaire émis par le Responsable. Le code se consomme une fois. Le parcours backend ne requiert aucun scan QR. Ajouter un bouton de collage ou une saisie manuelle dans une recette à deux postes, avec anonymisation de toute capture. Le personnel utilise ensuite sa référence de profil et son PIN.

Le composant DEV `ui/reception-desk/desk-profiles.mjs` attend un port avec `profiles/open/close` et un véritable gateway métier par profil. L’hôte ne branche actuellement aucun port. Le backend proposé donne une identité de session et ne publie pas d’annuaire au poste. Le raccord doit traiter ce décalage explicitement. Le chemin minimal garde une référence de profil distribuée par le Responsable. Brancher l’annuaire ou les opérations LF391 exige une autorisation et une recette propres à ce périmètre. Les rôles Serveur, Accueil Restaurant, responsable métier et compte partagé restent séparés.

**Choix recommandé avant ouverture du volet Responsable** : exiger une assurance MFA `aal2` attestée côté serveur pour la gestion des identifiants Hôtel. Le prototype vérifie déjà l’identité GoTrue, la session et le rôle tenant. Il accepte actuellement un Responsable avec une session authentifiée sans contrainte AAL. Tester qu’une session AAL1 est refusée et qu’une session AAL2 active de l’établissement autorisé réussit. Le PIN personnel du poste conserve son audience et son cycle distincts.

La [recette PostgreSQL/GoTrue jetable](https://github.com/DylanL-Dev/RestoManager/blob/eb3b924bf3983cb296d06f569eb29cc978cd62f8/docs/audits/LF366_PIN_HOTEL_RECETTE_GOTRUE.md) s’applique aux mêmes blobs SQL/Edge. Elle devra vérifier le refus du bearer Responsable après logout GoTrue réel, l’isolation et la révocation sur deux postes. Le shell Cloud est bloqué par manque de place. Le job PostgreSQL de Mission 3 simule GoTrue. Le job Supabase isolé exécute en plus le scénario dédié avec GoTrue réel et les deux contextes de poste. Les deux résultats doivent être lus séparément.

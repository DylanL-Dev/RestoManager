# LF-EMAIL-02 — confirmation de réservation et rappel une heure avant

Issue #402. Base DEV exacte `e64a69cdfe61da2ae874d11cc28ae04f91ef13bf`. Branche `claude/lf-email-02-reservation`.

**Préparé et testé en local. Rien n'est déployé, planifié ni activé. Aucun e-mail réel n'a été envoyé. L'expéditeur reservation@livefloor.fr n'est pas opérationnel tant qu'une livraison réelle n'a pas été constatée.**

## Ce que fait le lot

- **Une seule file :** `private.rm015_mail`, avec son bail, ses reprises et sa clé d'idempotence. Aucun second système.
- **Huit messages :** confirmée, modifiée, annulée, en attente, refusée, expirée, mise à jour par l'établissement, rappel. Chacun a une version HTML et une version texte.
- **Modèles #403 :** la coquille est compilée depuis la bibliothèque au commit `90ade928`. La confirmation et le rappel obtenus sont identiques ligne à ligne à ceux de la bibliothèque, avec les mêmes données fictives. Seule différence depuis : le titre du rappel est « C’est bientôt l’heure », choisi par Dylan le 29/12. Les messages en attente, refusés, expirés et mis à jour reprennent les mêmes composants ; leurs textes sont nouveaux et restent à valider.
- **Rappel H−1 :** proposition SQL distincte, non appliquée.

| Fichier | Rôle |
| --- | --- |
| `supabase/functions/_shared/lf-reservation-mail.mjs` | Contenu des huit messages, contrôles, échappement |
| `supabase/functions/_shared/lf-reservation-shell.mjs` | Coquille HTML générée, sans MJML à l'exécution |
| `scripts/email/build-reservation-shell.mjs` | Génération et contrôle de la coquille |
| `supabase/functions/_shared/rm015-mail.mjs` | Worker existant : réglages vérifiés avant la file, rappel, erreurs du transport |
| `supabase/functions/rm015-mail/index.ts` | Raccord, toujours désactivé par défaut |
| `supabase/proposals/lf-email-02-reminder/` | SQL du rappel et retour arrière |
| `tests/lf-email-02.test.cjs`, `tests/postgres/lf-email-02-reminder.cjs` | Tests |
| `tests/postgres/rm015-profile.cjs` | Une ligne : lance le test PostgreSQL du rappel dans la CI existante |

## Règles du rappel

- **Fenêtre :** entre 60 et 30 minutes avant l'heure réservée. Plus tard, il est abandonné. Le seuil de 30 minutes est mon choix, à valider.
- **Heure :** calculée sur l'instant réel. Le changement d'heure et minuit ne la décalent pas. L'heure affichée est celle de Paris, seul fuseau géré par le moteur de réservation.
- **Une fois par heure réservée :** une note ou une table modifiée ne provoque pas de second rappel. Un report en provoque un nouveau, une heure avant la nouvelle heure.
- **Jamais envoyé si :** annulation, arrivée, installation, demande en attente, adresse absente, réservation faite ou changée moins d'une heure avant.
- **Dernière relecture :** juste avant l'envoi, pour tous les messages. Seul un accord explicite de la base autorise l'envoi. Une erreur ou une réponse absente reporte le message, sans contacter le transport. Une annulation dans les instants qui suivent peut encore croiser le message.
- **Le garde-fou de 23 heures est conservé :** la ligne de rappel n'est créée qu'à H−1, comme demandé dans #402.

## Couper les rappels

`RM015_REMINDERS_ENABLED` doit valoir exactement `true`. Toute autre valeur bloque les rappels à trois endroits, sans toucher aux confirmations :

1. aucun nouveau rappel n'est créé ;
2. la base ne sert pas les rappels déjà en file ;
3. le worker relit le réglage juste avant l'envoi. Un rappel déjà réservé n'est ni envoyé ni marqué.

**Reprise :** si le rappel est réactivé plus de 30 minutes avant l'heure réservée, il part une seule fois. Sinon il est abandonné.

## Protection des données

La proposition SQL limite ce que la base donne au worker : prénom, adresse e-mail, référence, date, heure, couverts, droits, nom, adresse et téléphone de l'établissement. Ni note, ni allergie, ni chambre, ni téléphone du client. Le worker refuse une base sans cette proposition.

Le lien personnel garde son format actuel. Le worker n'accepte que le projet Supabase DEV et les origines exactes de `RM015_ALLOWED_ORIGINS`, déjà utilisées par la réservation publique. Images, lien et pages légales doivent venir d'une de ces origines. Le transport n'appelle qu'une seule adresse, celle de Resend, et refuse les redirections. Pas de pixel, pas de lien traceur.

## Pannes

- Une réservation ne dépend jamais de l'e-mail : le worker est séparé.
- Un réglage manquant répond 503 avant toute lecture de la file. Aucun message n'est consommé.
- Une clé ou un domaine refusé (401, 403) laisse le message en attente. Avant ce lot, il était marqué en échec définitif.
- Une base sans la proposition SQL est refusée (503) avant toute lecture de la file. Le worker et le SQL doivent donc être installés ensemble, dans n'importe quel ordre, envois coupés.
- Une panne du rappel n'empêche pas les confirmations de partir.
- Le compteur `delivered` du worker signifie « accepté par le transport », pas « reçu ».

## Resend ou SMTP o2switch

| | Resend, déjà prévu dans le code | SMTP o2switch |
| --- | --- | --- |
| Coût | Offre gratuite : [100 e-mails par jour](https://resend.com/pricing), 3 000 par mois [selon sa documentation](https://resend.com/docs/knowledge-base/resend-sending-limits) | Inclus dans l'hébergement, à confirmer sur le contrat |
| Limite | 100 par jour en gratuit | [CGV](https://www.o2switch.fr/cgv/) : 20 000 par jour pour l'envoi automatisé ; aucun plafond horaire officiel trouvé |
| Doublons | [Clé d'idempotence conservée 24 h](https://resend.com/docs/dashboard/emails/idempotency-keys) | Aucune clé : une coupure après l'envoi peut créer un doublon |
| Depuis une fonction Edge | HTTPS | [Ports 25 et 587 interdits](https://supabase.com/docs/guides/functions/limits) ; 465 [signalé fonctionnel](https://github.com/supabase/supabase/issues/21977), sans garantie |
| Code | Prêt et testé avec un transport simulé | Client SMTP à écrire |
| Domaine | Enregistrements DNS à ajouter | Boîte et DNS à vérifier |

**Recommandation : Resend en offre gratuite pour le pilote.** Il évite les doublons et ne demande aucun nouveau code. Au-delà de la limite, il faudra choisir une offre payante ou o2switch.

**Charge pour 100 e-mails par jour, tous établissements confondus** (calcul, pas une mesure) :

| Cas, par réservation avec adresse | E-mails | Réservations par jour |
| --- | --- | --- |
| Confirmation et rappel | 2 | 50 |
| Avec un cinquième de modifications ou d'annulations | 2,2 | 45 |
| Groupes : attente, confirmation, rappel | 3 | 33 |

Un hôtel rempli peut donc atteindre la limite à lui seul. Une fois la limite atteinte, un message est retenté huit fois au plus, sur environ deux heures, puis abandonné : **des confirmations seraient perdues jusqu'au lendemain.** Il faut suivre ce compteur avant d'ouvrir à un deuxième établissement. Le worker traite cinq messages par appel : à un appel par minute, 40 rappels pour la même heure partent en huit minutes environ.

Ces informations viennent de recherches web, pas d'un essai. Je n'ai pas pu lire le DNS public de `livefloor.fr` : l'accès est bloqué depuis mon environnement. L'état SPF, DKIM et DMARC est donc inconnu.

## Tests exécutés

- `node tests/check-syntax.cjs` : 503 fichiers, 0 échec.
- `npm test` : 910 réussis sur 913, 0 échec, 3 ignorés, puis 18 sur 18. Un des ignorés est le contrôle de la coquille, car #403 n'est pas dans DEV ; je l'ai lancé à part, il passe.
- `node --test tests/lf-email-02.test.cjs` : 15 réussis, 1 ignoré (le même).
- `node tests/postgres/lf-email-02-reminder.cjs` : 18 sur 18, PostgreSQL 17 jetable sans réseau, vraie file et vrai worker, transport simulé. Cinq protections retirées une à une : le test échoue à chaque fois.
- `deno check` 2.5.6 sur les deux fonctions : réussi.
- Rendu Chromium : ordinateur, téléphone, sombre, images bloquées. Aucun débordement.

## Blocages avant activation

1. **Rien ne déclenche le worker.** Il faut un appel chaque minute, pour la confirmation comme pour le rappel. Option sans coût ni secret en base : une tâche cron o2switch qui appelle la fonction avec son secret, à confirmer avec Alfred. L'autre option, `pg_cron` et `pg_net`, demande Vault.
2. **Images :** les icônes sont dans #403, non fusionnée. Il faut les servir depuis l'origine du portail (`RM015_EMAIL_ASSET_BASE`). Sans images, le message reste lisible.
3. **Domaine et expéditeur :** DNS et réglages à faire par Dylan ou Alfred, puis un vrai essai vers une boîte de test.
4. **Droits SQL :** la proposition et son retour ne modifient aucune appartenance de rôle. `CREATE` est ajouté seulement s'il manque, puis retiré. L'installateur doit déjà pouvoir prendre le rôle `rm015_public_writer`, sinon le script s'arrête. Testé aussi avec un installateur non superutilisateur.
5. **Ordre :** garder `RM015_EMAIL_ENABLED` coupé, installer le SQL et la fonction, puis activer les confirmations et enfin `RM015_REMINDERS_ENABLED`.
6. **Messages déjà en file :** ceux de moins de 23 heures partiraient dès l'activation. À vérifier avant d'activer.
7. **Pages légales :** les liens pointent vers celles du portail, encore à valider juridiquement.

## Données absentes, non inventées

- **Logo de l'établissement :** le profil public n'a pas ce champ. Les initiales le remplacent.
- **Ancien créneau d'une modification et auteur d'une annulation :** la file ne les fournit pas. Le message montre le créneau actuel et dit seulement que la réservation est annulée.
- **Réservations saisies par l'équipe :** elles ne passent pas par cette file. Elles ne reçoivent ni confirmation ni rappel.
- **Adresse e-mail :** elle est facultative sur le portail. Sans adresse, aucun message.

## Non vérifié

Gmail, Outlook et Apple Mail réels, délivrabilité, réponse aux messages, état actuel de la fonction SQL sur DEV. Sa définition dans les migrations a la même empreinte que celle relevée sur DEV le 24/12 dans #402 (`b57b150df39050bc35921bd3db3f59c7`). La proposition s'arrête d'elle-même si cette fonction a changé.

## Retour arrière

Désactiver `RM015_EMAIL_ENABLED` et `RM015_REMINDERS_ENABLED`, appliquer `v1.ROLLBACK.sql`, puis republier l'ancienne fonction. L'historique des rappels est conservé. Tant que rien n'est activé, retirer la PR suffit.

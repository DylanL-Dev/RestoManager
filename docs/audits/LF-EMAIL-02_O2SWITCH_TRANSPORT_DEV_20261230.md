# LF-EMAIL-02 — transport o2switch DEV, brouillon du 30/12/2026

**Décision Dylan du 30/12 : abandon de Resend, utilisation de l'hébergement o2switch existant.** Ni compte Resend, ni coût supplémentaire autorisé, ni email réel, ni intervention sur cPanel, DNS, Supabase hébergé ou PROD. Ce dossier complète uniquement #403/#436. Base d'assemblage locale des deux lots `64f05543` (DEV `73e38ea`), sans modification de leurs branches. L'intégration finale doit encore être réalignée avec DEV au moment de la PR.

## Architecture retenue

- Le portail, les huit modèles, la file SQL existante `rm015_mail_v1`, le protocole 2, la confirmation et les rappels H−1 restent inchangés. Le worker vérifie le protocole, réclame les messages, puis revalide chaque ligne avant transmission. Aucun accès direct à la base depuis o2switch.
- Le worker Edge DEV sélectionne uniquement `o2switch`. Il appelle l'URL HTTPS fixe proposée `https://mail-dev.livefloor.fr/relay.php` avec un corps JSON borné, un identifiant déterministe de tâche, une date UTC et un HMAC SHA-256. Délai maximal 12 s, aucune redirection, seul succès avec reçu conforme. HMAC valide au plus ±90 secondes, comparaison constante, pas de clé dans le corps ni dans l'URL.
- Le relais PHP 8.1+ (préférer 8.3 ou version maintenue disponible) utilise le MTA local d'o2switch via `mail()`. Selon [la documentation o2switch](https://faq.o2switch.fr/guides/emails/serveurs-smtp-sortant/), les messages émis depuis leur hébergement mutualisé passent par leur infrastructure sortante dédiée. **La compatibilité PHP/MTA et la signature DKIM de notre domaine doivent être réellement vérifiées sur l'hébergement.** Un `true` PHP signifie seulement [accepté pour livraison](https://www.php.net/manual/fr/function.mail.php), pas arrivé en boîte. Aucun identifiant SMTP ni clé Supabase service role n'est nécessaire sur le relais.
- Ce choix évite la connexion SMTP directe depuis Supabase Edge : [ports 25 et 587 refusés par la plateforme](https://supabase.com/docs/guides/functions/limits), port 465 non vérifié dans ce contexte. Si le MTA local refuse l'expéditeur ou ne signe pas correctement, conserver OFF et étudier séparément SMTP TLS 465 depuis **o2switch** (ex. bibliothèque éprouvée et version verrouillée), sans changer de prestataire automatiquement.
- La [tâche cron cPanel](https://faq.o2switch.fr/cpanel/outils-avances/tache-planifiee-cron/) proposée exécute un script PHP CLI privé chaque minute, appelant l'Edge DEV fixe. Le verrou `flock(LOCK_EX|LOCK_NB)` empêche le chevauchement ; timeout 90 s, TLS vérifié, aucune redirection, retour borné et journal agrégé. Les alertes mail automatiques du cron ne sont pas nécessaires. Le H−1 est décidé par le worker SQL, pas par l'horloge de cPanel.
- Actuellement relais et cron sont sur OFF par défaut ; l'Edge reste OFF tant que `RM015_EMAIL_ENABLED` n'est pas exactement `true`, que le fournisseur n'est pas `o2switch`, ou que les réglages nécessaires ne sont pas présents. L'Edge et le relais contrôlent indépendamment **une seule adresse de test explicitement autorisée**, avec limite DEV locale 10 par jour (plafond configurable 20). Une adresse non autorisée n'est ni envoyée ni acquittée ; la réservation de file expire selon le contrat existant, et le cron se bloque sur un marqueur privé jusqu'à intervention. Pas de client réel, pas de secours Resend. Le helper Resend historique reste exporté dans le module de base pour ses anciennes suites de régression mais n'est plus raccordé au point d'entrée.
- La date du H−1, l'encodage HTML et texte, liens de gestion, droits de modification/annulation, confidentialité et huit types de mails sont déjà gérés en #436. Pas de nouveau stockage de notes, allergies, chambre ou téléphone client. Le précontrôle doit vérifier l'origine des liens et ressources de #403 réellement servies en DEV.

## Idempotence — ne pas confondre réception et envoi

L'identifiant de tâche de la file est stable. Le relais utilise un condensat SHA-256 de cet identifiant comme nom de fichier et reçu. L'empreinte du contenu est un HMAC sous une **clé de registre indépendante**. Le registre ne conserve ni adresse, ni contenu, ni URL privée, ni identifiant brut, ni clé. Il contient seulement empreinte, état `sending`/ `accepted`; compteur quotidien sans PII. Répertoire 0700, fichiers 0600, hors docroot. Un verrou global, un fichier temporaire privé, écriture contrôlée + `fflush` + `fsync` et renommage atomique réservent l'identifiant **avant** l'appel non-idempotent du MTA.

- Si le MTA accepte et le reçu est enregistré, un rejeu identique retourne le même reçu sans resoumettre.
- Corps modifié sous le même identifiant : conflit terminal.
- Réservation de l'identifiant mais résultat MTA inconnu/crash/appel refusé : **UNCERTAIN, aucune resoumission automatique**. Le worker enregistre cet échec terminal ; le cron remonte le compteur `uncertain`. L'opérateur contrôle le journal de remise/boîte et ne recrée pas une tâche automatiquement. Ce compromis évite les doublons en cas de réponse ambiguë, mais peut laisser un email non livré en attente de vérification humaine.
- Si l'Edge perd la réponse HTTP, il réessaie la même tâche et le même identifiant ; le relais retourne le reçu existant, ou UNCERTAIN si l'acceptation n'est pas prouvée.
- La persistance doit être locale et durable, non un montage réseau aux verrous incertains. Une panne brutale/disque restauré à un ancien instant peut perdre le registre (le renommage PHP ne constitue pas un engagement distribué avec le MTA). Aucun « exactement une fois » garanti en cas de sinistre disque. Ne jamais effacer/remettre à zéro le registre pour débloquer un envoi ambigu ; garder une sauvegarde privée et fraîche et vérifier la cohérence avec la file. Définir une rétention après l'expiration de toute tâche/récupération et accord de l'utilisateur ; aucune purge automatique prévue dans ce brouillon DEV.

## Fichiers et installation préparatoire — rien d'appliqué à l'hébergement

Layout **proposé** avec docroot dédié, en adaptant les chemins absolus à cPanel (pas dans le docroot vitrine, app, réservation ni preview). Ne jamais déployer le répertoire source `ops/` en entier dans un public_html.

```
/home/UTILISATEUR/mail-dev.livefloor.fr/        (docroot dédié)
    relay.php                          (fichier public unique)
/home/UTILISATEUR/livefloor-mail-dev-private/  (0700)
    relay-core.php                     (0600)
    config.php                         (0600, copié de config.example.php, valeurs secrètes)
    cron.php                           (0600)
    state/                             (0700, aucun accès web, aucune synchronisation publique)
```

Le relais exige le frère privé exact de son docroot, le chemin du fichier de configuration hors docroot, mode privé, `DOCUMENT_ROOT` réel absolu, état d'environnement DEV, HTTPS vu côté serveur, hôte exact. Aucun header de redirection n'est cru. Si le root cPanel réel n'est pas le sibling proposé, adapter explicitement le point d'entrée en brouillon et le tester plutôt que modifier les chemins au hasard.

### Séquence et autorisations distinctes

1. **Lecture seule** : confirmer que l'offre o2switch existante comprend PHP CLI, `mail()`, fsync, curl et cron sans supplément ; retrouver la zone DNS autorisante. Le MX public `livefloor.fr` a été confirmé vers `mail.livefloor.fr` par Alfred le 30/12 ; le résultat TXT n’a pas pu être obtenu, SPF/DKIM/DMARC et remise réelles non vérifiés. Confirmer l'existence de la boîte `reservation@livefloor.fr`, le serveur local sortant et les éventuels quotas/règles d'envoi applicables au contrat ; ne promettre aucun volume illimité. Consulter MX, SPF, DKIM et DMARC effectifs et outils cPanel [Email Deliverability](https://faq.o2switch.fr/cpanel/emails/). Ne pas modifier le SPF existant ni créer un deuxième SPF ; ne jamais désactiver proxy ailleurs ou écraser anciens MX/records pour faire fonctionner le mail.
2. **Accord distinct DNS/cPanel** : proposer un enregistrement **nouveau et dédié** `mail-dev.livefloor.fr` vers l'hébergement, et son docroot indépendant (HTTPS valide, pas de données réelles). Éviter les autres domaines, redirections et sites existants. Si un nom DNS existe déjà, arrêter et auditer avant toute action. Créer/configurer la boîte d'expéditeur uniquement après validation exacte ; DKIM/SPF/DMARC au cas par cas, sans modification à l'aveugle. Pas d'abonnement.
3. **Accord publication cPanel DEV de fichiers seulement** : vérifier les hashes des fichiers relai/cron, PHP `php -l` sur chacun et harness PHP hors réseau (le harness injecte une MTA fictive). Transférer uniquement les fichiers explicitement prévus, config et état hors webroot, propriétés 0700/0600. `enabled=false`, `cron_enabled=false`, destinataire vide tant que non autorisé. Vérifier qu'une requête anonyme POST échoue et que GET/config/état ne sont jamais servis (aucun secret affiché) ; aucun envoi.
4. **Accord secrets séparé** : générer hors dépôt deux clés de 32 octets aléatoires (hex minuscule), l'une HMAC Edge/relai, l'autre registre local stable ; et un secret worker distinct de 32 octets ou plus (copié dans Edge et cron). `openssl rand -hex 32` peut générer chacun dans un terminal privé, sans stdout partagé/capture. Configurer `test_recipient` et le même `RM015_O2SWITCH_TEST_RECIPIENT` seulement après accord sur l'adresse de test exacte. Aucun service-role, clé de chiffrement des tokens, mot de passe de base ou URL PostgreSQL sur o2switch. Ne pas transmettre de secret dans un chat ou GitHub. Vérifier les réglages désarmés.
5. **Accord préalable intégration #403/#436 corrigée et publication DEV distincte** : intégrer les modèles validés et ressources nécessaires, tester leur origine et CORS/affichage sans activer de transport. Les fichiers PHP et la config exemple ne doivent PAS être publiés par Render ou dans la vitrine : mettre hors racine statique, ou adapter la liste d'exclusion du build DEV si nécessaire (autorisation distincte pour tout changement de configuration).
6. **Accord distinct SQL/Edge DEV** : auditer protocole et empreinte v1 de #436, ré-aligner si nécessaire, préparer installation additive de la proposition H−1 dans DEV uniquement et rollback. Aucun nouveau cron SQL/Vault. Déployer l'Edge worker exact selon procédure existante, pour projet DEV `lykoybacslvmhtzftqsf` seulement avec `verify_jwt=false` déjà prévu pour le secret du worker. Flags :
   - `RM015_EMAIL_PROVIDER=o2switch`
   - `RM015_EMAIL_FROM=reservation@livefloor.fr`
   - `RM015_O2SWITCH_RELAY_URL=https://mail-dev.livefloor.fr/relay.php`
   - `RM015_O2SWITCH_HMAC_KEY` et `RM015_O2SWITCH_TEST_RECIPIENT` seuls réglages nouveaux de transport
   - `RM015_MAIL_WORKER_SECRET` (secret distinct), `RM015_TOKEN_KEYS_JSON` (existant, conservé côté Edge)
   - `RM015_PUBLIC_BASE`, `RM015_EMAIL_ASSET_BASE`, `RM015_ALLOWED_ORIGINS` exacts DEV selon #436
   - `RM015_EMAIL_ENABLED=false`, `RM015_REMINDERS_ENABLED=false` au départ.
   Vérifier file DEV vide et aucune donnée réelle. Le projet/URL origin ou protocole incorrect produit 503 avant accès à la file.
7. **Accord explicite d'envoi d'un seul mail fictif** à l'adresse choisie : préparer une réservation fictive isolée DEV si autorisée dans une recette distincte, activer temporairement le relais et le worker confirm, garder cron et H−1 OFF. Invoquer l'Edge une seule fois depuis cron CLI approuvé ou test manuel ; vérifier résultat agrégé (`delivered=1`, accepté par le MTA), remise cPanel, message réellement reçu (entêtes SPF/DKIM/DMARC pass, expéditeur et liens exacts DEV, version HTML/texte, mobile). Simuler localement réception perdue/rejeu, sans réenvoyer réellement. Réaliser les scénarios H−1 avec réservation fictive et fenêtre réelle de rappel (ou simulation PostgreSQL isolée) : jamais un vrai client.
8. **Accord cron et rappel distinct** : si preuve de confirmation réelle et absence de doublon, autoriser cron toutes les minutes et `RM015_REMINDERS_ENABLED=true` pendant recette fictive bornée. Exemple de commande, **pas à exécuter maintenant** : `/chemin/php /home/UTILISATEUR/livefloor-mail-dev-private/cron.php >> /home/UTILISATEUR/livefloor-mail-dev-private/cron.log 2>&1`. Utiliser le binaire PHP CLI exact de l'offre (vérifier `php -v`, `php -m`) ; log privé agrégé 0600, aucune notification cron automatique sans accord, vérifier taille/rotation et alerte manuelle. Contrôler (blocked, uncertain, failed), délais, charge, envois MTA, non-régression des réservations. Un `blocked.json` interdit tout lancement futur ; ne le retirer qu'après analyse du contenu de la file et autorisation. La mise en service réelle/PROD n'est **pas** couverte par ce brouillon DEV.

### Repli

Couper le cron d'abord, puis `cron_enabled=false`, `enabled=false` sur o2switch et `RM015_EMAIL_ENABLED=false`/ `RM015_REMINDERS_ENABLED=false` côté DEV, vérifier 503/no sends. Conserver la file SQL et le registre privé. Retour au worker/SQL précédent uniquement selon rollback #436 approuvé et vérifier ce qu'il sélectionne ; **ne jamais réactiver Resend**. Ne pas supprimer tâche, boîte, DNS ni journaux sans décision séparée. Préserver la migration et l'accès au portail.

## Tests

- `node --test tests/lf-email-o2switch.test.cjs tests/lf-email-02.test.cjs tests/rm015-gateway.test.cjs` : voir preuve locale dans le résumé de l'agent et le registre. Tests du HMAC et de la portée de l'URL, signature sur bytes exacts, adresse de test, tailles/headers, idempotency key, refus préalable, codes transitoires/terminaux/ambigus, config OFF, blocage destinataire dans worker, aucun secret logging. Tous les appels réseau sont doublés par des fakes.
- `php tests/lf-email-o2switch-relay.php` avec PHP CLI >= 8.1 : harness de rejeu, altération, timestamp, origine HTTPS, adresse, en-têtes, lock, limite quotidienne, échec MTA ambigu, reçu stable, pas de PII en état, MIME. La MTA est une fonction injectée, **aucun mail réellement émis**. Harness automatiquement appelé par le test Node si PHP existe (obligatoire en CI ; [image officielle Ubuntu 24.04 inclut PHP 8.3](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Readme.md)) ; environnement cloud actuel sans PHP CLI/Docker, preuve PHP réelle nécessaire avant publication.
- Aucun compte Resend, DNS, Edge/Supabase hébergé, cPanel, cron, SMTP/MTA réel, mailbox ni envoi n'ont été modifiés ou exécutés.

## Références officielles

- [o2switch — serveurs SMTP sortants](https://faq.o2switch.fr/guides/emails/serveurs-smtp-sortant/)
- [o2switch — tâches planifiées](https://faq.o2switch.fr/cpanel/outils-avances/tache-planifiee-cron/)
- [o2switch — comptes e-mails](https://faq.o2switch.fr/cpanel/emails/adresse-email/)
- [Supabase — limites Edge Functions](https://supabase.com/docs/guides/functions/limits)
- [PHP — mail()](https://www.php.net/manual/fr/function.mail.php), [flock()](https://www.php.net/manual/fr/function.flock.php)

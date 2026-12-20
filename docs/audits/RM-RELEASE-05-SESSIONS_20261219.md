# RM-RELEASE-05-SESSIONS · Sessions personnelles du poste dans l’application réelle

Base DEV `6c7a648` (après #355 et #363). Issue [#366](https://github.com/DylanL-Dev/RestoManager/issues/366). Intègre la maquette [#359](https://github.com/DylanL-Dev/RestoManager/pull/359) dans le poste réel `employee-station.html` et dans Gestion → Mon établissement → Équipe et accès. Le socle de sécurité #355 est réutilisé sans système d’authentification parallèle : passerelle `rm-employee`, origine poste distincte, justificatif de poste, PIN HMAC + bcrypt, plafonds d’essais, sessions de huit heures au plus et bornées au service.

## Parcours livrés

| Besoin | Réalisation | Où |
| --- | --- | --- |
| Écran d’ouverture | « Qui prend le service ? » avec onglets **Restaurant · Réception · Administration** (flèches, Début, Fin). | `ui/employee/rm-employee-session.mjs` |
| PIN à 4 chiffres | Pavé #350 (aucun `<input>`), vérification par la passerelle existante (`/^[0-9]{4}$/`). | inchangé côté serveur |
| Réception / Administration | Jamais par PIN : lien vers l’accès protégé existant du site Responsable (`v3-connected.html`, Supabase Auth). | méta `rm-manager-origin` |
| Association sécurisée | 1) sur l’appareil, « Associer avec un compte responsable » ouvre Gestion (`?rm-poste=associer`) ; le Responsable se connecte, nomme le poste et choisit « Associer cet appareil » : code à usage unique (10 min), déconnexion de Gestion sur cet appareil, ouverture du poste avec le code dans le fragment `#pair=` (jamais envoyé au serveur web), lu une fois puis effacé de l’adresse. 2) Depuis un PC : QR code + lien + code, masqués après 2 min. 3) Saisie manuelle conservée. | `rm-employee-manager.mjs`, `rm-employee-station.mjs` |
| Rangs existants | Attribution au rang Live Floor du service courant (inchangé). Les cartes de profil affichent rang et couleur. | `manage` |
| Live Floor / Coup de feu par rang | Parcours #355 inchangés ; le Serveur reste limité à son rang. | — |
| Visibilité globale | Responsable : compte Restaurant existant. **Accueil Restaurant** : nouveau rôle de profil (`host`, déjà prévu par la contrainte de #355) dont le périmètre serveur est tout l’établissement (tables actives des salles actives), en liste, Live Floor et Coup de feu. | `employee-sessions-v2.PROPOSAL.sql` |
| Verrouillage / changement rapide | Bouton Verrouiller, `Alt+V`, verrouillage automatique après 5 min sans interaction : les vues privées sont purgées immédiatement et la reprise ou le changement d’employé attend la confirmation de `close` par le serveur. En cas d’échec, le poste reste bloqué et propose de réessayer ; après actualisation, seule la fermeture en attente peut reprendre, jamais la session précédente. « Changer d’utilisateur » reste accessible. | `rm-employee-station.mjs` |
| PIN bloqué | Après 5 échecs (règle #355), le profil apparaît « PIN verrouillé » sur le poste et dans Gestion ; le Responsable peut le débloquer. | `unlock-profile` |
| Gestion modernisée | Indicateurs, cartes par employé (rôle, rang, connecté, PIN verrouillé), changement de rôle, renommage, réinitialisation et révocation avec confirmation intégrée (plus de `window.confirm`), postes avec état et profil en service, identités de poste disponibles. | `rm-employee-manager.{mjs,css}` |
| Interface | Responsive téléphone / tablette / PC, clair / sombre / système (bouton du poste), charte RestoManager, icônes Lucide 1.79 locales, cibles ≥ 44 px. | `rm-employee-station.css` |

Hors ligne, le comportement #355 est conservé : vues privées purgées, aucune action, aucun PIN vérifié localement, reprise automatique au retour du réseau.

## Contrat serveur ajouté (proposition, non exécutée sur Supabase)

`supabase/proposals/rm-release-05-employee-isolation/employee-sessions-v2.PROPOSAL.sql`, à appliquer **après** `employee-isolation-v1` et `employee-service-v1`, puis seulement ensuite déployer la passerelle :

- `work_scope`, `can_accompany_at`, `snapshot_at` : périmètre `host` = section synthétique « Tout l’établissement » ; périmètre `server` inchangé. Le verrou, la version, l’affectation actuelle et la revérification Coup de feu (`express_check_tables_v2`) de `act` sont inchangés : le moteur de réservation n’est pas modifié.
- `list_profiles` : rôle, nom et couleur du rang du service courant, état verrouillé.
- Surcharge `manage(..., p_role)` : rôle à la création, `set-role` (ferme la session), `unlock-profile`, liste enrichie (rôle, verrouillage, session active, profil en service par poste, identités disponibles). La signature v1 à 7 arguments reste accordée : un gateway plus ancien continue de fonctionner pendant le déploiement.
- Nouvelles fonctions non exécutables par `public`, `anon`, `authenticated`, `service_role`.
- Retour arrière : `employee-sessions-v2.ROLLBACK.sql` rétablit les définitions v1 à l’identique et ferme les sessions Accueil ; `employee-service-v1.ROLLBACK.sql` reste le repli complet.

Passerelle : opérations `set-role`, `unlock-profile`, champ `role` (`server`|`host`) exigé à la création ; `list` renvoie l’adresse du poste (`RM_EMPLOYEE_STATION_ORIGIN/employee-station.html`). Aucune nouvelle variable d’environnement.

## Recette exécutée (environnement cloud isolé, 19/12/2026)

| Commande | Résultat |
| --- | --- |
| `npm run test:syntax` | 357 fichiers, 0 échec |
| `npm test` | 613 pass / 0 fail |
| `npm run test:employee-sessions:postgres` (nouveau) | 6 PASS — PostgreSQL 17 jetable sans réseau |
| `npm run test:employee-service:browser` | 16 PASS (10 historiques + 6 nouveaux), Chromium + PostgreSQL jetable |
| `bash tests/postgres/rm-release-05-employee-isolation.sh` | OK |
| `npm run test:employee-ui:browser` | ok |
| `npm run test:notifications:pwa` | 6 PASS |
| `npm run test:live-floor:browser` | 30 lignes PASS, aucune ligne en échec |

Nouveaux parcours navigateur : écran d’ouverture au clavier et accès protégés ; verrouillage `Alt+V` et bouton (jeton refusé en base après verrouillage, reprise par PIN) ; Accueil Restaurant sur les trois tables et deux salles, en liste et dans le plan ; cinq PIN erronés → profil verrouillé sur le poste et dans Gestion → déblocage → connexion ; verrouillage automatique après inactivité ; association d’un téléphone neuf via l’accès Responsable, code retiré de l’adresse. axe-core : aucune violation grave ou critique sur l’ouverture (clair et sombre), le poste verrouillé, le service téléphone et le panneau Équipe et accès.

Captures (codes et QR floutés) : [`RM-RELEASE-05-SESSIONS_assets/`](RM-RELEASE-05-SESSIONS_assets/) — `RM_SESSIONS_CAPTURES=<dossier> npm run test:employee-service:browser` les régénère.

## Activation sur DEV (Alfred, sur instruction écrite)

1. Appliquer `employee-sessions-v2.PROPOSAL.sql` sur Supabase DEV (après contrôle de la présence de v1).
2. Déployer la fonction Edge `rm-employee` (passerelle 8 arguments).
3. Publier le site Render DEV et l’origine poste (`employee-station.html` et `ui/employee/*`). Vérifier que la méta `rm-manager-origin` du poste pointe vers le site Responsable DEV.
4. Recette physique : téléphone, tablette, PC ; association par QR et par « Associer cet appareil » ; Serveur, Accueil, verrouillage, inactivité, coupure réseau.

## Limites et points non vérifiés

- **SQL non appliqué** : aucune connexion à Supabase DEV ni PROD depuis cette mission. Avant l’étape 1, la passerelle déployée actuelle (7 arguments) continue de fonctionner ; la nouvelle passerelle exige la v2.
- Origine poste DEV, journaux hébergeur et appareils physiques (Safari iPadOS, Android) non vérifiés.
- Après un PIN erroné, le poste ne connaît pas le nombre d’essais restants (le serveur ne le révèle pas, par conception #355).
- Le lien d’association suppose que l’origine poste est enregistrée dans `RM_EMPLOYEE_STATION_ORIGIN` ; à défaut, seul le code manuel s’affiche.
- Le sous-titre de l’en-tête « Équipe et accès » réutilise le style Gestion existant (contraste 4,31:1 sur blanc, antérieur à cette mission).
- Recouvrement avec la PR brouillon #365 (changement de table) sur `rm-employee-station.mjs`, la passerelle et la recette : les fonctions de service ont été laissées en place pour une fusion simple ; la seconde PR intégrée devra fusionner DEV et relancer les recettes employés.

## Correctif de revue #367 (20/12/2026)

- Équipe et Appareils de service : formulaires d’ajout et actions secondaires repliés, état du profil visible, libellé « Nom de l’appareil ». Aucune modification du contrat SQL, du moteur de réservation ni des droits.
- Vérification dédiée : `node --test tests/rm-employee-close-confirmation.test.cjs` (fermeture non confirmée, nouvelle tentative après rechargement) et `CHROMIUM_PATH=<chromium> node tests/browser/rm-employee-management-layout.cjs` (390, 834, 1024, 1440 px, clair/sombre, clavier et confirmation des actions sensibles).
- La recette hébergée reste distincte. Ne pas activer ce candidat sur le site DEV utilisé par le restaurant pour préparer la recette.

## Reprise de la recette hébergée #367 (20/12/2026)

Entre la relecture des profils à 10:36:41 UTC et l’échec à 10:36:52 UTC, le journal hébergé utilise un libellé commun pour `enroll`, l’ouverture du poste et `pair`. Reproduction isolée avec le harnais `ffb6ee29b5bbc99c17609a7055dc89e2583c14b6`, le serveur QA `3fad09af0c940f72ed61c60eca09dcb1809d685c` en boucle locale et les actifs du candidat `51e300d9a24281579cbd42f6ae61e6e7803a22aa` à l’identique. Le poste authentifié répond HTTP 200. Aux deux largeurs (390 et 834 px), `#employeePair` est présent sous un `<details>` fermé. `station()` expire sur l’attente du formulaire visible et aucun `POST pair` ne part. Lorsque le harnais ouvre « J’ai un code d’association », l’attente réussit aux deux largeurs. [Journal hébergé](https://github.com/DylanL-Dev/RestoManager/actions/runs/50613668423/job/156175564386).

`enroll` relève du Responsable. Le contrat v2 délègue au moteur v1 et renvoie un `pairCode` à usage unique après réservation d’une identité libre. Le poste envoie ensuite `pair`, dont la réponse HTTP 200 contient `credential`. Le test navigateur passe par Gestion et par le formulaire manuel des deux postes sur Chromium et PostgreSQL v2 isolés. Il vérifie deux associations HTTP 200, le refus de réutiliser un code, l’ouverture des profils, le changement de profil et l’invalidation de l’ancienne session après actualisation. La correction du harnais consiste à ouvrir le volet et à journaliser séparément les trois étapes pour chacun des deux postes. Les actifs du poste et le contrat v2 sont identiques au candidat initial.

Avant la reprise hébergée, Alfred vérifie la parité des cinq actifs, le challenge Basic, l’absence de la route Administration et l’identité fictive. Dans sa fenêtre dédiée, il contrôle que l’inventaire contient au moins deux identités de poste jamais utilisées, car la révocation ne rend pas une identité disponible pour `enroll`. Le run doit confirmer `enroll`, l’ouverture protégée et `pair` pour chaque poste, la portée Accueil, le retour au choix de profil, le refus HTTP 403 de l’ancienne session et la révocation des fixtures. Après le run, vérifier la fermeture du laboratoire, la restauration des horaires, puis le retour à l’Edge v24 et à SQL v1 selon l’ordre de repli prévu.

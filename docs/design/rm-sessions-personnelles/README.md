# RM-RELEASE-05-SESSIONS-UX — Sessions personnelles à l’ouverture du poste

Maquette interactive **autonome**, DEV uniquement, données **100 % fictives**. Aucun raccordement Auth ni SQL, aucun appel réseau (`connect-src 'none'`), aucun stockage navigateur. Aucun fichier applicatif, jeton commun, réservation ou workflow n’est modifié : tout est dans ce dossier.

## Ouvrir

Depuis la racine du dépôt : `npx http-server -c-1 .` (ou tout serveur statique), puis `/docs/design/rm-sessions-personnelles/index.html`.
La maquette lit **sans les modifier** `ui/tokens.css` (Design System), `ui/employee/rm-employee-ui.css` (composants employés #350 : profils, avatar de rang, pavé PIN, puces, alertes) et `lucide-local.js` (icônes Lucide).

Le bandeau en pointillés **« Commandes de la maquette »** est hors produit : gabarit PC / tablette / téléphone, thème système / clair / sombre, état du poste (associé Tilleuls, associé Brasserie, non associé, révoqué), coupure réseau, inactivité, réinitialisation. **PIN fictif : 2580.**

## Proposition recommandée

1. **Un écran commun « Qui prend le service ? »** avec trois espaces en onglets : **Restaurant · Réception · Administration**. Restaurant par défaut ; ordre stable pour la mémoire musculaire.
2. **Liste des profils** configurés dans *Gestion › Équipe*, affichée **seulement** si le poste est associé, et seulement pour **son** établissement (le poste Brasserie ne montre jamais les profils des Tilleuls). Poste non associé ou révoqué : aucun profil, code d’association et marche à suivre.
3. **Association du poste** par un responsable via l’**accès administrateur protégé existant** (identifiant + mot de passe) : établissement, nom du poste, espaces proposés.
4. **PIN à 4 chiffres** pour les employés, sur poste associé uniquement : pavé tactile + clavier physique, pas de champ `<input>`, seuls des points sont affichés. Erreur annoncée avec les essais restants ; **au 3ᵉ échec le profil est verrouillé** (30 s en maquette, durée réelle à fixer côté serveur) et le responsable peut le débloquer dans Gestion.
5. **Administration jamais par PIN** : onglet dédié qui renvoie à l’accès protégé ; un code à 4 chiffres saisi comme mot de passe est explicitement refusé. Verrouiller une session administrateur la **ferme** (réouverture par l’accès protégé, pas de reprise par PIN).
6. **Session personnelle** avec barre fixe : identité, **Verrouiller** (`Alt+V`, et verrouillage auto après inactivité), **Changer d’utilisateur** (retour au choix, session fermée).
   - **Serveur** : uniquement son rang (tables, arrivées) ; « Tout » absent tant que Gestion ne l’autorise pas.
   - **Accueil Restaurant** : tout l’établissement, tous les rangs, *Passage sans réservation*.
   - **Réception** : arrivées hôtel et *Prévenir le restaurant* ; restaurant en **consultation seule**, **aucune action sur les tables**.
   - **Administration** : Gestion › Équipe et postes (profils, état du PIN, postes associés).
7. **Perte de connexion** : bandeau persistant avec heure de dernière synchronisation ; consultation seule, toutes les actions et la vérification PIN suspendues ; verrouiller reste possible ; reprise automatique au retour du réseau.

## Preuves de parcours

`node docs/design/rm-sessions-personnelles/preuves-parcours.cjs` (après `npm ci` pour axe-core ; dans l’environnement cloud : `PW_CHROMIUM=/opt/pw-browsers/chromium`). Résultat détaillé : [`preuves-resultats.json`](preuves-resultats.json). Captures : [`captures/`](captures/) — préfixe `pc|tablette|telephone` × `clair|sombre`.

Dernière exécution (Chromium 1440×900, 834×1112 tactile, 390×844 tactile, clair et sombre) : **242/242 vérifications réussies**, dont :

| Parcours | Captures |
| --- | --- |
| Écran commun, 3 espaces, onglets aux flèches | `*-01-choix-restaurant` |
| PIN erroné (« Encore 2 essais »), chiffres absents du DOM | `*-02-pin-erreur` |
| Serveur limité à son rang (T1–T4 seulement) | `*-03-session-serveur` |
| Verrouillage `Alt+V` puis reprise par PIN | `*-04-verrouille` |
| Perte de connexion : bandeau, actions désactivées | `*-05-perte-connexion` |
| Accueil Restaurant : 10 tables, tous les rangs | `*-06-session-accueil-restaurant` |
| Réception : aucune action de table | `*-07-session-reception` |
| Administration : accès protégé, PIN refusé, Gestion | `*-08`, `*-09`, `*-10` |
| 3 erreurs → profil verrouillé, `Échap` → retour au choix | `*-11-profil-verrouille` |
| Poste non associé → association → profils | `*-12`, `*-13` |
| Isolation : poste Brasserie / poste révoqué | (vérifications sans capture) |

Vérifié aussi à chaque gabarit/thème : pas de défilement horizontal, cibles tactiles ≥ 44 px, axe-core sans violation grave ou critique, aucune erreur JavaScript, aucun `localStorage`/`sessionStorage`, aucune requête hors serveur local, gabarits 390/834/1280 px appliqués.

## Limites

- **Maquette** : la vérification du PIN, le compteur d’essais, le verrouillage de profil et l’association sont **simulés dans le navigateur**. Dans le produit, tout doit être décidé et journalisé **côté serveur** (contrat de #350/#351/#355, non modifiés ici) ; masquer un bouton n’est pas un contrôle.
- Durées (verrouillage 30 s en maquette, délai d’inactivité simulé par un bouton) et nombre d’essais sont des propositions à valider.
- **Déverrouillage hors ligne impossible** dans cette proposition (le PIN n’est jamais vérifié localement) : à arbitrer avec le métier, car un poste verrouillé pendant une coupure reste bloqué jusqu’au retour du réseau.
- Non vérifié : appareils réels (Safari iPadOS, Android), lecteur d’écran, intégration au plan Live Floor réel, contrat serveur définitif.
- La maquette nécessite les trois fichiers communs listés plus haut ; copiée hors du dépôt, elle perd styles et icônes.
- Le registre `docs/RELEASE_TRACKER.md` n’est pas mis à jour : la mission limite l’écriture à ce dossier.

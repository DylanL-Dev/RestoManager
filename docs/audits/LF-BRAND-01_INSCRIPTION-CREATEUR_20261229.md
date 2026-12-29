# LF-BRAND-01 — Inscription, Créateur et simulation (29/12/2026)

Suite de #428, rattachée à #394 et #317. Base DEV `79131f6`. Brouillon, sans fusion ni publication.

## Fait
- Nom, logo et icône LiveFloor sur `inscription.html`, `creator.html` et `rm0173-simulation.html`.
- Couleurs, titres et champs alignés sur la connexion. Textes et cibles tactiles agrandis.
- **Simulation :** suit maintenant le thème clair ou sombre de l'appareil.
- **Connexion Créateur :** suit aussi l'appareil. La console garde son propre bouton clair/sombre.
- Menu Créateur réduit : symbole seul.

Seuls le HTML de présentation et une feuille neuve changent (`ui/brand/livefloor-signup.css`, inscription et simulation). `creator.html` est dans la publication officielle : ses règles sont donc dans la page, pour n'ajouter aucun fichier aux listes partagées. Aucun script, identifiant, lien, règle CSP ou garde modifié.

## Reste en ancienne marque, hors de ce lot
| Fichier | Texte |
| --- | --- |
| `rm017-register.js` | « Bienvenue sur RestoManager ! », « autorisée par RestoManager » (visibles seulement si le pilote est activé) |
| `creator-auth.js` | message « Fermez les autres onglets RestoManager » |
| `creator-recovery.html` | titre, nom et icône |

Scripts d'authentification et d'inscription : à traiter avec leur version `?v=`, dans un lot autorisé.

## Pages juridiques et publication officielle
Huit fichiers manquent dans `deployment/rm015-site-files.json` :

`legal.html`, `mentions-legales.html`, `cgu.html`, `cgv.html`, `confidentialite.html`, `cookies.html`, `dpa.html`, `legal.css`

Leurs logos et icônes y sont déjà. `tests/lf-legal-manifest.test.cjs` contrôle trois points, sans modifier la liste :
1. les huit fichiers entrent ensemble, jamais en partie ;
2. avec eux, aucun lien ou fichier de ces pages ne manque ;
3. une page encore marquée « PROJET DEV NON CONTRACTUEL » ou « à valider » ne peut pas être ajoutée.

Avant l'ajout : textes validés par Dylan et relus par un juriste, `noindex` retiré si l'indexation est voulue, adresse canonique définie. `login.html` renvoie aussi vers `inscription.html`, absente de la liste : retirer ce lien ou décider de son ouverture. La page `reservation/live.html` ne renvoie pas vers les pages juridiques LiveFloor ; elle affiche les informations saisies par l'établissement.

## Cloudflare Turnstile : vérifications RGPD
Constaté dans le code DEV, sans modification :
- actif sur la réservation en ligne DEV, inactif à l'inscription ;
- le script vient de `challenges.cloudflare.com` et le serveur transmet le jeton **et l'adresse IP** pour contrôle ;
- le portail informe déjà le client et renvoie vers Cloudflare.

D'après l'[addendum Turnstile](https://www.cloudflare.com/turnstile-privacy-policy/), Cloudflare agit pour le compte du site pour bloquer les robots, et comme responsable pour améliorer sa détection. Le [DPA client](https://www.cloudflare.com/cloudflare-customer-dpa/) est un contrat général. Lus par extraits de recherche : à relire dans leur version en vigueur.

| À vérifier | Par |
| --- | --- |
| Titulaire du compte, offre et DPA accepté | Dylan |
| Rôles : établissement, Web Labs, Cloudflare, et la part propre à Cloudflare | Juriste |
| Ajout à la liste des sous-traitants et à l'annexe de chaque établissement | Dylan et juriste |
| Transferts hors EEE et garanties | Juriste |
| Cookie `cf_clearance` : confirmer que l'option « pre-clearance » est désactivée | Alfred |
| Nécessité de transmettre l'adresse IP | Alfred et juriste |
| Mesure réelle des enregistrements sur l'appareil, puis mise à jour de `cookies.html` | À planifier |

## Vérifications locales, données fictives
`npm test` 872 + 17, 0 échec. Nouveau test `lf-brand-01-surfaces` : 4 largeurs, clair et sombre, WCAG 2.1 AA, parcours d'inscription jusqu'au récapitulatif (compte toujours impossible à créer) et simulation. Suites existantes réussies : inscription, pilote, simulation, connexion et console Créateur, assistance, CSP.

Limites : connexion Créateur neutralisée dans le nouveau test, pas d'appareil physique, ni Safari ni Firefox.

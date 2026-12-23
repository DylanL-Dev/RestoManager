# Site vitrine LiveFloor (ex-RestoManager) — prototype motion design

Page unique et autonome (`index.html`) qui présente LiveFloor (nouveau nom de RestoManager) aux restaurateurs.
Aucune donnée réelle, aucun appel à Supabase : tous les noms, chiffres et réservations des écrans sont fictifs (choix de Dylan : pas de mention « fictif » ou « démo » à l'écran, pour un rendu professionnel).

Aperçu en ligne (privé, côté Claude) : https://claude.ai/artifact/Vq3x4Vi1ARsTotxbN3mdL1

## Statut

Prototype validé visuellement par Dylan sur PC. Pas de mise en production sans sa validation.

LF-BRAND-01 (#394, mission RM-LF-BRAND-VITRINE) : nom public uniformisé « LiveFloor » (sans espace, L et F capitales), signature « LiveFloor, une solution Web Labs » en pied de page, mention « Informations légales en préparation » (aucun lien juridique tant que LF-LEGAL-02 n'est pas validé), métadonnées de prévisualisation privée (`noindex, nofollow`) et icône d'onglet reprenant le logo. Page à thème sombre unique (`color-scheme:dark`) : rendu identique quel que soit le mode clair/sombre du système.

## Dépendances

- GSAP 3.12.5 + ScrollTrigger : animations au scroll et sections épinglées — hébergés dans `vendor/` (règle RM-SEC-03 : aucun code chargé par CDN public ; voir `vendor/README.md`)
- Lenis 1.1.13 : scroll fluide sur PC — `vendor/`
- Google Fonts : Unbounded (titres), Inter (texte), Caveat (le cahier manuscrit)

Si une librairie ne charge pas, ou si l'utilisateur demande « réduire les animations », la page s'affiche en version statique lisible (branche `reduce || !window.gsap` du script).

## Structure (ordre de la page)

| id / classe | Section | Mobile (≤ 760 px) |
|---|---|---|
| `#top` | Hero + aperçu animé de l'interface V3 (`.rmx-*`) | affiché |
| `.marq` | Bandeau défilant (vitesse liée au scroll) | affiché |
| `#terrain` | « Conçu sur le terrain » + preuves (300 couverts, 30 arrivées) + ligne de temps | affiché |
| `#pour-qui` | Indépendants / hôtels | affiché |
| `#reception` | Côté réception, d'après la maquette RM-RECEPTION-UX #360 (5 étapes épinglées : suivi, nouvelle réservation avec créneaux et alternatives, disponibilités, notifications, rôles). Aucune table côté réception. | affiché |
| `#en-ligne` | QR code → réservation sur iPhone → notification (épinglée) | affiché |
| `#arrivees` | Suivi des arrivées + seuil conseillé (curseur utilisable) | masqué |
| `#coup-de-feu` | Mode Coup de feu, 5 étapes (épinglée) | affiché |
| `#equipe` | Profils de l'équipe d'après RM-RELEASE-05-SESSIONS #366 (qui prend le service, code personnel, mon rang / je l'accompagne, verrouillage, gestion équipe et accès) | masqué |
| `#temps-reel`, `#intelligence`, `#plan`, `#avant-apres`, `#fonctions`, `.fill`, `#stats`, `#partout`, `#demarrer` | Détails | masqués |
| `#more` | Mobile uniquement : bouton « Voir toutes les fonctionnalités » → liste de 10 cartes | mobile seulement |
| `.end` + barre `#sticky` | Appel à l'action « Essayer » | affiché |

Sur PC et tablette tout est affiché. Sur mobile, les sections marquées `full` sont masquées et résumées par la liste `#feat`.

## Pièges déjà rencontrés (à garder en tête)

1. **Collisions de noms de classes.** La page est un seul fichier CSS : une classe courte (`.ch`, `.k`, `.ok`, `.c1`…) utilisée dans deux sections casse l'autre. Préfixer toute nouvelle classe par sa section (`cf-`, `rmx-`, `qrc`…).
2. **ScrollTrigger** : créer les sections épinglées dans l'ordre du document ; `ignoreMobileResize:true` (sinon la barre d'adresse mobile fait sauter la page) mais garder le recalcul au redimensionnement sur PC.
3. **Hauteurs stables** : un texte qui change en boucle ne doit pas changer de nombre de lignes (sinon tout le bas de la page bouge pendant la lecture).
4. **Ponctuation française** : espace insécable avant `? : ! ;`.
5. **Débordement horizontal** : les états de départ des animations (`.tl`, `.au` x:±80, `.pop.resa` xPercent:60) élargissaient la page sur tablette et téléphone. `#terrain`, `#pour-qui` et `#plan` sont rognés en `overflow-x:clip` jusqu'à 1200 px (largeur où ces sections occupent tout l'écran, donc rognage invisible). Entre 1201 et ~1366 px un débordement de 13 à 99 px subsiste mais n'est atteignable ni à la molette, ni au clavier (la fenêtre hérite du `overflow-x:clip` du `body`).

## À faire pour la mise en ligne

1. **Service worker (`sw.js`) — obligatoire.** Le `fetch` actuel renvoie `v3-connected.html` (l'app connectée) comme page hors ligne pour toute navigation sous `ROOT`. Exclure `site-vitrine/` comme le portail public :
   `isPublicPortal(path)` → ajouter `|| path.startsWith(ROOT+'site-vitrine/')`. Mettre à jour la version du cache.
2. Vérifier les liens « Essayer » (actuellement `https://dylanl-dev.github.io/RestoManager/`) et « Se connecter » (en-tête et pied de page, actuellement `https://dylanl-dev.github.io/RestoManager/login.html`). À mettre à jour si l'adresse change avec le nouveau nom. Cibles historiques conservées volontairement (LF-BRAND-01) : aucune nouvelle route LiveFloor n'est encore officiellement validée.
3. Tester sur un vrai téléphone (iOS et Android) : sections épinglées, bouton « Voir toutes les fonctionnalités ».
4. Plus tard : remplacer les écrans reconstitués par les vrais écrans si besoin, et ajouter le QR code réel quand la page de réservation publique est prête (l'actuel est décoratif, non scannable).

## Ce qu'il ne faut pas faire

- Ne pas brancher la page sur les vraies données (Supabase, réservations) : c'est une vitrine.
- Ne pas annoncer de prix, d'avis clients ou de chiffres non fournis par Dylan.

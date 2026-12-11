# RM-DESIGN-01 — Analyse UX/UI globale et livraison 1 (DS-0 + A11Y-1)

Date : 10/12/2026 · Auteur : Claude · Branche : `claude/rm-design-01` · Issue : #317 · Base : DEV `19adc8c` (après fusion de #315)

Distinction : les constats ci-dessous sont des **faits vérifiés** (grep/regex sur le code, tests exécutés) sauf mention « estimation » ou « hypothèse ». Aucune interface de l'application de service n'a été vérifiée avec un vrai backend (Auth/RLS/Realtime non validés).

## 1. Cartographie

| Surface | Fichiers | Statut |
|---|---|---|
| Application de service (Restaurant, Réception, Mode complet) | `v3-connected.html` (118 Ko, 56 scripts, 17 CSS, 12 `<style>` inline ≈85 Ko), `service-v3*.js/css` | actif |
| Mode Coup de feu | `service-v3-express.*`, `rm-coupdefeu.*` (≈115 Ko) | DEV + `fb_admin` |
| Live Floor | `rm-livefloor*` (PR #315, fusionnée) | DEV |
| Console Créateur | `creator.html`, `creator-*.{js,css}` | actif |
| Connexion / inscription | `login.html`, `inscription.html`, `rm017-*` | actif / DEV |
| Réservation publique | `reservation/*` (démo + connecté), `service-v3-public-booking.*` | actif |
| Pages légales | `legal.css` + 7 HTML | actif |
| Pages commerciales | aucune (`index.html` = redirection) | — |
| Legacy / doublons | `service-v3.html`, `service-connected.*`, `v3-mobile-verification-20261109.html`, `service-v3-mobile-nav.js`, `service-v3-rush.js`, `service-v3-walkin.js`, `service-v3-report-pdf.js`, `v3-quick-actions.js` | **non traité** (CLEAN-1, autorisation requise) |

Navigation : routeur par hash (`service-v3-screens.js`), ≈40 globals `window.Resto*`. Rôles distingués par des `if` dispersés.
Parcours (**estimation** tirée du DOM) : créer une réservation 8–12 interactions ; walk-in 4–6 ; placement en mode complet 3–5 ; changement de mode 1–2.

## 2. Constats design system
- ≥ 6 jeux de jetons indépendants ; le préfixe `--rm-` désigne 5 jeux différents (11 collisions, ex. `--rm-ink` `#12352b` vs `#17382d`).
- ≈ 3 850 couleurs hex en dur pour 1 225 `var()` ; vert de marque en ≥ 8 variantes ; 30 font-size px, 57 rayons, 177 ombres, 42 z-index (jusqu'à 2147483647), 79 durées ; ≈ 3 150 `!important` ; 73 breakpoints distincts (desktop-first).
- Aucun composant générique (`.btn`, `.card`, `.badge`, `.modal`) ; ≈ 45 overlays/dialogs ad hoc ; 22 états vides ; toasts dispersés.
- 3 mécanismes de thème (staff `data-theme`, portail `rm-portal-theme`, Créateur `data-creator-theme`) ; l'app de service gère le sombre par 241 règles en hex.
- Aucune police livrée (Inter déclarée seulement) ; poids fractionnaires sans effet.
- Base la plus mûre : jetons de `reservation/portal.css`. `docs/ui-library/` ne contenait qu'un document (cartes de créneaux).

## 3. Accessibilité et responsive
Points forts : 168 `:focus-visible`, 589 `aria-*`, `lang="fr"` partout, Lucide unique, 13 tests axe, 9 `showModal()` natifs.
Défauts : 19 cibles tactiles < 44 px sans `pointer:coarse` ; 159 textes à 11 px et 68 à 10 px ; contraste `.rmBookingNoFlag` ≈ 2,15:1 ; 4 CSS animés sans `prefers-reduced-motion` ; pas de skip link (login, Créateur, app) ; `v3-connected.html` utilise `env(safe-area-inset-*)` sans `viewport-fit=cover` (à vérifier sur appareil) ; `service-v3-quick-release.js` : `aria-modal` sans Escape ni piège Tab ; app complète non couverte par axe.

## 4. Backlog priorisé
| Lot | Contenu | Prio | Impact | Complexité | État |
|---|---|---|---|---|---|
| DS-0 | `ui/tokens.css`, `foundations.md`, test de contrat | P0 | Élevé | Faible | **livré (cette PR)** |
| A11Y-1 | cibles 44 px, contraste, reduced-motion, skip links, focus dialogue | P0 | Élevé | Faible | **livré (cette PR)**, voir limites |
| DS-1 | jetons sur le reste des surfaces isolées + résolution des collisions `--rm-*` | P1 | Moyen | Moyenne | à faire |
| DS-2 | composants : modale/feuille, toast, badge, bouton, état vide ; 1 dialog pilote | P1 | Très élevé | Élevée | à faire |
| DS-3 | app de service : sortir les 12 `<style>` inline, sombre par jetons, réduire les `!important` | P1 | Très élevé | Élevée | Claude, après coordination avec Alfred/Codex |
| RESP-1 | converger les breakpoints, axe + captures sur l'app complète (cf. #246) | P2 | Moyen | Moyenne | à faire |
| UX-1 | raccourcir la création de réservation, remplacer les `type=date/time` natifs restants | P2 | Élevé | Moyenne | après DS-2 |
| BRAND-1 | livrer Inter localement ou retirer la déclaration ; glyphes → Lucide | P2 | Moyen | Faible | à faire |
| CLEAN-1 | fichiers legacy | P2 | Moyen | Faible | **non autorisé pour l'instant** |

## 5. Livraison 1 — ce qui a été fait
- `ui/tokens.css` (namespace `--rmds-*`, thème clair/sombre, statuts, échelles) + `docs/ui-library/foundations.md` + `tests/rmds-tokens.test.cjs` (parité clair/sombre, contrastes ≥ 4,5:1, variables utilisées définies, allowlist).
- `login.html` : CSS entièrement sur jetons (clair visuellement identique), **thème sombre** automatique, lien d'évitement, bouton « Afficher » à 44 px, retour d'appui sur le bouton principal.
- `inscription.html` (`rm017-signup.css`) et pages légales (`legal.css`) : **thème sombre** automatique, clair inchangé (différence de pixels nulle aux 3 largeurs testées). La page de simulation DEV, qui partage `rm017-signup.css`, reste en clair (`data-theme="light"`).
- A11Y-1 : cibles 44 px en `pointer:coarse` (`service-v3.css`, `service-v3-fusion-builder.css`, `creator-shell.css`) ; contraste `.rmBookingNoFlag` ≥ 4,5:1 (thème sombre conservé) ; `prefers-reduced-motion` sur 4 CSS ; lien d'évitement de la console Créateur ; `service-v3-quick-release.js` : Escape, piège Tab, retour du focus.
- `deployment/rm015-site-files.json` : ajout de `ui/tokens.css` (nécessaire pour que `login.html` soit servi complet lors d'une publication ; n'a d'effet que lors d'une promotion autorisée par le propriétaire).

Captures avant/après (clair/sombre, 1440 et 390) : `docs/audits/RM-DESIGN-01_assets/`.

## 6. Tests exécutés (résultats réels)
- `npm run test:syntax` : 317 fichiers, 0 échec.
- `npm test` : 550 tests, 550 réussis (dont 6 nouveaux). Un test existant (`tests/rm018-legal.test.cjs`) figeait la chaîne de cache-busting de `legal.css` : valeur attendue mise à jour, assertion conservée.
- Playwright (Chromium préinstallé) : `rmux031-login`, `rm018-legal`, `rm0201-creator-shell`, `rm0171-signup`, `rm01731-simulation`, `rm019-creator-assistance`, `rm01733-root-login` réussis ; `mission3` (113 contrôles, 390/768/1440, **backend simulé**) et `rm013a-management` réussis.
- axe (WCAG 2a/2aa/21aa), pages login, inscription (étape 2, formulaire), 7 pages légales, simulation, en clair et sombre, 390 et 1440 px : 0 violation (une première passe a détecté un contraste insuffisant sur la page de simulation ; corrigé en la maintenant en clair).
- Un test de contraste a aussi détecté et fait corriger le survol du bouton principal en sombre.

## 7. Risques, limites, non vérifié
- **Non vérifié en navigateur :** le comportement clavier du dialogue de libération rapide (Escape, Tab, focus) n'est couvert que par le test unitaire existant (qui passe) et par relecture ; les règles `pointer:coarse` n'ont pas été testées sur appareil tactile réel.
- **Non vérifié :** rendu sur appareils iOS/Android réels ; l'application de service avec un backend réel.
- **Cache :** les CSS/JS de l'application de service modifiés (`service-v3.css`, `service-v3-*.css`, `service-v3-quick-release.js`) sont chargés via des `?v=` manuels dans `v3-connected.html` et mis en cache par `sw.js`. Je n'ai volontairement pas modifié ces fichiers à haut risque de conflit : le renouvellement des versions doit suivre le processus de release habituel (Alfred/Codex).
- **Volontairement hors périmètre :** `rm-coupdefeu.*` et `service-v3-express*` (missions #266, #293, #296 en cours) — les 4 cibles Coup de feu de 30–40 px restent à traiter ; `rm-boot.*` (#284) ; `v3-connected.html` (skip link, `viewport-fit=cover`) ; `sw.js`, `package.json`.
- `docs/RELEASE_TRACKER.md` non modifié (conflit probable avec #301) : entrée à ajouter lors de l'intégration.
- Pas de nouvelle police livrée : le rendu dépend toujours des polices système (BRAND-1).
- Dépôt public : aucune donnée réelle, aucun secret.

# Fondations du design system RestoManager (DS-0)

Source unique : `ui/tokens.css`. Namespace `--rmds-*`, volontairement distinct des cinq jeux `--rm-*` historiques (portail, Créateur, UX pack, jauges, champs) pour éviter toute collision. Migration surface par surface (DS-1 → DS-3). DEV uniquement tant que le propriétaire n'a pas autorisé de promotion.

## Règles d'usage
- Pas de couleur, rayon, ombre, durée ou z-index en dur dans un nouveau CSS : utiliser un jeton.
- Thème : `prefers-color-scheme` par défaut ; `data-theme="light|dark"` sur `<html>` force un thème. Ne pas créer de nouveau mécanisme de thème.
- Mouvement : `--rmds-duration-*` passent à 0 avec `prefers-reduced-motion`. Aucune animation ne doit retarder une action en service.
- Cibles tactiles : `--rmds-tap` (44 px). Sur écran tactile (`@media (pointer:coarse)`), tout bouton ou contrôle atteint 44 px sans changer la mise en page PC.
- Texte courant : 12 px minimum (`--rmds-text-xs`). Contrastes ≥ 4,5:1 (vérifié par `tests/rmds-tokens.test.cjs` dans les deux thèmes).
- Icônes : Lucide local uniquement (`lucide-local.js`) ; pas de glyphes texte (✓ ✕ ★ ⚠) pour de nouveaux écrans.

## Jetons
| Famille | Jetons | Remarques |
|---|---|---|
| Marque | `--rmds-green-950 … 50` | `700` = action principale, `600` = accent/focus |
| Surfaces | `canvas`, `surface`, `surface-soft` | clair/sombre |
| Texte | `text`, `text-muted`, `link`, `on-action` | ≥ 4,5:1 sur les 3 surfaces |
| Action | `action`, `action-hover`, `focus`, `ring` | |
| Bordures | `border`, `border-strong` | |
| Statuts | `success|warning|danger|info` × `text|bg|border` | |
| Typographie | `text-xs … 2xl`, `weight-*`, `font` | pas de poids fractionnaires |
| Espacement | `space-1 … 8` (base 4 px) | |
| Formes | `radius-sm … 2xl`, `radius-pill`, `shadow-sm|md|lg` | remplace 57 rayons et 177 ombres |
| Mouvement | `duration-fast|base|slow`, `ease-out` | |
| Couches | `z-base 1 · sticky 100 · dropdown 200 · overlay 300 · modal 400 · toast 500 · top 1000` | remplace 42 valeurs (jusqu'à 2147483647) |

Breakpoints cibles (documentaires, non utilisables dans `@media`) : 480 · 768 · 1024 · 1440 (RESP-1).

## Composants fournis
- `.rmds-skip` : lien d'évitement (utilisé par `login.html`).

## Surfaces branchées (livraison 1)
| Surface | État |
|---|---|
| `login.html` | entièrement sur jetons, clair identique, sombre ajouté |
| `inscription.html` (`rm017-signup.css`) | sombre ajouté (valeurs alignées sur les jetons), clair inchangé |
| Pages légales (`legal.css`) | idem |
| Console Créateur | lien d'évitement + cibles tactiles ; thème existant conservé |
| Portail public, application de service, Coup de feu, Live Floor | non modifiés dans ce lot |

## Prochaines étapes
DS-1 : brancher le reste des surfaces isolées et résoudre les collisions `--rm-*`. DS-2 : composants partagés (modale/feuille, toast, badge, bouton, état vide). DS-3 : application de service (CSS inline de `v3-connected.html`, sombre par jetons, réduction des `!important`).

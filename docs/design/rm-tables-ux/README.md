# RM-TABLES-UX — Écran Tables (maquette V2)

Issue #409, PR #410. Maquette interactive **autonome**, données **100 % fictives**. Aucun appel réseau (`connect-src 'none'`), aucun stockage, aucun fichier applicatif touché. Ce n'est pas du code à intégrer.

## Ouvrir

Depuis la racine : `python3 -m http.server 8000`, puis `/docs/design/rm-tables-ux/index.html`. La barre du haut, hors produit, change la vue, l'appareil, le thème et l'état. Dans la maquette, tout code PIN de quatre chiffres est accepté.

| Fichier | Rôle |
| --- | --- |
| `index.html` | Page et commandes de la maquette |
| `tables-maquette.css` | Mise en page selon la largeur de la zone, thèmes clair et sombre (valeurs de `ui/tokens.css`) |
| `tables-maquette.js` | Données fictives, écrans et parcours |
| `icones.js` | Tracés Lucide repris de `lucide-local.js` et `ui/live-floor/lf-icons.mjs` |
| `captures/` | 31 images |

Explications, choix et points à trancher : [rapport](../../audits/RM-TABLES-UX_MAQUETTES_20261226.md).

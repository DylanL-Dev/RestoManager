# RM-PROMO-01 — Vidéo promotionnelle RestoManager (60 s)

Projet de montage **reproductible** : captures fidèles à DEV (`feature/v3-supabase-full-clone`) sur PC, tablette paysage et téléphone, avec **uniquement des données fictives**, puis composition image par image et encodage MP4 1920×1080.

Aucune modification du code applicatif. Les captures tournent sur une copie locale servie par un serveur statique, avec un Supabase **simulé en mémoire** (`harness.cjs`) : aucune base, aucun compte, aucun client, aucune requête externe (toute requête hors `127.0.0.1` est bloquée et comptée).

> Le MP4, les captures et les sous-titres générés (`captures/`, `out/`) sont **ignorés par Git** : la vidéo n'est pas publiée par cette PR. Ils se régénèrent avec les commandes ci-dessous.

## Reproduire

Prérequis : Node 22, Playwright/Chromium (déjà présents dans l'environnement cloud, `npm ci` sinon), `ffmpeg` avec libx264, police **Inter** installée (sinon repli `system-ui`).

```bash
node promo/rm-promo-01/capture.cjs        # 31 captures → promo/rm-promo-01/captures/ (+ capture-report.json)
node promo/rm-promo-01/render.cjs         # → promo/rm-promo-01/out/RM-PROMO-01.mp4 (1920×1080, 30 i/s, H.264)
node promo/rm-promo-01/subtitles.cjs      # → promo/rm-promo-01/out/RM-PROMO-01.fr.srt
node promo/rm-promo-01/render.cjs out/apercu.mp4 --stills=3,15,30   # images fixes de contrôle
```

`capture.cjs` échoue (code ≠ 0) si une étape attendue manque, si la page lève une erreur, si une requête externe est tentée ou si une écriture non simulée est appelée. Il vérifie aussi les règles métier montrées : Réception sans action de placement, plein écran conservé pendant placement/passage/libération sur tablette, pas de « Disposition » sur téléphone.

| Fichier | Rôle |
| --- | --- |
| `harness.cjs` | serveur local, faux `supabase-service-bridge.js`, état fictif (dérivé de `tests/fixtures/rm-ops-05.cjs`, noms remplacés par des noms fictifs) |
| `capture.cjs` | parcours Playwright et captures (téléphone 390×844 @2x, tablette 1280×800 @1,5x, PC 1440×900 @1,5x) |
| `timeline.js` | **storyboard minuté** : positions des appareils, captures, zooms, gestes, sous-titres, chapitres |
| `composition.html` | mise en scène déterministe (`renderAt(t)`), sans animation CSS |
| `render.cjs` | rendu image par image + ffmpeg |
| `subtitles.cjs` | export SRT des sous-titres FR |

## Storyboard minuté

| Temps | Appareil | Captures | Sous-titre FR |
| --- | --- | --- | --- |
| 0–6 s | PC + tablette + téléphone | `pc-6-ranks`, `tab-1-full`, `ph-1-full` | Titre : « Du premier client à la dernière table » / « Trois appareils, un seul service. » |
| 6–9,6 s | Téléphone + QR fictif | `pub-1-venue` → `pub-2-time` → `pub-3-done` | Le client réserve en ligne ou par QR code. |
| 9,6–13 s | PC Réception | `rec-2-found` (recherche « Garnier ») | La Réception retrouve le dossier en quelques lettres. |
| 13–16 s | PC Réception | `rec-3-readonly` (Live Floor « lecture seule », consultation) | Synchronisé : la Réception consulte, sans choisir la table. |
| 16–18,6 s | Tablette paysage | `tab-1-full` | Live Floor en plein écran sur tablette. |
| 18,6–20,6 s | Tablette | `tab-2-room` | Cadrage par salle, d'un geste. |
| 20,6–23 s | Tablette | `tab-3-arrivals` | Les arrivées, dans l'ordre du terrain. |
| 23–25,4 s | Tablette | `tab-4-two` (T7 et T8 proposées) | Deux tables proposées quand elles sont libres. |
| 25,4–29,5 s | Tablette | `tab-5-pick1` → `tab-6-pick2` → `tab-7-installed` | On change d'avis avant d'installer : T7, puis T8. |
| 29,5–32,5 s | Tablette | `tab-8-walkin` → `tab-9-walkdone` | Sans réservation, 6 couverts : fusion T21 + T22 autorisée. |
| 32,5–37 s | Tablette | `tab-10-terrasse`, `tab-11-t4`, `tab-12-confirm`, `tab-13-free` | La table se libère sans quitter le plein écran. |
| 37–40,4 s | Téléphone | `ph-1-full` | Sur téléphone, le plein écran Service suit la salle. |
| 40,4–43,6 s | Téléphone | `ph-2-arrivals` | Les arrivées, au creux de la main. |
| 43,6–47 s | Téléphone | `ph-3-table` | Lecture du plan sur mobile. L'édition reste sur PC et tablette. |
| 47–50 s | PC Restaurant | `pc-1-edit` → `pc-2-draft` | Côté Restaurant, sur PC : le plan se modifie en brouillon. |
| 50–52,3 s | PC | `pc-4-publish` → `pc-5-published` | Puis se publie, après confirmation (publication fictive). |
| 52,3–54,2 s | PC | `pc-3-team` (Léa, Hugo, Inès, répartition des rangs) | L'équipe et ses rangs, service par service. |
| 54,2–56 s | PC | `pc-7-coupdefeu` → `pc-8-complet` | Aperçu des modes Complet et Coup de feu. |
| 56–60 s | — | Logo | RestoManager · par Web Labs · **Demander une démo** |

Badge permanent : « Démonstration · données fictives ». Pas de piste audio (aucune musique sous licence achetée ni ajoutée).

## Script de montage hors ligne (si le rendu automatique est indisponible)

1. Générer les captures (`capture.cjs`) ou reprendre celles fournies hors dépôt.
2. Dans l'outil de montage (DaVinci Resolve, Premiere, Kdenlive…) : timeline 1920×1080, 30 i/s, 60 s.
3. Placer les captures selon le storyboard ci-dessus, dans des maquettes d'appareils (PC, tablette paysage, téléphone), fondus enchaînés de 0,3 s, zooms lents (1,0 → 1,2–1,7) vers la zone utile indiquée par `z0/z1` dans `timeline.js`.
4. Importer `RM-PROMO-01.fr.srt` (sous-titres incrustés, Inter Bold ≥ 46 px, bandeau sombre à 78 %).
5. Fond vert profond `#10342a → #0a1f19`, accent `#a2ebc5`, CTA `#14795b`.
6. Exporter en H.264, `yuv420p`, CRF 18, `+faststart`.

## Limites connues

- Les captures montrent le rendu DEV réel, servi localement avec un faux pont Supabase : le libellé « Service réel · synchronisé » correspond à cette simulation, pas à un établissement réel.
- QR code : lien fictif en domaine réservé `exemple.invalid` (non résolvable), pas un QR de production.
- La publication du plan, les placements et la libération sont exécutés uniquement contre l'état en mémoire du harnais.
- Pas de musique ni de voix off ; durée et lisibilité vérifiées par ffprobe et images de contrôle (voir le rapport de mission).

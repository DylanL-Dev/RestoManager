# RM-PROMO-01 — spot publicitaire 30 s (motion design)

Version « publicité TV / réseaux sociaux » de RM-PROMO-01 : fond clair, typographie cinétique mot par mot, interfaces RestoManager flottantes en 3D avec profondeur de champ, gestes visibles, logo final et appel à l'action. **1920×1080, 60 i/s, 30 s, son stéréo.**

Toutes les interfaces sont des **découpes des captures DEV** (données fictives, Supabase simulé, voir `../README.md`). La musique est **originale, générée par code** (`music.py`) : aucune piste sous licence, aucun achat.

## Reproduire

```bash
pip install numpy scipy                                          # une fois
PROMO_SCALE=1.667 node promo/rm-promo-01/capture.cjs promo/rm-promo-01/spot/captures-hd   # captures HD (×2,5)
python3 -I promo/rm-promo-01/spot/music.py                        # → spot/out/spot-music.wav
node promo/rm-promo-01/render.cjs promo/rm-promo-01/spot/out/RM-PROMO-01-spot-30s.mp4 \
  --page=spot/spot.html --audio=promo/rm-promo-01/spot/out/spot-music.wav
node promo/rm-promo-01/render.cjs promo/rm-promo-01/spot/out/apercu.mp4 --page=spot/spot.html --stills=3,13,17.6,29.5
```

| Fichier | Rôle |
| --- | --- |
| `cues.js` | tempo (120 BPM), découpage des scènes et effets sonores ; partagé par l'image et le son |
| `crops.js` | découpes d'interface (coordonnées CSS des captures) |
| `spot.html` | mise en scène déterministe `renderAt(t)` |
| `music.py` | synthèse : grosse caisse, clap, charleston, basse, nappe, arpège, montées, whoosh, tap, impact (F – C – Dm – Bb) |

## Storyboard (une mesure = 2 s)

| Temps | Plan | Texte à l'écran | Son |
| --- | --- | --- | --- |
| 0–2 s | Horloge 19:58 → 20:00 | « Le coup de feu commence. » | tic-tac, nappe |
| 2–4 s | 8 arrivées flottent en désordre (3D, flou de profondeur) | « Tout le monde arrive en même temps. » | pops, montée |
| 4–6 s | Les cartes se rangent dans le panneau Arrivées réel | « RestoManager remet tout dans l'ordre. » | **drop** |
| 6–8 s | Téléphone : réservation publique → confirmation ; QR fictif | « Réservé en ligne. Ou par QR code. » | tap |
| 8–10 s | Réception : dossier Mme Garnier, Live Floor en lecture seule | « La Réception retrouve le dossier. Le Restaurant choisit la table. » | whoosh |
| 10–12 s | Tablette paysage, Live Floor plein écran, cadrage salle | « Live Floor. Toute la salle, d'un regard. » | |
| 12–14 s | Plan : T7 et T8 proposées (1, 2) + barre de propositions | « Deux tables proposées. » | pops |
| 14–16 s | Fiche Famille Arnaud : choix T7 → T8, « installation enregistrée en T8 » | « Changez d'avis. Jusqu'à l'installation. » | tap, carillon |
| 16–18 s | Compteur 1 → 6, T21 et T22 se rejoignent | « 6 couverts, sans réservation. Fusion autorisée. » | impact sourd |
| 18–20 s | Fiche T4 → « Libérer la table » → plan, T4 libre | « Table libérée. Sans quitter le plein écran. » | tap, carillon |
| 20–22 s | Téléphone, plein écran Service, Arrivées | « Dans la poche. » + « L'édition du plan reste sur PC et tablette. » | |
| 22–24 s | PC : édition, publication confirmée, rangs Léa / Hugo / Inès | « Au bureau. Brouillon. Publication. Rangs par service. » | tap, carillon |
| 24–26 s | PC + tablette + téléphone en orbite, convergence | « Un seul service. Trois écrans. » | pause, montée |
| 26–30 s | Logo 3D, mot-symbole, promesse, CTA | « RestoManager — Du premier client à la dernière table. — Demander une démo — Web Labs » | impact, scintillement |

Mention permanente : « Démonstration · données fictives ».

## Limites

- La musique est synthétique : à valider à l'écoute ; tempo, accords et niveaux se règlent dans `music.py` / `cues.js`.
- Les animations (cartes qui se rangent, tables qui se rejoignent) mettent en scène des écrans réels ; elles ne sont pas des enregistrements d'écran continus.
- QR sur domaine fictif `exemple.invalid`. Libellés « Service réel » issus du pont simulé.

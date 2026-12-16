# RM-PROMO-01 — film publicitaire RestoManager (60 s)

Film « publicité TV / réseaux sociaux » : récit **problème → solution → envie**, typographie cinétique, interfaces RestoManager flottantes en 3D, gestes visibles, logo 3D et appel à l'action. **1920×1080, 60 i/s, 60 s, son stéréo normalisé à -14 LUFS.**

- Les interfaces sont des **découpes de captures DEV** à ×2,5 (données fictives, Supabase simulé : `../harness.cjs`), plus le parcours de réservation client en mode connecté (`booking.cjs`, service de réservation simulé en mémoire).
- La musique est **originale, générée par code** (`music.py`) : aucune piste sous licence, aucun achat.
- Aucune mention technique à l'écran ; une seule mention légale discrète sur la carte finale : « Écrans de démonstration · données fictives ».

## Reproduire

```bash
pip install numpy scipy                                                                    # une fois
PROMO_SCALE=1.667 node promo/rm-promo-01/capture.cjs promo/rm-promo-01/spot/captures-hd    # écrans restaurant ×2,5
node promo/rm-promo-01/spot/booking.cjs                                                    # parcours client connecté
python3 -I promo/rm-promo-01/spot/music.py                                                 # → spot/out/spot-music.wav
node promo/rm-promo-01/render.cjs promo/rm-promo-01/spot/out/RestoManager-film-60s.mp4 \
  --page=spot/spot.html --audio=promo/rm-promo-01/spot/out/spot-music.wav
node promo/rm-promo-01/render.cjs promo/rm-promo-01/spot/out/apercu.mp4 --page=spot/spot.html --stills=5,9,10.8,31,52.5,58
```

| Fichier | Rôle |
| --- | --- |
| `cues.js` | tempo (120 BPM), actes, scènes et effets sonores ; partagé par l'image et le son |
| `crops.js` | découpes d'interface (coordonnées CSS des captures) |
| `spot.html` | mise en scène déterministe `renderAt(t)` (17 plans) |
| `booking.cjs` | capture du portail de réservation en mode connecté, service simulé local |
| `cover/cover.webp` | photo de couverture du restaurant fictif, rendue depuis `reservation/dining.svg` |
| `music.py` | musique : tension en ré mineur, drop en fa majeur, mélodie, montée, refrain, accord final |

## Script minuté

| Temps | Acte | Image | Texte à l'écran |
| --- | --- | --- | --- |
| 0–2 s | Le rush | nuit, lumières de salle | VENDREDI · 20 H — « Le coup de feu. » |
| 2–8 s | | arrivées qui s'emballent, retard +50 min, téléphone qui sonne, T4 « départ à vérifier » | « Salle comble. » « Un retard. » « Le téléphone sonne. » « Une table tarde à se libérer. » « Et à l'entrée, ça attend. » |
| 8–10 s | | noir, silence | « Et si tout devenait simple ? » |
| 10–12 s | Révélation | flash, logo 3D | « RestoManager — Le service, sous contrôle. » |
| 12–14 s | | PC, tablette, téléphone | « Tablette. Téléphone. Ordinateur. » « Un seul service, synchronisé en temps réel. » |
| 14–18 s | Bénéfices | réservation client jusqu'à « Votre réservation est confirmée », QR | « Vos clients réservent en ligne. Sur votre page ou par QR code, à toute heure. » |
| 18–22 s | | les arrivées se rangent dans le panneau réel | « Chaque arrivée, à sa place. Retards, arrivées, prochains clients : tout est trié pour vous. » |
| 22–26 s | | Live Floor plein écran sur tablette | « Votre salle, en direct. Chaque table et son état, d'un coup d'œil. » |
| 26–28 s | | T7 et T8 proposées | « Le bon placement, proposé. Deux tables suggérées. Vous décidez. » |
| 28–30 s | | T7 → T8, « installation enregistrée en T8 » | « Un imprévu ? Un geste. Jusqu'à l'installation, vous gardez la main. » |
| 30–34 s | | 6 couverts, T21 + T22 réunies | « Une tablée sans réservation ? Deux tables réunies, proposées aussitôt. » |
| 34–38 s | | T4 → « Libérer la table » → T4 libre | « Une table se libère ? Aussitôt libre. Sans quitter le plan. » |
| 38–42 s | | accueil : Mme Garnier présente, arrivées | « L'accueil et la salle, enfin synchronisés. La Réception accueille. La salle installe. » |
| 42–46 s | | téléphone, plein écran Service | « Toute l'équipe, au même rythme. » |
| 46–50 s | | PC : plan, publication, rangs Léa / Hugo / Inès | « Votre salle. Vos règles. Dessinez le plan. Publiez-le quand il est prêt. Répartissez les rangs. » |
| 50–52 s | | mode Coup de feu sur PC, fond vert profond | « Ça déborde ? Mode Coup de feu. L'essentiel, en grand. » |
| 52–55 s | Final | plein vert | « Moins de stress. » « Plus de service. » « Plus de sourires. » |
| 55–60 s | | logo, promesse, CTA | « RestoManager — Du premier client à la dernière table. — Demandez votre démo — Une solution Web Labs » |

## Limites

- Musique synthétique, vérifiée par spectrogramme et mesure de sonie, pas à l'écoute : à valider ; tempo, accords, mélodie et niveaux se règlent dans `music.py` / `cues.js`.
- Les animations (cartes qui se rangent, tables qui se rejoignent, gestes) mettent en scène des écrans réels ; ce ne sont pas des enregistrements d'écran continus.
- Le portail client est filmé sur une copie locale ; la barre d'environnement en haut de l'écran est masquée par le cadrage de l'appareil. QR sur domaine fictif `exemple.invalid`.
- Les phrases de bénéfice sont qualitatives (aucun chiffre de performance revendiqué).

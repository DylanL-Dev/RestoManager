# RM-PROMO-01 — film RestoManager 90 s (4K)

Version longue et haut de gamme du film publicitaire : récit **rush → « Et si tout devenait simple ? » → RestoManager → 13 atouts → final**, rendu **3840×2160 à 60 i/s** (et 1080p sous-échantillonné depuis la 4K), son stéréo masterisé à -14 LUFS.

Nouveautés par rapport au film de 60 s (`../spot/`) :
- **captures 4×** (tablette 5120×3200, PC 5760×3600) et découpes préparées pour la 4K (`assets.py`) ;
- **accéléré réel de la prévision** : le curseur de prévision de l'application est déplacé de 19:50 à 21:20 ; chaque image est une vraie capture (couverts et occupation prévus lus dans l'application : 5 → 39 couverts, 6 % → 45 %) ;
- nouvelles vues réelles : **Alertes**, **Planning** de la soirée, **mode sombre** (même cadrage que le mode clair, balayage jour → nuit), clients **hôtel** ;
- **flou de mouvement** directionnel calculé à partir de la vitesse de chaque élément (filtre SVG anisotrope, obturateur 180°) ;
- titres dévoilés derrière un cache, numéros de chapitre, appareils plus réalistes (reflets, ombres), **grain de film animé**, halos lumineux, mur d'écrans en 3D ;
- musique réécrite (`music.py`) : nappe large stéréo, grosse caisse en couches, charleston métallique, mélodie avec écho ping-pong, pause et montée, refrain, mastering (compression, limiteur, -14 LUFS).

Toutes les données sont fictives ; captures sur copie locale, Supabase simulé en mémoire (`../harness.cjs`), aucun appel externe, aucune écriture en base. Une seule mention à l'écran : « Écrans de démonstration · données fictives » sur la carte finale.

## Reproduire

```bash
pip install numpy scipy pillow                                                           # une fois
PROMO_SCALE=2.667 node promo/rm-promo-01/capture.cjs promo/rm-promo-01/film/captures     # écrans 4×
FILM_SCALE=4 node promo/rm-promo-01/film/capture.cjs                                     # prévision, planning, alertes, jour/nuit
node promo/rm-promo-01/spot/booking.cjs                                                  # parcours client connecté
python3 -I promo/rm-promo-01/film/assets.py                                              # découpes et écrans pour la 4K
python3 -I promo/rm-promo-01/film/music.py                                               # → film/out/film-music.wav
node promo/rm-promo-01/film/render-film.cjs --workers=3                                  # → film/out/RestoManager-film-90s-4K.mp4 + 1080p
node promo/rm-promo-01/render.cjs promo/rm-promo-01/film/out/apercu.mp4 --page=film/film.html --stills=5,44.5,67.4,85   # images de contrôle
```

| Fichier | Rôle |
| --- | --- |
| `capture.cjs` | captures complémentaires 4× : accéléré de prévision (curseur `#scrub`), planning, alertes, jour/nuit |
| `crops.js` | découpes, écrans d'appareils, images et valeurs de l'accéléré |
| `assets.py` | prépare les images du film (aucune retouche du contenu, découpe et redimensionnement seulement) |
| `cues.js` | 120 BPM, sections musicales, 24 plans, effets sonores ; partagé par l'image et le son |
| `film.html` | mise en scène déterministe `renderAt(t)` |
| `music.py` | musique originale et effets synchronisés |
| `render-film.cjs` | rendu 4K en tranches parallèles, assemblage, son, version 1080p |

## Script minuté

| Temps | Chapitre | Image | Texte |
| --- | --- | --- | --- |
| 0–2 s | Le rush | nuit, lumières de salle | VENDREDI · 20 H — « Le coup de feu. » |
| 2–10 s | | arrivées qui s'emballent, retard +50 min, téléphone, T4 à libérer, aspiration | « Salle comble. » « Un retard. » « Le téléphone sonne. » « Une table tarde à se libérer. » « Et à l'entrée, ça attend. » |
| 10–12 s | | noir, silence | « Et si tout devenait simple ? » |
| 12–14,5 s | Révélation | flash, logo 3D, halo | « RestoManager — Le service, sous contrôle. » |
| 14,5–18 s | | PC, tablette, téléphone | « Tablette. Téléphone. Ordinateur. — Un seul service, synchronisé en temps réel. » |
| 18–22 s | 01 Réservations | parcours client jusqu'à « Votre réservation est confirmée », QR | « Vos clients réservent en ligne. » |
| 22–26 s | 02 Arrivées | les arrivées se rangent dans le panneau réel | « Chaque arrivée, à sa place. » |
| 26–30 s | 03 En direct | Live Floor plein écran sur tablette | « Votre salle, en direct. » |
| 30–32 s | 04 Placement | T7 et T8 proposées | « Le bon placement, proposé. » |
| 32–34 s | | T7 → T8, « installation enregistrée en T8 » | « Un imprévu ? Un geste. » |
| 34–37 s | | 6 couverts, T21 + T22 réunies | « Une tablée sans réservation ? Deux tables réunies, proposées aussitôt. » |
| 37–40 s | | T4 → « Libérer la table » → T4 libre | « Une table se libère ? Aussitôt libre. » |
| 40–43 s | 05 Alertes | départ à vérifier, présence à vérifier | « Rien ne vous échappe. » |
| 43–48 s | 06 Prévision | accéléré réel 19:50 → 21:20 sur plan 3D, compteur | « Anticipez toute la soirée. » |
| 48–52 s | 07 Planning | frise de la soirée par table | « Toute la soirée, table par table. » |
| 52–55 s | 08 Accueil | Réception : Mme Garnier présente | « L'accueil et la salle, enfin synchronisés. » |
| 55–58 s | 09 Hôtel | chambres 501 et 503 | « Restaurant d'hôtel ? Chaque chambre est reconnue. » |
| 58–62 s | 10 Équipe | téléphone, plein écran Service | « Toute l'équipe, au même rythme. » |
| 62–66 s | 11 Gestion | plan, publication, rangs | « Votre salle. Vos règles. » |
| 66–70 s | 12 Jour & nuit | balayage mode clair → mode sombre | « De jour comme de nuit. » |
| 70–72 s | Coup de feu | mode Coup de feu sur PC | « Ça déborde ? Mode Coup de feu. » |
| 72–76 s | Final | plein vert | « Moins de stress. » « Plus de service. » « Plus de sourires. » |
| 76–80 s | | mur d'écrans en 3D | « Tout votre service. Une seule application. » |
| 80–90 s | | logo, promesse, CTA | « RestoManager — Du premier client à la dernière table. — Demandez votre démo — Une solution Web Labs » |

## Limites

- Musique synthétique, contrôlée par spectrogramme et mesure de sonie, pas à l'écoute.
- Les animations (cartes qui se rangent, tables qui se rejoignent, gestes, balayage) mettent en scène des écrans réels ; ce ne sont pas des enregistrements d'écran continus. L'accéléré de prévision, lui, enchaîne de vraies captures successives.
- Le bandeau de prévision de l'application et la barre d'environnement du portail sont hors cadre (découpe), pas retouchés.
- Rendu 4K long (environ 1 h sur 4 cœurs) ; fichiers vidéo non versionnés.

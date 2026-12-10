# RM-LIVEFLOOR-01 — Intégration de Live Floor sur DEV

Base DEV `47272d7b75c8d898b2ae3c2467ad9bebd83c5a0c`. [Mission #314](https://github.com/DylanL-Dev/RestoManager/issues/314)

## Provenance et intégration

Le prototype v3 et les quatre sources du dossier de Claude sont repris dans `scripts/live-floor/`. Les deux distributions d’origine et la reconstruction d’origine correspondaient au SHA‑256 `b53aa3b53992ffb6a08f85af71af0c942f6270d7323523dbb621e980e632be80`. Le bundle intégré se reconstruit avec `python3 scripts/live-floor/build.py`. L’option `--check` vérifie sa concordance avec les sources. L’en-tête, l’API et les URLs de Live Floor portent `2027.5-lf3`.

Le service réel utilise l’instantané validé et les aperçus du moteur Coup de feu. La simulation utilise le même moteur de placement sur un plan et un jeu de données fictifs, avec son propre stockage. Les commandes de service de Live Floor sont réservées à la simulation. Les brouillons du plan réel et ses modèles de rangs restent en mémoire. La disposition réelle utilise le catalogue existant, avec une disposition automatique. L’éditeur de simulation peut conserver son plan fictif sur cet appareil.

## Vérification des 18 points

| # | Contrôle | Résultat et vérification |
|---|---|---|
| 1 | Durée | Durée de la réservation, puis durée partagée de `ReservationEngine.getDefaultDuration()`. Test unitaire des deux cas. |
| 2 | Présence et charge | Seuil de 20 minutes partagé avec Coup de feu. La charge en pourcentage conserve son usage existant. |
| 3 | Classement et fusion | Aperçus du moteur commun, deux propositions au plus. Les fusions restent soumises aux capacités et aux liens du moteur. La vue passage indique la disponibilité immédiate ou « À vérifier ». |
| 4 | Arrivé avec ou sans table | Le repère « Arrivé » est indépendant de l’affectation. Seul `seated` indique l’installation. Test unitaire. |
| 5 | Numéros et UUID | Affectations résolues par `tableIds`, puis libellés par numéro courant. Test de renumérotation. |
| 6 | Positions et rangs | L’UUID indexe la disposition et les affectations de rang. Le numéro reste un libellé et l’entrée du moteur existant. Le scénario navigateur conserve la position à la renumérotation pendant le service. |
| 7 | Salles | L’alias `main` est résolu via `RestoSharedRoomIds`. Test du mapping dans l’instantané. |
| 8 | Calque | PNG, JPEG, WebP ou GIF jusqu’à 5 Mo, en mémoire dans le brouillon. Le plan fictif enregistré ne contient pas l’image. |
| 9 | Minuit et heure légale | Horaires et instants de Paris. Test des deux occurrences automnales, d’une heure printanière inexistante, d’une plage après minuit et d’un installé de la veille. |
| 10 | Rôle | `fb_admin` seul sur DEV. L’entrée, le lien direct, le retour navigateur et l’API utilisent le contrôle d’accès. La RLS existante reste l’autorité sur les données. |
| 11 | Concurrence et permutation | Une révision différente invalide l’aperçu. Toute permutation qui touche un installé, un arrivé ou un dossier absent est refusée par le filtre de consultation. Aucune commande réelle n’est exposée. |
| 12 | Synchronisation | Événements de l’instantané et de connexion existants. L’horloge est la seule relecture périodique. Les propositions disparaissent en cas de coupure ou de perte de périmètre. |
| 13 | VIP | Booléen facultatif seulement. Le champ absent et le mot VIP dans les notes ne déclenchent pas le badge. Test unitaire. |
| 14 | Occasion | Repère indicatif à partir des mots du prototype, sans champ supplémentaire. |
| 15 | Rangs | Prénoms par date et créneau de service. Modèles par copie et « Voir comme » sans changement de droits. |
| 16 | Plan en consultation | Le plan généré et le brouillon sont indépendants. Les anciennes clés du prototype sont ignorées et aucun plan réel n’est enregistré côté navigateur. |
| 17 | Thème | Le contrôle `themeMode` et le thème effectif de l’application pilotent Live Floor. Le thème est conservé au retour. |
| 18 | PWA | Cache d’assets DEV versionné. Tests avec le service worker réel à la racine et sous `/RestoManager`, navigateur connecté puis hors ligne. |

## Recette

- `npm run test:syntax` et `npm test`
- `npm run test:display` et `npm run test:live-floor:browser`
- `npm run test:notifications:pwa`
- Captures Playwright générées dans `test-results/rm-ops-express/`, avec données fictives. Les variantes 390, 834 et 1440 px couvrent le service réel en clair et la simulation en sombre.

Les fixtures loopback remplacent la connexion Supabase. L’essai sur appareils physiques et la recette Render DEV relèvent de la validation de la PR. Le lot ne comporte aucune migration ni publication du plan.

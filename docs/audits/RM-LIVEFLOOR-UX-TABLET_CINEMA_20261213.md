# RM-LIVEFLOOR-UX-TABLET — Plein écran cinéma (13 décembre 2026)

Sur LF12, même « plein écran » conserve un pied de plan et les sélecteurs en permanence. En service, ils ne doivent pas prendre une ligne entière au plan.

LF13 ne change que le plein écran du mode Service sur tablette tactile en paysage. Rails, bandeaux et pied de plan ne prennent plus d'espace. Restent les trois commandes flottantes **Arrivées**, **Outils du plan** et **Quitter le plein écran**. Les outils réaffichent salles, vues, calques et zoom sans modifier le cadre ; Arrivées se superpose aussi sans le réduire. Le plan garde le pincement, le pan, le cadrage manuel et les actions métier existantes. L'édition, le portrait, les téléphones et les PC ne changent pas.

## Vérification

Recette Playwright et Chromium tactile à 1024 × 768 et 1280 × 800 : plein écran natif au premier format, repli sans API au second, absence de pied et d'outils au repos, plan bord à bord, changement de salle, ouverture/fermeture d’Arrivées et retour au plan. Jeu de service fictif, sans écriture sur un environnement partagé. Les captures sont des artefacts de tests et ne contiennent aucune donnée réelle.

Le repli occupe le cadre disponible mais ne peut pas masquer la barre du navigateur ; aucun test sur la tablette physique de l’utilisateur. Le retour arrière est le déploiement Render DEV LF12 sans migration.

# RM-LIVEFLOOR-UX-FULLSCREEN — Candidat LF14

Suivi #336, direction retenue dans #334, maquettes de référence #335. Base DEV LF13 `a557d95`.

- Service plein écran sur téléphone, tablette et ordinateur : plan bord à bord, panneau Arrivées sans redimensionnement, recherche et outils dépliables. Sur téléphone, ouverture sur une salle plutôt que sur l’ensemble ; bascule Plan/Liste.
- Le passage vers la confirmation de Coup de feu conserve le plein écran et la vue du plan. Le mécanisme de confirmation et les contrôles métier existants sont réutilisés ; aucune modification des opérations de service.
- Disposition en plein écran sur tablette paysage dès 1024 px et sur ordinateur, réservée aux comptes Restaurant déjà habilités. L’éditeur existant et ses contrôles de versions sont conservés. Une publication explicite requiert une confirmation ; quitter Disposition ne publie pas. La Réception reste en consultation du plan.
- Aucune migration, donnée réelle ni modification de permissions. Tests navigateur sur fixtures isolées ; le comportement natif sur une tablette physique/Safari iPadOS n’est pas couvert par Chromium. En l’absence de plein écran natif, le cadre disponible du navigateur reste utilisable.
- Retour arrière DEV : redéploiement du dernier déploiement LF13, `dep-dcf6mt8m7kps73dd4d3g`. Aucune action SQL à annuler.

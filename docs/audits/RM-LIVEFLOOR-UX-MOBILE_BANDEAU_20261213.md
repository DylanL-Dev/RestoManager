# RM-LIVEFLOOR-UX-MOBILE — Bandeau visible sans chevauchement

Ticket #338, base DEV LF14 `df73e1f`. Sur téléphone, le bandeau défilant avait un fond transparent, et son contenu s’empilait sur plusieurs lignes, laissant le plan apparaître derrière les commandes. En LF15, fond opaque, recherche séparée et menu RM aligné en haut à droite. Le menu est rattaché au bandeau, défile quand nécessaire et s’ajuste à l’espace visible.

Le basculement Service réel / Simulation et la démo de synchronisation sont rangés dans le menu RM pour Restaurant seulement. La mention « Simulation · données fictives » et les avertissements sont encore visibles ; aucun changement de permissions, d’actions métier, de plan, de données ni de plein écran. Les grands écrans conservent leurs commandes.

Vérification locale : test négatif sur LF14 (fond transparent), puis défilement, géométrie du menu et aller-retour Simulation sur 320/390 px portrait et 844 px paysage. Réception sans accès à la simulation ; contrôles écran tactile tablette et ordinateur. Retour arrière : Render DEV LF14 `dep-dcf8n3vf3r2c7383e2fg`, aucun retour SQL.

# RM-LIVEFLOOR-UX-FULLSCREEN — Live Floor plein écran : note comparative

Ticket #334 · retour dans #247 · base DEV `feature/v3-supabase-full-clone`, point de départ LF13 `a557d95` (PR #333).
**Exploration UX uniquement.** Aucun fichier applicatif, test, workflow, migration ou déploiement n'est touché. Les données sont entièrement fictives (« Famille Exemple », « Ch. 501 · Client test »…) et il n'y a aucun accès réseau.

## Livrables

| Fichier | Contenu |
| --- | --- |
| `live-floor-plein-ecran.html` | Planche autonome, sans réseau ni dépendance, lisible sur téléphone (sans défilement horizontal à 390 px) |
| `png/P1…P4` | Parcours sous pression sur tablette paysage 1024 × 768 (identique en A et B) |
| `png/A1…A7` | Piste A : tablette paysage, téléphone portrait (plan, Arrivées, liste), téléphone paysage, ordinateur, Gestion hors plein écran |
| `png/B1…B6` | Piste B : tablette Service, Disposition, publication ; téléphone portrait et paysage ; ordinateur en Disposition |
| `png/X1…X5` | Entrée, repli quand le navigateur garde sa barre, recherche, zoom et déplacement, Réception en lecture seule |

Les PNG de téléphone sont en ×2 ; ceux de tablette et d'ordinateur, à la taille réelle de l'écran.

## Les deux pistes

**A — Service seul en plein écran.** Le plein écran LF13 ne sert qu'au service : salle et recherche, Arrivées, Quitter, légende et zoom. Gestion et Disposition du plan restent dans l'application habituelle ; ouvrir Gestion fait quitter le plein écran, comme aujourd'hui.

**B — Espace Live Floor plein écran à deux modes.** Une bascule **Service | Disposition** apparaît en haut, seulement pour les rôles déjà habilités à modifier le plan. Disposition est visuellement à part : bandeau ambre permanent, grille, tables sans client ni statut, et aucune action de service. On y voit trois étapes distinctes :
1. modifier (palette, inspecteur) ;
2. **Enregistrer le brouillon** (libellé existant de l'éditeur) ;
3. **Publier…** : grisé tant que le brouillon n'est pas enregistré, puis confirmation qui résume les changements (« Publier le brouillon enregistré v8 ? »). La publication n'a pas de raccourci clavier.

## Comparaison

| Critère | A | B |
| --- | --- | --- |
| Risque d'erreur en service | Très faible : aucune édition possible | Faible si la séparation est stricte (bandeau, absence d'actions de service, Service par défaut) |
| Ajuster le plan juste avant ou pendant le service | Il faut quitter le plein écran, puis aller dans Gestion | Sans quitter le plein écran |
| Charge d'apprentissage | Minimale, proche de LF13 | Un concept en plus : le mode |
| Téléphone | Adapté | Pas d'édition possible ; la bascule n'apporte qu'une vue « Plan publié » |
| Tablette paysage | Correct | Le meilleur : poste d'accueil complet |
| Ordinateur | Correct | Le meilleur : souris, raccourcis, inspecteur |
| Coût de développement estimé | Faible (finitions LF13) | Moyen : intégrer l'éditeur existant dans le cadre plein écran |

## Recommandation par support

- **Téléphone portrait : A.** Une salle centrée à la fois, avec la bande « À suivre » sous le plan, Arrivées en feuille à mi-hauteur et une bascule Plan/Liste. Aucune édition.
- **Téléphone paysage : A.** Rail vertical à droite et volet Arrivées latéral.
- **Tablette paysage (prioritaire) : B.** Service par défaut, Disposition derrière une bascule explicite. En portrait, la tablette suit A.
- **Ordinateur : B.** Arrivées épinglé en Service ; palette, inspecteur et raccourcis en Disposition.

**Synthèse :** un tronc commun Service identique partout (A). Le mode Disposition (B) ne s'ajoute qu'en tablette paysage ≥ 1024 px et sur ordinateur, pour les rôles déjà autorisés. Si le propriétaire préfère une seule piste, **A** est la plus sûre à court terme. B peut venir ensuite sans remettre en cause A.

## Parcours sous pression (P1 → P4)

1. **Repérer.** Plan bord à bord ; un toucher sur une table ouvre une fiche courte, placée loin de la table.
2. **Arrivées.** Le volet se superpose au plan sans changer le cadrage (LF13). On choisit « Famille Exemple », puis « Voir T9 · T14 sur le plan ».
3. **Installer.** Les propositions du moteur existant sont numérotées sur le plan. Le bouton principal nomme la table (« Installer à T9 »), avec la même confirmation que Coup de feu.
4. **Retour.** Même salle, même zoom, même position. T9 passe en « installée » avec une pulsation brève (aucune avec `prefers-reduced-motion`). Le compteur passe à 23.

Aussi couverts :
- entrée en plein écran avec une bulle d'aide unique (X1) ;
- sortie par Quitter, Échap ou le geste natif ;
- repli quand le navigateur garde sa barre, avec un message unique qui suggère l'application installée (X2) ;
- recherche par table, nom ou chambre, qui centre la table sans perdre le cadrage (X3) ;
- zoom et déplacement : le cadrage manuel est conservé et seul « Ajuster » recadre (X4).

## Droits (aucun nouveau)

- **Réception** : badge « Consultation » et Disposition verrouillée. Ni le volet Arrivées ni les fiches n'affichent « Marquer arrivé », « Installer » ou « Libérer » (X5).
- **Disposition** : visible et utilisable uniquement par les rôles déjà habilités (politiques actuelles : comptes Restaurant).

## Points à confirmer avant tout développement (hypothèses de maquette)

- Le texte « Le service continue d'utiliser le plan publié v7 tant que le brouillon n'est pas publié » décrit le modèle brouillon/publication supposé. Il reste à vérifier dans `plan-editor.js`.
- Le résumé des changements affiché avant publication (tables déplacées, modifiées, supprimées) n'existe peut-être pas encore. Ce serait un ajout d'interface, sans nouveau droit.
- Les raccourcis clavier (F, A, /, 1–3, 0, Ctrl+S) sont des propositions : il faut vérifier qu'ils n'entrent pas en conflit avec ceux qui existent déjà.
- Le plein écran natif reste non vérifié sur Safari iPadOS, d'où le repli X2.

Le développement est hors mission jusqu'au choix du propriétaire.

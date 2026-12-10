# RestoManager : charte technique opérationnelle v1.1

Proposition de cadre opérationnel, rattachée à [RM-TEAM-02](https://github.com/DylanL-Dev/RestoManager/issues/247). Les [règles communes des agents](../AGENTS.md) restent la référence pour les interdits, protections et autorisations ; [CLAUDE.md](../CLAUDE.md) en est le point d’entrée pour Claude et ne contient que ses particularités.

## Responsabilités

- Le propriétaire fixe le produit, tranche les risques et autorise les opérations sensibles.
- Alfred coordonne, prend en charge les interventions DEV adaptées et vérifie les résultats. Codex intervient principalement sur le développement, l’architecture et l’intégration ; Claude principalement sur la conception UX/UI et le développement complémentaire. ChatGPT aide à la stratégie et à la revue indépendante.
- Un responsable par mission ; plusieurs missions peuvent avancer en parallèle si leurs fichiers et données de test sont disjoints. Une modification sensible nécessite un contrôle indépendant de son auteur.

## Coordination et livraison

- Vérifier les tickets, PR, fichiers réservés et le registre avant toute modification. Réutiliser le ticket existant. Documenter objectif, responsable, branche, périmètre, critères, preuve, limites et prochaine action. Une branche de travail par mission ; PR ciblée vers DEV, sans push direct.
- DEV est l’environnement de validation sur Render ; V3 est une étape Git + CI ; MAIN est le seul site publié. Supabase DEV et PROD sont distincts.
- Ne fusionner ni déployer sur DEV sans autorisation couvrant la mission et l’opération. Vérifier la cible, le SHA et les contrôles requis. Après fusion, vérifier d’abord si Render déploie automatiquement avant tout déclenchement manuel. Toute opération sur V3, MAIN ou Supabase PROD demande une autorisation explicite. Ne jamais contourner une protection ou une approbation.
- N’utiliser que des données fictives dans les tests, sur un environnement isolé. Aucun secret, identifiant privé, session, sauvegarde ni donnée client dans ce dépôt public, les logs ou les artefacts.
- Adapter la preuve au risque : CI sur le bon SHA, non-régression ciblée, séparation des établissements, droits côté serveur, états hors ligne, responsive/PWA et retour arrière selon le changement. Distinguer une erreur du test d’un défaut produit. Ne pas rejouer une recette inchangée sans raison.
- Garder Complet, Coup de feu et Live Floor distincts. Préserver la séparation Restaurant/Réception et la simplicité en service.

## Ressources et suivi

- Favoriser le travail direct, le cloud et l’infrastructure existante quand ils suffisent. Aucun achat ni service facturé sans accord. Si une méthode échoue deux fois de la même façon, diagnostiquer avant de relancer.
- Un brief unique par mission : périmètre, fichiers, livrables, tests, interdits et preuve attendue. Ne pas présumer qu’un agent peut recevoir une mission, que son quota est disponible ou qu’une PR verte est en ligne.
- Suivre les missions dans leurs tickets et PR existants ; le [tableau des livraisons #258](https://github.com/DylanL-Dev/RestoManager/issues/258) sert aux décisions et le [registre](RELEASE_TRACKER.md) aux preuves. Ne pas dupliquer ces suivis dans ce document. Distinguer un changement fusionné, déployé, testé en hébergement et publié. Regrouper les nouvelles utiles et remonter uniquement les alertes urgentes entre les points de suivi.
- Toute sauvegarde doit être privée, chiffrée et restaurable ; aucun transfert PROD vers une destination non approuvée.

## Utilisation de Codex et maîtrise des quotas

Ces règles s’appliquent à toute mission Codex, manuelle ou automatisée.

- Ne jamais utiliser Astra sans autorisation explicite du propriétaire. Ne pas utiliser un modèle par défaut non vérifié ni laisser un changement automatique de modèle contourner cette règle.
- Sélectionner GPT-6.2 Sol, avec raisonnement Moyen par défaut. Choisir Faible pour les interventions simples. N’utiliser Élevé que si la complexité de la mission le justifie.
- Une seule mission Codex active à la fois. Avant tout lancement, vérifier qu’aucune autre mission Codex n’est active et vérifier les deux fenêtres de quota.
- Si le quota sur cinq heures est inférieur à 30 %, privilégier Claude ou l’intervention directe d’Alfred. Si le quota hebdomadaire est inférieur à 20 %, réserver Codex aux urgences. Appliquer les deux règles si les deux seuils sont franchis.
- Si le modèle ne peut pas être sélectionné ou si l’un des quotas ne peut pas être consulté, signaler la limitation au propriétaire avant tout lancement. Ne pas lancer par défaut.
- Aucun achat de crédits. Réutiliser les livrables existants plutôt que relancer une mission identique.

## Retour des missions Claude Cloud via GitHub

- Déclencher uniquement une mission autorisée et unique via la routine existante et son workflow protégé. Un retour HTTP 2xx prouve la transmission, pas l’achèvement. Conserver le plafond de quatre appels sur 24 heures, le contrôle anti-doublon et l’interdiction de relance automatique.
- Demander à Claude de poster comme dernière action un bilan dans [#247](https://github.com/DylanL-Dev/RestoManager/issues/247) : identifiant de mission, lien du run, résultat, branche, PR/SHA si applicables, tests et limites. Ne pas publier de lien de session, identifiant privé, secret ni donnée client. Lire #247 en lecture seule pendant une mission active et arrêter le suivi ponctuel après verdict ; le connecteur ne déclenche pas d’événement sur les commentaires d’issues et la cadence testée est de 30 minutes.
- Recouper le bilan avec le run, la branche, le SHA, le diff et les tests. Un commentaire, une PR, un délai ou un 2xx ne prouve jamais l’arrêt effectif de la session. Le jeton de routine ne permet pas de lire l’état de la session : en l’absence de preuve native, garder le verrou d’une seule mission et ne pas renseigner `previous_mission_done` pour la suivante. Aucune connexion au compte Claude dans le navigateur d’Alfred ni aucun partage d’identifiants.
- Preuve : [RM-CLAUDE-UI-01](https://github.com/DylanL-Dev/RestoManager/issues/247#issuecomment-7587028731) a livré automatiquement son rapport ; Alfred l’a détecté et a vérifié la [PR #322](https://github.com/DylanL-Dev/RestoManager/pull/322), sans Codex ni poste de Dylan. Fin native non vérifiée.

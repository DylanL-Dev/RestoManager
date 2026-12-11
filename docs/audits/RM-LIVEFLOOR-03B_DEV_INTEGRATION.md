# RM-LIVEFLOOR-03B · intégration DEV

## Préconditions

- Cible : branche DEV et projet Supabase DEV vérifiés. Ne pas appliquer la migration sur V3, MAIN ni PROD.
- Héberger une version dont le lecteur, l’éditeur et la validation acceptent les dimensions v1 facultatives, et vérifier le renouvellement du cache sans rechargement d’un brouillon en cours.
- Le serveur doit accepter les anciennes positions v1 sans dimensions ainsi que la paire supplémentaire bornée. Aucun changement de tables, d’historique, de rôles ni d’identifiants.
- Exécuter le test PostgreSQL isolé (tests/postgres/rm-livefloor-persistence.cjs). Effectuer ensuite les essais hébergés uniquement au laboratoire DEV : un brouillon doté de deux salles, une table fictive réservée et un rang, et deux sessions. Vérifier la révision publiée avant et après action manuelle, l’interdiction pour Réception et l’isolement d’un autre établissement.

## Retour arrière

- Prendre la référence de la version Render DEV et vérifier que les brouillons locaux restent exportables. Ne jamais remplacer automatiquement un brouillon réel.
- Si la migration échoue, elle est transactionnelle et ne change aucun document ; ne pas activer les contrôles de dimensions.
- Après la première sauvegarde avec des dimensions, **ne pas redéployer un lecteur antérieur à la prise en charge des nouvelles clés**. En cas d’incident, désactiver les nouveaux contrôles en conservant la lecture et la sérialisation des dimensions et le validateur SQL additif. Conserver les révisions existantes ; ne pas réécrire d’office les JSON ni revenir au validateur strict de l’ancienne version.
- Si un déplacement a mis à jour Gestion mais que le brouillon est entré en conflit, ne pas rejouer le déplacement automatiquement. Vérifier la salle actuelle dans Gestion, préserver la dernière copie et résoudre le conflit avant publication.

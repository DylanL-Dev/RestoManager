# RM-LIVEFLOOR-05 : rangs par service
- Ajouter un éditeur « Rangs du service » distinct du brouillon de disposition. Le charger avec les rangs du service ou, à défaut, les valeurs du plan publié. Ne pas écrire lors du chargement ou de l'annulation.
- Réutiliser la date métier et la clé Live Floor. Séparer rangs datés et modèles nommés du plan. Refuser les écritures concurrentes plutôt que remplacer silencieusement une version plus récente.
- Réutiliser la fonction de périmètre fb_admin et valider côté serveur les identifiants des tables actives de l'établissement. Réception et simulation sans accès à ce stockage.
- Tests : deux sessions, à 00 h 15, midi inchangé, modèle réutilisable, échec réseau, permissions et versions du plan inchangées. Repli : rétablir les fichiers LF15, conserver les nouvelles tables de données ; aucune suppression ni restauration de plan.

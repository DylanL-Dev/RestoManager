# LF366 — Raccord Gestion, entrée Edge et ordre d'intégration

Préparé sur DEV `f15b8e5a`. **Rien n'est raccordé, déployé ni appliqué.** Les fichiers partagés ne sont pas modifiés sur cette branche.

## Raccord Gestion

- Outil : `node scripts/lf366-hotel-integration.cjs --check=<dossier>`, puis `--write=<dossier>`. Il lit les versions présentes et s'arrête sans rien écrire si un point d'ancrage manque ou si le raccord existe déjà.
- Résultat exact sur DEV : [`LF366_RACCORD_GESTION_f15b8e5a.patch`](LF366_RACCORD_GESTION_f15b8e5a.patch) (à lire ; après une autre fusion, relancer l'outil plutôt que ce patch).
- Fichiers produits : `v3-connected-auth.js`, `v3-connected.html`, `sw.js`, et six tests de version, sans assertion retirée.
- **Correction du raccord précédent** : `v3-connected-auth.js` bloque tout formulaire inconnu. Le seul montage décrit auparavant aurait affiché l'écran sans rien enregistrer. Le raccord autorise maintenant les formulaires de `#manageHotelReception`, jamais en Réception.
- Conditions : `fb_admin`, canal DEV, drapeau `restomanager-hotel-reception`. Le second, `restomanager-hotel-post`, ouvre le choix du nom. Les deux restent `off`. Éteints : module non chargé, aucune requête.

## Matrice des dépendances

| Lot | Tête relue | Base DEV | Conflit avec DEV | Raccord #460 |
|---|---|---|---|---|
| #440 | `04fcacbb` | `f15b8e5a` | aucun | Applicable après fusion simulée, 96 contrôles verts |
| #445 | `2c26c118` | `8859eceb` | `sw.js`, `v3-connected.html`, 2 tests de cache | Refusé tant que non réaligné. Simulé réaligné (`lf391desk3`) : 68 contrôles verts |
| #458 | `003062e1` | `8859eceb` | `sw.js`, `v3-connected.html`, registre | Refusé tant que non réaligné |
| #455 | `9a4bf47f` | `f15b8e5a` | aucun | Requis avant #460 |
| #459 | `071470be` | `f15b8e5a` | aucun | Indépendant ; CI combinée A+B requise avant fusion |

Entre lots : #440×#445 et #445×#458 se croisent dans `sw.js` et `v3-connected.html` ; #440×#458 aussi dans `ui/add-client`. #459×#460 : registre seulement, garder les deux entrées.

### Cache : une version par lot, posée au dernier moment

| Ordre | Lot | Jeton |
|---|---|---|
| 1 | #440 | `rmac6`, `lfmentions1` (posés par le lot) |
| 2 | Réception mentions hôtel | à réserver par son auteur, différent de `lf391desk3` |
| 3 | #445 | `lf391desk3` |
| 4 | #458 | `rmac7` : son `rmac5` actuel est antérieur au `rmac6` de #440 et désignerait un autre contenu |
| 5 | #455, #459, puis #460 et ce raccord | `lf366resp1` |

Règle : un seul intégrateur écrit `sw.js`. Un jeton ne désigne jamais deux contenus.

## Entrée Edge

- `supabase/proposals/lf366-hotel-reception-post/function/index.ts` et `edge-runtime.mjs`. Hors de `supabase/functions` à dessein : aucune publication automatique possible.
- À la livraison : dossier `supabase/functions/rm-hotel-reception` et `verify_jwt = false` dans `supabase/config.toml`. Le poste n'a pas de jeton ; la fonction vérifie elle-même le Responsable auprès de GoTrue.
- Tout est fermé par défaut. Une valeur absente, inconnue ou incohérente ferme toute la fonction, sans ouvrir la base.
- Variables, préfixe `RM_HOTEL_RECEPTION_` : `GATEWAY=protected-dev`, `DESK`, `BOOKING`, `POST`, `REQUIRE_AAL2` (`on`/`off`), `MANAGER_ORIGIN` (une seule), `STATION_ORIGIN`, `STATION_PAGE`, `PIN_PEPPER`, `DATABASE_URL`. Les deux dernières sont des secrets, non créés.
- `POST=on` ouvre ensemble les deux contrats et **ferme l'ancienne association côté serveur aussi**.

### Ancienne association : refus à la frontière SQL

Relecture de `650c2a3e` : la passerelle lisait 4 Kio pour reconnaître l'opération, mais la base accepte 16 Kio quand `BOOKING=on`. Un `pair` complété au-delà de 4 Kio passait et consommait un code sans clé. Reproduit à 4097 octets (200 au lieu de 403).

Quand `POST=on`, `db.pair` est maintenant remplacé par un refus, quelle que soit la taille du corps. `pairDevice` est un appel séparé et inchangé. Vérifié de 94 octets à 16 Kio avec `BOOKING=on` : 403, poste et clés identiques en base, puis le même code accepté par `pair-device`.

Aucune autre opération n'a ce contournement : `open` est déjà remplacé par l'ouverture vérifiée, et les opérations nouvelles au-delà de 4 Kio sont refusées en 400.

### Postes associés avant l'activation

- Activer `POST` **ne révoque pas** un poste déjà associé sans clé. Sa preuve reste valable tant que sa page reste ouverte, avec les seuls noms autorisés sur ce poste et le PIN.
- Cette preuve n'est gardée qu'en mémoire : au rechargement, l'appareil la perd et demande un nouveau code. Le poste reste pourtant actif côté serveur.
- Procédure ciblée, **non exécutée**, à autoriser séparément, par établissement :
  1. Repérer les postes sans clé (lecture seule) :
     ```sql
     select p.id, p.label from hotel_reception_private.posts p
     where p.restaurant_id = :etablissement and p.revoked_at is null and p.credential_hash is not null
       and not exists (select 1 from hotel_reception_device_private.keys k where k.post_id = p.id);
     ```
  2. Prévenir la Réception, puis associer l'appareil comme un nouveau poste et y autoriser les noms.
  3. Vérifier le nouveau poste, puis retirer l'ancien par « Retirer ce poste » dans Gestion. Jamais de retrait en masse.

## Origine du poste

Aucune origine existante n'est compatible aujourd'hui. Preuves : `edge.mjs` refuse les deux origines du poste Restaurant et les deux de Gestion ; le paquet du poste Restaurant ne contient aucune page Hôtel. Les partager mêlerait aussi clés et jetons de deux postes dans le même navigateur. Aucun domaine créé.

## Réponses aux réserves

| Réserve | Comportement | Preuve |
|---|---|---|
| Aucun retour silencieux à l'ancienne association | 400, 404 ou navigateur sans stockage : refus nommé, code intact, poste fermé. `pair` neutralisé avant le SQL | `lf366-hotel-post-negatif.cjs ferme` |
| Ne pas garantir la durée | Annonce qu'effacer les données du navigateur impose un nouveau code | idem |
| Rejeu, révocation | Refusés | idem, et `lf366-hotel-post.cjs` |
| `fb_admin` seulement | Aucun module pour les autres ; rôle falsifié refusé par le serveur | `lf366-hotel-raccord.cjs garde` |
| Seconde écriture en échec | Un seul profil, droits demandés gardés à l'écran | `negatif gestion` |
| Homonymes | Même repère court sur les deux écrans | `negatif gestion` |
| Changement et verrouillage | Écran vidé, fermeture attendue, puis noms ; brouillon annoncé | `negatif poste` |
| Issue incertaine | Vérifiée par son seul auteur, même après rechargement | `negatif poste` |
| Largeurs, thèmes, clavier | 390, 834, 1440 en clair et sombre, contrastes et cibles | `raccord`, `negatif affichage` |

## À surveiller

- Créneaux : sur le banc chargé (quatre bases et quatre navigateurs sur 4 cœurs), un parcours sur trois n'a pas reçu les créneaux à temps. L'écran l'a dit, rien n'a été réservé, et deux relances sont vertes. À mesurer sur DEV avant ouverture.
- `ui/reception-desk/reception-desk.css` (#445) : à 390 px, le libellé masqué « autre date » élargit la page Réserver. Corrigé pour l'Hôtel seulement.

# RM-ADD-CLIENT-UX — Lot 0 : « Charge des arrivées » sans `undefined` (23/12/2026)

Mission autorisée **RM-ADD-CLIENT-UX-LOT0** (lot 0 seulement). Base DEV `feature/v3-supabase-full-clone` @ `5df2f3a`, branche `claude/rm-add-client-ux-lot0`.
Sources lues : dossiers #398 (maquettes) et #399 (module, guide `RM-ADD-CLIENT-UX_MODULE_20261223.md`, ligne `evaluateSlots`). Les branches de ces PR n’ont pas été modifiées.

## 1. Défaut reproduit

Le formulaire « Ajouter un client » (`service-v3.js`, ~l. 952) affichait directement `rush.current / rush.limit / rush.range`.
Or `RestoRush.evaluate` renvoie `invalid:true` **sans chiffres** dans deux cas :

| Cas | Retour du moteur (inchangé) | Affichage avant |
|---|---|---|
| Seuil partagé pas encore livré par Supabase (écran connecté) | `{blocked:true, invalid:true, reason:'shared_limit_pending'}` | « Charge des arrivées : undefined / undefined déjà attendus entre undefined. » **+** « Seuil conseillé d’arrivées dépassé » — même pour 1 couvert |
| Aucune période de service pour l’heure | `{blocked:false, invalid:true}` | « undefined / undefined » |

Contradictions démontrées :
1. **« Seuil dépassé » pour un couvert** : le message suivait `blocked:true`, qui ici signifie « seuil inconnu, enregistrement bloqué par prudence », pas « seuil dépassé ».
2. **« Aucun service ouvert » avec une liste d’horaires faux** : le message hors service listait les horaires génériques (`getShifts()`) au lieu des services du jour réellement utilisés par `isServiceOpen` (`getShiftsForDate(date)`, planning hebdomadaire Supabase). Un lundi midi fermé affichait ainsi « 12:00–14:30 » comme ouvert.
3. À l’enregistrement, seuil en attente → refus « Choisissez un autre horaire », alors qu’aucun autre horaire ne passerait tant que le seuil n’est pas synchronisé.

## 2. Correctif (`service-v3.js` uniquement)

- Nouvelle fonction pure `RestoRush.describeLoad(rush)` : chiffres affichés seulement s’ils sont finis ; seuil en attente → « Charge des arrivées en attente : le seuil conseillé partagé n’est pas encore synchronisé… » sans alerte ; pas de période → explication neutre ; évaluation mal formée → ligne masquée. Cas valide : texte et alerte **identiques** à avant.
- Message hors service : services du **jour choisi** (`getShiftsForDate(dateValue)`, repli `getShifts`).
- Refus à l’enregistrement quand le seuil est en attente : message explicite « en cours de synchronisation, réessayez ». Le refus lui-même est conservé.
- Aucune règle du moteur modifiée (`evaluate`, `confirm`, `suggestions`, seuils, blocage) ; aucune disponibilité inventée ; le formulaire actuel reste le fallback (aucun raccord du module #399).

`service-v3-rush.js` n’a **pas** été modifié : il n’est chargé par aucune page (`v3-connected.html` charge l’implémentation de `service-v3.js`, qui redéfinit `window.RestoRush`). Fichier hérité à statuer séparément.

## 3. Preuves

- `tests/rm-add-client-ux-lot0.test.cjs` (données fictives) : **5/5 en échec avant**, **5/5 après**.
- `npm test` : 650/652 ; les 2 échecs `rm015-publication` existent à l’identique sur DEV `5df2f3a`.
- `tests/browser/rm-add-client-ux-lot0.cjs` (Chromium, CSS réel `service-v3.css`) : `--before` reproduit « undefined / undefined » ; après correctif 12/12 vues sans `undefined`, sans faux « seuil dépassé », sans débordement horizontal — PC 1440, tablette 820, mobile 390 × clair/sombre × mouvement normal/réduit.
- Captures : `RM-ADD-CLIENT-UX-LOT0_assets/avant-*.png` et `apres-*.png`.

| Avant (mobile sombre) | Après (mobile sombre) |
|---|---|
| ![avant](RM-ADD-CLIENT-UX-LOT0_assets/avant-mobile-dark.png) | ![après](RM-ADD-CLIENT-UX-LOT0_assets/apres-mobile-dark.png) |

## 4. Limites

- Vérification navigateur sur un banc isolé reprenant le bloc `#availabilityInsight` et le CSS réel : `v3-connected.html` complet nécessite une session Supabase DEV, non utilisée (aucune donnée réelle).
- Style de l’état « en attente » : même pastille que la charge normale, `service-v3.css` étant hors périmètre. Une variante neutre peut être ajoutée au lot 1.
- Cache : `v3-connected.html` et `sw.js` (hors périmètre) n’ont pas été touchés ; la version `?v=` de `service-v3.js` devra être relevée par Alfred à l’intégration pour que les postes reçoivent le correctif.
- Lot 1 (raccord du module) : seulement après intégration validée #384/#393 et nouvel accord. Lot 3 : après contrat mentions privé validé.
- Lors d’une future intégration par Alfred, garder les entrées du registre #398 et #399 en plus de celle-ci.

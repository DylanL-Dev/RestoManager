# RM-RELEASE-05 · Socle de confirmation de capacité

Base DEV LF19 `985fb4bc2e80a70a4ae3417b61191e1728875759`. Périmètre du [lot Mission 1](https://github.com/DylanL-Dev/RestoManager/issues/258#issuecomment-7786835519).

Le finaliseur privé travaille dans la transaction d’acceptation, après les validations et l’affectation existantes. Il vérifie le contexte établissement et reprend le verrou et le classement SQL existants. Il vérifie que l’affectation attendue correspond aux tables réellement enregistrées, que la combinaison reste faisable et que ses membres ne sont pas occupés. Un dossier concurrent sans affectation sur le même intervalle entraîne un refus prudent. Les preuves de capacité restent dans `reservation_tables`. Le finaliseur ne déplace aucun dossier.

Le registre privé distingue une allocation interne révisable d’une promesse dont il retient les UUID. L’occupation physique reste portée par `seated`. Une affectation historique sans entrée dans le registre conserve son statut et ses tables. Le socle ne réinterprète aucune affectation historique.

Le SQL est une proposition hors migrations. Le finaliseur est invocable uniquement par le propriétaire dans une transaction qui active explicitement le garde-fou. Il reste inaccessible aux rôles de l’application et aucun parcours ne l’appelle. L’approbation publique, les droits Réception et les compteurs restent sur leur contrat courant.

## Recette isolée

`npm run test:rm-ops:postgres` applique la proposition dans PostgreSQL jetable. Les cas RM-RELEASE-05 utilisent les fixtures existantes et deux sessions. Ils vérifient le garde-fou, quatre couverts attendus au créneau de 19 h 30 dans la transaction d’acceptation, les tables non fusionnables, une course et son rejeu, la protection des engagements, l’isolation et le repli.

L’activation future exige un raccord commun pour les trois canaux et leurs éditions, ainsi que l’application des promesses par les RPC de placement, de fusion et de changement de configuration. Le socle conserve les affectations et ne permet pas de reporter l’attribution d’une fusion à la première installation. La recette de bout en bout doit encore couvrir cette installation, les disponibilités publiques, la parité des compteurs et Realtime.

## Repli

Avec le garde-fou désactivé et aucun appelant raccordé, l’application reste sur ses RPC actuelles. Si la proposition a été chargée sur le banc jetable, `capacity-v1.ROLLBACK.sql` y supprime la fonction et le registre privés. Le test vérifie que la réservation confirmée et son affectation survivent à ce repli. Aucun script de données ni réécriture de statut historique.

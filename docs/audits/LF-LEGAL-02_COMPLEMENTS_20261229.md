# LF-LEGAL-02 — compléments vérifiés et décisions avant publication officielle

## Statut
- #428 en ligne sur DEV depuis 29/12, documents **projets non contractuels**. Demande Dylan 16h29 : compléter les faits vérifiables, ne pas inventer ni publier définitivement. Ce lot ne modifie aucun comportement applicatif.
- Identité éditoriale déjà vérifiée : Dylan LEFEBVRE EI, Web Labs, LiveFloor, SIREN 853148161, SIRET actif 85314816100047, RNE. Diffusion partielle du registre : cela n'exempte pas à lui seul des mentions professionnelles requises. Adresse personnelle non publiée ; choisir adresse de domiciliation professionnelle valide avant publication officielle. Aucun justificatif privé dans GitHub.
- Projet convention pilote : 30 jours gratuits à compter du lancement autorisé, renouvellement gratuit écrit des deux parties, aucun passage automatique à une offre payante. Durée légale de rétention, date de départ, mandat, signature et annexe RGPD distincts.

## Faits publiés par les prestataires et faits observés
| Sujet | Source et constat | Reste à valider |
|---|---|---|
| o2switch | [Coordonnées explicitement destinées aux mentions légales](https://blog.o2switch.fr/que-renseigner-dans-la-page-mentions-legales/) ; [CGV](https://www.o2switch.fr/cgv/). SAS SIRET 51090980700032, adresse et téléphone publiés. Prévisualisation privée utilisée ; vitrine/pages web et messagerie envisagées officiellement. | Offre réellement souscrite, DPA applicable, durée sauvegardes, habilitations, réception des boîtes et tests (sans envoyer de mail réel non autorisé). |
| Render | [Conditions](https://render.com/terms) : Render Services, Inc., adresse et téléphone de signalements reproduits dans mentions. [DPA](https://render.com/dpa) public. Le code postal du DPA public diffère de celui des conditions : confirmer l'information contractuelle si Render reste l'hébergeur officiel. DEV seul actuellement. | Contrat applicable, transferts, diffusion/support. |
| Supabase | [Conditions](https://supabase.com/terms) : entité Pte. Ltd. pour souscription hors AWS Marketplace sauf commande contraire ; Inc. dans certains cas. Ne pas supposer contractant. Projets DEV et V3 en eu-west-1 observés dans dashboard. [FAQ localisation et transferts](https://supabase.com/legal/privacy-resources/data-residency-and-transfers-faq), [DPA](https://supabase.com/legal/customer-resources/data-processing-addendum). Support/compte/télémétrie/CDN peuvent être traités hors région, garanties SCC selon configuration. | Contrat effectivement souscrit, version DPA avant et après le 01/01/2027 (avis tableau de bord), fonctions Edge, sous-traitants, TIA, consentements explicites données santé si envisagées, régions et purge. |
| Cloudflare | Turnstile employé sur portail DEV selon audit code ; pas de changement code ou consentement factice. | Cartographier enregistrements à partir du navigateur, contrat, finalité et qualification, transferts, durées ; confirmer compte exact. |

## Décisions à présenter à Dylan et au conseil juridique
1. Adresse d'établissement légale publiable : domiciliation professionnelle distincte si confidentialité du domicile souhaitée. Ne jamais substituer une adresse de fournisseur sans contrat de domiciliation. Téléphone professionnel et canal de contact RGPD effectif. TVA : justificatif fiscal actuel, ne pas calculer/inventer de numéro. Règles site professionnel : https://entreprendre.service-public.gouv.fr/vosdroits/F37351 et https://entreprendre.service-public.gouv.fr/vosdroits/F2160.
2. CGV commerciales : modèle et périmètre, prix, TVA, périodicité, modalités de paiement/retard, escompte, résiliation/restitution, niveau de service réaliste, support et responsabilité. Le pilote reste gratuit et distinct ; ne pas inventer de tarif ni d'engagement. Pas d'acceptation juridique automatique.
3. Pilotage RGPD : convention et annexe signées par les parties habilitées, notices clients/salariés, personnes habilitées, demande de droits, canal incident, registre de traitement, finalités et bases légales déterminées par le restaurateur pour ses données. Distinguer traitements propres de Web Labs. Allergies nominatives exclues tant que base légale article 6 + exception article 9 et consentement/alternative appropriés, permissions et rétention ne sont pas prouvés. Pas de données réelles sur DEV.
4. Rétention par catégorie : réservations/identité, chambres et notes, compte/PIN et sessions, journaux opérationnels/sécurité, assistance, sauvegardes ; établir finalité, durée en base active, archivage si justifié, purge/chiffrement et preuve de restitution. [CNIL](https://www.cnil.fr/fr/cnil-direct/question/dois-je-fixer-une-duree-de-conservation-des-donnees-dans-mon-fichier). Aucun délai arbitraire publié. Délai contractuel incident et point de contact par les deux parties.
5. Vérifier 4 boîtes professionnelles et SMTP / senders sans message réel non autorisé ; relier les modèles #403 et les liens juridiques validés. Confirmer l'hébergement officiel, DPA/SCC/TIA et liste de sous-traitants avant service réel. Ajouter les 8 ressources juridiques à l'allowlist future de déploiement officielle dans un lot distinct de code, non publié ici.
6. Mesures : sauvegarde/restauration adaptée production, preuve isolation et révocation, recette charge/quotas, contrôle navigateur des traceurs et cookies sur toutes surfaces, absence d'analytics non consenties. Un prototype/CI ne suffit pas pour l'usage réel.

## Sources de droit
- https://entreprendre.service-public.gouv.fr/vosdroits/F37351
- https://eur-lex.europa.eu/eli/reg/2016/679/oj/fra
- https://www.cnil.fr/fr/sous-traitance-exemple-de-clauses
- https://www.cnil.fr/fr/cookies-et-autres-traceurs/que-dit-la-loi

Les documents restent en DEV et ne constituent pas une certification de conformité. Relecture professionnelle nécessaire ; aucune prise d'engagement, signature ou publication officielle par ce lot.

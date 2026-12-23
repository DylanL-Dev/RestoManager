# Bibliothèques de la vitrine (hébergées localement, règle RM-SEC-03)

Copies exactes des paquets npm aux versions qu'utilisait la vitrine #379 par CDN (cdnjs et jsDelivr publient ces mêmes fichiers npm). Aucune modification.

| Fichier | Source npm | SHA-256 | Licence |
|---|---|---|---|
| `gsap-3.12.5.min.js` | `gsap@3.12.5` `dist/gsap.min.js` | `28033e449a31ebcc396e5be8b13b63152bf03094288fb5867034321927bce087` | GSAP Standard « no charge » (en-tête du fichier, https://gsap.com/standard-license) |
| `ScrollTrigger-3.12.5.min.js` | `gsap@3.12.5` `dist/ScrollTrigger.min.js` | `ad33c2df9ada8a663c2147357828f980d0b7ca731ef33eb3c6e4f327c3b2cda5` | idem |
| `lenis-1.1.13.min.js` | `lenis@1.1.13` `dist/lenis.min.js` | `b2958f142f832f0d5e547cdef77e6fadfce16bea60982fc8bbf50395a2439df8` | MIT (`LICENSE-lenis.txt`) |

Mise à jour : remplacer le fichier par celui du paquet npm de la nouvelle version, renommer, mettre à jour ce tableau et la balise `<script>` de `../index.html`.

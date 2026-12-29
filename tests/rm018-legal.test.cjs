'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),get=p=>fs.readFileSync(path.join(root,p),'utf8');
const docs=['legal.html','mentions-legales.html','cgu.html','cgv.html','confidentialite.html','cookies.html','dpa.html'];
test('RM-018 legal pages are independent public draft resources, with one shared local CSS and no JavaScript',()=>{
 const css=get('legal.css');
 assert.match(css,/@media\(max-width:780px\)/);
 assert.match(css,/@media print/);
 assert.doesNotMatch(css,/@import|url\(https?:|googleapis|fonts\.gstatic/i);
 for(const filename of docs){
  const html=get(filename);
  assert.match(html,/<html lang="fr">/);
  assert.match(html,/name="viewport"/);
  assert.match(html,/name="robots" content="noindex,nofollow"/);
  assert.match(html,/PROJET DEV NON CONTRACTUEL/);
  assert.match(html,/<time datetime="2026-12-29">/);
  assert.doesNotMatch(html,/RestoManager/,filename+' : ancienne marque');
  assert.match(html,/livefloor-horizontal-couleur-fond-sombre\.svg/);
  assert.match(html,/legal\.css\?v=20261229-lflegal1/);
  assert.match(html,/<main id="legalContent"/);
  assert.match(html,/aria-label="Documents juridiques"/);
  assert.match(html,/href="confidentialite\.html"/);
  assert.match(html,/href="cookies\.html"/);
  assert.doesNotMatch(html,/<script\b|<iframe\b|tracking|googletagmanager|gtag\(/i,filename);
  for(const href of html.matchAll(/\bhref="([^"]+)"/g)){
   const target=href[1];
   if(/^https?:/.test(target))continue;
   if(target.startsWith('#')){assert.ok(html.includes(`id="${target.slice(1)}"`),`${filename} ${target}`);continue;}
   const [file,anchor]=target.split('#');
   assert.equal(fs.existsSync(path.join(root,file.split('?')[0])),true,`${filename} points to missing ${target}`);
   if(anchor)assert.ok(get(file).includes(`id="${anchor}"`),`${filename} points to missing anchor ${target}`);
  }
 }
});
test('RM-018 legal roles, legal identity, limitations and missing commercial terms are explicit',()=>{
 const mentions=get('mentions-legales.html'),privacy=get('confidentialite.html'),
  cgv=get('cgv.html'),cgu=get('cgu.html'),cookies=get('cookies.html'),dpa=get('dpa.html');
 for(const id of ['853 148 161','853 148 161 00047','entrepreneur individuel (EI)','Web Labs','8 novembre 2023','Render','eu-west-1'])
  assert.ok(mentions.includes(id),id);
 // L'adresse et les autres points non validés restent des mentions à compléter, jamais des valeurs.
 assert.match(mentions,/<dt>Adresse<\/dt><dd><span class="pending">Adresse légale à valider avant publication<\/span>/);
 assert.match(mentions,/<dt>Téléphone professionnel<\/dt><dd><span class="pending">/);
 assert.match(mentions,/<dt>TVA<\/dt><dd><span class="pending">/);
 for(const file of docs){
  const html=get(file);
  const withoutVerifiedHostAddress=html.replace('chemin des Pardiaux, 63000 Clermont-Ferrand, France','');
  assert.doesNotMatch(withoutVerifiedHostAddress,/\b\d{5} [A-Z][a-zé]+-|\b(?:rue|avenue|boulevard) d|mailto:|tel:/i,file+' : aucune adresse personnelle ou contact non confirmé');
  assert.doesNotMatch(html,/\d+(?:,\d+)? ?% de disponibilité|€ (?:HT|TTC|par mois)/i,file);
 }
 assert.match(mentions,/510 909 807 00032/);
 assert.match(mentions,/chemin des Pardiaux, 63000 Clermont-Ferrand, France ; 04 44 44 60 40/);
 assert.match(mentions,/Render Services, Inc\., 525 Brannan Street, Suite 300, San Francisco, CA 94107/);
 assert.match(mentions,/Téléphone publié dans ses conditions au titre des signalements : \+1 415 319 8186/);
 assert.match(mentions,/l’entité effective dépend de la commande/);
 assert.match(privacy,/ne garantit pas que toutes les opérations restent dans l’UE/);
 assert.match(dpa,/30 jours à compter du lancement autorisé/);
 assert.match(cgv,/sans transformation automatique en offre payante/);
 for(const address of ['contact','assistance','reservation','notifications'])assert.ok(mentions.includes(address+'@livefloor.fr'),address);
 assert.match(cgu,/aucune allergie ne doit être saisie avec un nom/);
 assert.match(cgu,/Non opposable/);
 assert.match(cgv,/Aucune vente n’est ouverte/);
 assert.match(cgv,/À définir/);
 assert.match(cgv,/indemnité forfaitaire/);
 assert.match(privacy,/Responsable du traitement/);
 assert.match(privacy,/Sous-traitant : agit sur instruction/);
 assert.match(privacy,/article 6 du RGPD\) <strong>et<\/strong> une exception prévue par l’article 9/);
 assert.match(privacy,/articles 12 à 22/);
 assert.match(privacy,/Durées de conservation/);
 assert.match(dpa,/article 28/i);
 assert.match(dpa,/projet non signé/i);
 assert.match(dpa,/article 32/);
 assert.match(cookies,/stockage local/i);
 assert.match(cookies,/Turnstile/);
 assert.match(cookies,/aucun choix factice/i);
 assert.match(cookies,/refuser serait aussi simple qu’accepter/);
 assert.match(cookies,/l’intégralité de LiveFloor/);
});
test('RM-018 legal links are integrated without authentication, payment or forced cookie banners',()=>{
 for(const page of ['inscription.html','login.html','creator.html']){
  const source=get(page);
  assert.match(source,/href="legal\.html"|href="mentions-legales\.html"/,page);
  assert.match(source,/href="confidentialite\.html"/,page);
  assert.match(source,/href="cookies\.html"/,page);
 }
 assert.match(get('v3-connected.html'),/class="sidebarLegalLink" href="legal\.html"/);
 assert.match(get('reservation/index.html'),/href="\.\.\/confidentialite\.html"/);
 assert.match(get('reservation/index.html'),/href="\.\.\/cookies\.html"/);
 assert.doesNotMatch(get('inscription.html'),/acceptAllCookies|mandatoryLegalAcceptance/i);
 assert.doesNotMatch(get('legal.html'),/cookieConsentModal|function acceptAll/i);
});

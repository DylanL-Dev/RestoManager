// RM-PROMO-01 — minutage de la vidéo (60 s, 30 i/s). Source unique du storyboard, des sous-titres et du montage.
// devices : images clés [t, x, y, largeur d'écran, opacité] ; clips : capture affichée dans un appareil
// (z0 → z1 = [centreX, centreY, zoom] en coordonnées normalisées) ; taps : gestes affichés.
window.PROMO_TIMELINE={
 fps:30,duration:60,
 qrUrl:'https://exemple.invalid/reservation/?restaurant=le-jardin-demo',
 devices:{
  pc:[[0,460,340,1000,0],[.5,460,340,1000,0],[1.1,460,290,1000,1],[5.5,460,290,1000,1],[6,460,290,1000,0],
      [9.3,360,113,1200,0],[9.7,360,105,1200,1],[16,360,105,1200,1],[16.4,360,105,1200,0],
      [46.7,360,113,1200,0],[47.1,360,105,1200,1],[56,360,105,1200,1],[56.4,360,105,1200,0]],
  tablet:[[0,170,560,600,0],[.8,170,560,600,0],[1.4,170,510,600,1],[5.5,170,510,600,1],[6,170,510,600,0],
      [15.8,370,118,1180,0],[16.2,370,110,1180,1],[37,370,110,1180,1],[37.4,370,110,1180,0]],
  phone:[[0,1500,480,240,0],[1.1,1500,480,240,0],[1.7,1500,440,240,1],[5.5,1500,440,240,1],[6,1500,440,240,0],
      [6,340,130,345,0],[6.4,340,112,345,1],[9.3,340,112,345,1],[9.7,340,112,345,0],
      [37,1250,130,345,0],[37.4,1250,112,345,1],[47,1250,112,345,1],[47.4,1250,112,345,0]]
 },
 clips:[
  // 0–6 s : trois appareils
  {dev:'pc',src:'pc-6-ranks',a:0,b:6.2},
  {dev:'tablet',src:'tab-1-full',a:0,b:6.2},
  {dev:'phone',src:'ph-1-full',a:0,b:6.2},
  // 6–16 s : réservation publique / QR, Réception, synchronisation
  {dev:'phone',src:'pub-1-venue',a:5.9,b:7.4,z0:[.5,.4,1],z1:[.5,.45,1.04],taps:[{x:.38,y:.36,t:6.5}]},
  {dev:'phone',src:'pub-2-time',a:7.4,b:8.6,z0:[.5,.4,1],z1:[.5,.42,1.04],taps:[{x:.5,y:.39,t:8.0}]},
  {dev:'phone',src:'pub-3-done',a:8.6,b:9.9,z0:[.5,.35,1],z1:[.5,.35,1.05]},
  {dev:'pc',src:'rec-2-found',a:9.4,b:13,z0:[.5,.4,1],z1:[.45,.42,1.45]},
  {dev:'pc',src:'rec-3-readonly',a:13,b:16.5,z0:[.5,.4,1.05],z1:[.4,.3,1.4]},
  // 16–37 s : Live Floor plein écran, tablette paysage
  {dev:'tablet',src:'tab-1-full',a:15.8,b:18.6,z0:[.5,.5,1],z1:[.5,.5,1.04],taps:[{x:.425,y:.042,t:18.0}]},
  {dev:'tablet',src:'tab-2-room',a:18.6,b:20.6,z0:[.5,.5,1],z1:[.5,.5,1.03],taps:[{x:.645,y:.042,t:20.0}]},
  {dev:'tablet',src:'tab-3-arrivals',a:20.6,b:23,z0:[.5,.5,1],z1:[.8,.45,1.3],taps:[{x:.805,y:.496,t:22.4}]},
  {dev:'tablet',src:'tab-4-two',a:23,b:25.4,z0:[.5,.6,1.05],z1:[.45,.75,1.2],taps:[{x:.18,y:.896,t:24.9}]},
  {dev:'tablet',src:'tab-5-pick1',a:25.4,b:26.9,z0:[.62,.8,1.2],z1:[.64,.82,1.25],taps:[{x:.836,y:.925,t:26.4}]},
  {dev:'tablet',src:'tab-6-pick2',a:26.9,b:28.3,z0:[.64,.82,1.25],z1:[.65,.83,1.28]},
  {dev:'tablet',src:'tab-7-installed',a:28.3,b:29.5,z0:[.55,.6,1.15],z1:[.5,.7,1.2]},
  {dev:'tablet',src:'tab-8-walkin',a:29.5,b:31.7,z0:[.7,.55,1.2],z1:[.7,.6,1.35],taps:[{x:.708,y:.954,t:31.2}]},
  {dev:'tablet',src:'tab-9-walkdone',a:31.7,b:32.5,z0:[.5,.75,1.15],z1:[.5,.8,1.2]},
  {dev:'tablet',src:'tab-10-terrasse',a:32.5,b:33.7,z0:[.55,.5,1.1],z1:[.55,.5,1.25]},
  {dev:'tablet',src:'tab-11-t4',a:33.7,b:34.9,z0:[.6,.45,1.1],z1:[.6,.45,1.25],taps:[{x:.558,y:.498,t:34.5}]},
  {dev:'tablet',src:'tab-12-confirm',a:34.9,b:35.9,z0:[.55,.6,1.2],z1:[.55,.6,1.3],taps:[{x:.576,y:.622,t:35.5}]},
  {dev:'tablet',src:'tab-13-free',a:35.9,b:37.5,z0:[.6,.45,1.15],z1:[.6,.45,1.05]},
  // 37–47 s : plein écran Service sur téléphone
  {dev:'phone',src:'ph-1-full',a:36.9,b:40.4,z0:[.5,.4,1],z1:[.5,.4,1.03],taps:[{x:.49,y:.08,t:40.0}]},
  {dev:'phone',src:'ph-2-arrivals',a:40.4,b:43.6,z0:[.5,.4,1],z1:[.5,.45,1.04],taps:[{x:.5,y:.387,t:43.2}]},
  {dev:'phone',src:'ph-3-table',a:43.6,b:47.5,z0:[.5,.6,1],z1:[.5,.75,1.12]},
  // 47–56 s : côté Restaurant sur PC
  {dev:'pc',src:'pc-1-edit',a:46.7,b:48.4,z0:[.5,.5,1],z1:[.5,.5,1.04]},
  {dev:'pc',src:'pc-2-draft',a:48.4,b:50,z0:[.75,.3,1.3],z1:[.86,.25,1.7]},
  {dev:'pc',src:'pc-4-publish',a:50,b:51.3,z0:[.5,.5,1.3],z1:[.5,.5,1.6]},
  {dev:'pc',src:'pc-5-published',a:51.3,b:52.3,z0:[.86,.25,1.7],z1:[.86,.25,1.75]},
  {dev:'pc',src:'pc-3-team',a:52.3,b:54.2,z0:[.6,.6,1.2],z1:[.87,.68,1.7]},
  {dev:'pc',src:'pc-7-coupdefeu',a:54.2,b:55.1,z0:[.5,.4,1.05],z1:[.5,.4,1.1]},
  {dev:'pc',src:'pc-8-complet',a:55.1,b:56.5,z0:[.5,.4,1.05],z1:[.5,.4,1.1]}
 ],
 subs:[
  {a:6,b:9.6,text:'Le client réserve en ligne ou par <em>QR code</em>.'},
  {a:9.6,b:13,text:'La <em>Réception</em> retrouve le dossier en quelques lettres.'},
  {a:13,b:16,text:'Synchronisé : la Réception consulte, <em>sans choisir la table</em>.'},
  {a:16,b:18.6,text:'<em>Live Floor</em> en plein écran sur tablette.'},
  {a:18.6,b:20.6,text:'Cadrage par salle, d’un geste.'},
  {a:20.6,b:23,text:'Les <em>arrivées</em>, dans l’ordre du terrain.'},
  {a:23,b:25.4,text:'<em>Deux tables</em> proposées quand elles sont libres.'},
  {a:25.4,b:29.5,text:'On change d’avis avant d’installer : T7, puis <em>T8</em>.'},
  {a:29.5,b:32.5,text:'Sans réservation, 6 couverts : <em>fusion T21 + T22</em> autorisée.'},
  {a:32.5,b:37,text:'La table se libère <em>sans quitter le plein écran</em>.'},
  {a:37,b:40.4,text:'Sur téléphone, le <em>plein écran Service</em> suit la salle.'},
  {a:40.4,b:43.6,text:'Les arrivées, au creux de la main.'},
  {a:43.6,b:47,text:'Lecture du plan sur mobile. <em>L’édition reste sur PC et tablette.</em>'},
  {a:47,b:50,text:'Côté Restaurant, sur PC : le plan se modifie <em>en brouillon</em>.'},
  {a:50,b:52.3,text:'Puis se publie, après confirmation <em>(publication fictive)</em>.'},
  {a:52.3,b:54.2,text:'L’équipe et ses <em>rangs</em>, service par service.'},
  {a:54.2,b:56,text:'Aperçu des modes <em>Complet</em> et <em>Coup de feu</em>.'}
 ],
 chapters:[
  {a:6,b:9.6,text:'Réservation <small>· téléphone</small>'},
  {a:9.6,b:16,text:'Réception <small>· PC</small>'},
  {a:16,b:37,text:'Restaurant <small>· tablette paysage</small>'},
  {a:37,b:47,text:'Service <small>· téléphone</small>'},
  {a:47,b:56,text:'Restaurant <small>· PC</small>'}
 ]
};

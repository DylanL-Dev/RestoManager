'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const api=import('../scripts/live-floor/module/persistence.mjs');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [room,prestige,newRoom,table,other]=[1,2,3,4,5].map(id);
const geometry=(id,x)=>({id,x,y:0,w:600,h:500,floor:'pl',wins:[]});
const plan=()=>({version:1,rooms:[geometry(room,0),geometry(prestige,750)],pos:{
 ['t-'+table]:{room,x:400,y:220,r:0,type:'round2'},
 ['t-'+other]:{room:prestige,x:900,y:140,r:0,type:'round2'}
},decor:[{id:'d'+id(6),room:prestige,x:890,y:320,w:40,h:40,r:0,type:'plant',label:''}],
sections:[{id:'w1',name:'Rang fictif',color:'#123456',tables:['t-'+table,'t-'+other]}]});
const catalog=(rooms,tables)=>({rooms:rooms.map(id=>({id})),tables:tables.map(([id,roomId])=>({id,roomId}))});
test('une nouvelle salle n’efface ni ne publie de géométrie',async()=>{
 const {projectPublishedFloorDocument}=await api;
 const document=plan(),before=structuredClone(document);
 const published=projectPublishedFloorDocument(document,catalog([room,prestige,newRoom],[[table,room],[other,prestige]]));
 assert.deepEqual(published,before);
 assert.deepEqual(document,before);
});
test('un déplacement de catalogue préserve la publication et ne montre pas la table dans la mauvaise salle',async()=>{
 const {projectPublishedFloorDocument,validateFloorDocument}=await api;
 const document=plan(),before=structuredClone(document);
 const current=catalog([room,prestige],[[table,prestige],[other,prestige]]);
 const published=projectPublishedFloorDocument(document,current);
 assert.deepEqual(published.rooms,before.rooms);
 assert.deepEqual(published.decor,before.decor);
 assert.deepEqual(published.pos,{['t-'+other]:before.pos['t-'+other]});
 assert.deepEqual(published.sections[0].tables,['t-'+other]);
 assert.deepEqual(document,before);
 assert.throws(()=>validateFloorDocument(document,current),/incompatible/);
});
test('aucune géométrie d’une salle étrangère au catalogue courant n’est projetée',async()=>{
 const {projectPublishedFloorDocument}=await api;
 const document=plan();
 const published=projectPublishedFloorDocument(document,catalog([room],[[table,room]]));
 assert.deepEqual(published.rooms,[document.rooms[0]]);
 assert.deepEqual(published.decor,[]);
 assert.throws(()=>projectPublishedFloorDocument(document,catalog([newRoom],[])),/incompatible/);
});
test('une salle ajoutée au catalogue prolonge seulement le brouillon, sans modifier la géométrie existante',async()=>{
 const {appendCatalogRoomsToDraft,validateFloorDocument}=await api;
 const document=plan(),before=structuredClone(document);
 const current=catalog([room,prestige,newRoom],[[table,room],[other,prestige]]);
 const draft=appendCatalogRoomsToDraft(document,current);
 assert.deepEqual(draft.rooms.slice(0,2),before.rooms);
 assert.equal(draft.rooms[2].id,newRoom);
 assert.ok(draft.rooms[2].x>before.rooms[1].x+before.rooms[1].w);
 for(const key of ['pos','decor','sections'])assert.deepEqual(draft[key],before[key]);
 assert.deepEqual(document,before);
 assert.equal(validateFloorDocument(draft,current),draft);
 const incompatible=catalog([room,prestige,newRoom],[[table,prestige],[other,prestige]]);
 assert.throws(()=>appendCatalogRoomsToDraft(document,incompatible),/incompatible/);
});

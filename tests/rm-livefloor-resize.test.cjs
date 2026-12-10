'use strict';

const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');

const source=readFileSync(join(__dirname,'../scripts/live-floor/module/editor.js'),'utf8');
const resizeSource=source.slice(source.indexOf('function resizeRoom('),source.indexOf('function autoSplit('));

function fixture(items=[]) {
  const room={id:'a',x:0,y:0,w:1390,h:850,wins:[]};
  const prestige={id:'b',x:1530,y:0,w:550,h:850,wins:[]};
  const plant={id:'plant',type:'plant',kind:'decor',room:'b',x:1580,y:300,w:40,h:40};
  const E={rooms:[room,prestige],items:[...items,plant]};
  const resize=vm.runInNewContext(resizeSource+'\nresizeRoom;', {E,DOORS:{},toast(){},after(){}});
  return {room,prestige,plant,resize};
}

test('réduire plusieurs fois une salle avec une cloison au bord ne la fait plus grandir',()=>{
  const wall={kind:'decor',type:'wall',room:'a',x:1375,y:450,w:80,h:20};
  const {room,prestige,plant,resize}=fixture([wall]);
  for(const w of [1350,1300,1250,1200,1150,1100]) {
    resize(room,w,850);
    assert.equal(room.w,w);
    assert.equal(room.h,850);
    assert.equal(prestige.x,w+140);
    assert.equal(plant.x,prestige.x+50);
    assert.ok(wall.x+wall.w/2<=w);
  }
  for(let i=0;i<4;i++) resize(room,1100,850);
  assert.equal(room.w,1100);
  assert.equal(prestige.x,1240);
});

test('la largeur ne modifie pas la profondeur et ne déplace pas les tables pour les faire rentrer',()=>{
  const table={kind:'table',room:'a',x:920,y:805,w:80,h:80,r:0};
  const {room,resize}=fixture([table]);
  resize(room,600,850);
  assert.equal(room.w,1000);
  assert.equal(room.h,850);
  assert.deepEqual([table.x,table.y],[920,805]);
});

test('le même effet de bord est évité sur la profondeur',()=>{
  const wall={kind:'decor',type:'wall',room:'a',x:400,y:835,w:20,h:80};
  const {room,resize}=fixture([wall]);
  resize(room,1390,750);
  assert.equal(room.w,1390);
  assert.equal(room.h,750);
  assert.ok(wall.y+wall.h/2<=room.h);
});

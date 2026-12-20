'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

const root=path.join(__dirname,'../..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const src=read('service-v3.js');
const start=src.indexOf('const all=plan.tables.map(t=>({t,s:state(t)}));');
const end=src.indexOf('const totalTables=plan.tables.length;',start);
assert.ok(start>=0&&end>start,'bloc de rendu des quatre indicateurs présent');
const render=src.slice(start,end);
const shell=read('v3-connected.html');
const styles=shell.slice(shell.indexOf('.restoKpiDialog{'),shell.indexOf('/* Hide redundant connection label'));
const fixture=`
 const $=id=>document.getElementById(id);
 const node=(tag,cls,label)=>{const e=document.createElement(tag);e.className=cls??'';if(label!==undefined)e.textContent=label;return e};
 const plan={rooms:[{id:'p',name:'Prestige'},{id:'m',name:'Salle principale'}],tables:[
  {number:10,roomId:'p',capacity:8},{number:2,roomId:'p',capacity:4},{number:3,roomId:'m',capacity:3},
  {number:11,roomId:'p',capacity:6},{number:4,roomId:'p',capacity:3},{number:9,roomId:'m',capacity:5}]};
 const state=()=>({});
 const date='2026-12-20';
 const bookings=mode==='empty'?[]:[
  {time:'12:45',client:'Malo',guests:3,status:'seated',tables:[3]},
  {time:'12:15',client:'Nina',guests:4,status:'seated',tables:[10,2]},
  {time:'12:45',client:'Emma',guests:3,status:'confirmed',capacityRevisable:true,tables:[2,10]},
  {time:'12:15',client:'Léo',guests:2,status:'reserved',tables:[]}
 ];
 if(mode==='rush')for(let i=0;i<96;i++)bookings.push({time:'13:15',client:'Client fictif '+i,guests:2,status:'reserved',tables:[]});
`;
const titles=['Clients installés','Clients attendus','Tables occupées','Places sur tables libres'];
const values=['7','5','3','14'];
(async()=>{
 const options=process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:undefined;
 const browser=await chromium.launch(options);
 try{
  for(const [width,height] of [[1440,900],[834,1112],[390,844],[320,620]]){
   const page=await browser.newPage({viewport:{width,height},hasTouch:width<1000});
   for(const dark of [false,true]){
    await page.setContent('<html data-theme="'+(dark?'dark':'light')+'"><body><div id="kpis"></div></body></html>');
    await page.addStyleTag({content:styles});
    for(const name of ['lucide-local.js','service-v3-kpi-detail.js'])await page.addScriptTag({content:read(name)});
    const rerender=mode=>page.evaluate(({program,mode})=>new Function('mode',program)(mode),{program:fixture+render,mode});
    await rerender('normal');
    for(const [i,title] of titles.entries()){
     const trigger=page.getByRole('button',{name:'Voir le détail : '+title});
     assert.equal(await trigger.locator('strong').innerText(),values[i]);
     await trigger.click();
     const dialog=page.getByRole('dialog',{name:title});
     assert.ok(await dialog.isVisible());
     assert.ok(await dialog.locator('svg').count()>=2);
     assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
     if(i<2){
      assert.deepEqual(await dialog.locator('.rmKpiHour').allTextContents(),['12:15','12:45']);
      assert.match(await dialog.innerText(),new RegExp('2 réservations[\\s\\S]*'+values[i]+' couverts'));
      if(i===1){
       assert.doesNotMatch(await dialog.innerText(),/T2 \+ T10/);
       assert.match(await dialog.innerText(),/Confirmé, non installé/);
      }
     }else{
      const rooms=await dialog.locator('.rmKpiRoom').all();
      assert.deepEqual(await dialog.locator('.rmKpiRoom h3').allTextContents(),['Prestige','Salle principale']);
      assert.deepEqual(await Promise.all(rooms.map(room=>room.locator('.rmKpiTableNumber').allTextContents())),
       i===2?[['T2','T10'],['T3']]:[['T4','T11'],['T9']]);
      assert.match(await dialog.innerText(),i===2?/3 tables occupées/:/14 places[\s\S]*3 tables libres/);
     }
     await page.keyboard.press('Escape');
     assert.equal(await dialog.isVisible(),false);
    }
    await rerender('rush');
    await page.getByRole('button',{name:'Voir le détail : Clients attendus'}).click();
    const modal=page.getByRole('dialog');
    assert.equal(await modal.locator('.rmKpiReservation').count(),98);
    assert.ok(await modal.evaluate(el=>el.scrollHeight>el.clientHeight&&el.scrollWidth<=el.clientWidth+1));
    await page.keyboard.press('Escape');
    await rerender('empty');
    await page.getByRole('button',{name:'Voir le détail : Clients attendus'}).click();
    assert.match(await modal.innerText(),/Aucune réservation attendue/);
    await page.keyboard.press('Escape');
    await page.evaluate(()=>window.RestoKpiDetails.open('Historique',['Texte conservé']));
    assert.equal(await modal.getByText('Texte conservé',{exact:true}).isVisible(),true);
    await page.keyboard.press('Escape');
   }
   await page.close();
   console.log('PASS Restaurant KPI',width,height,'clair/sombre, clavier et service de 98 dossiers');
  }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});

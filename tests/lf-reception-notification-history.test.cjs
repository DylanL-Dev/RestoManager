'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
test('Notifications Réception : les lues anciennes restent accessibles, non-lues anciennes jamais masquées, jour Europe/Paris',async()=>{
 const {receptionNotifications}=await import('../ui/reception/notifications.mjs');
 const now=Date.parse('2032-12-30T00:10:00+01:00');
 const rows=[
 {id:'today',kind:'created',createdAt:'2032-12-29T23:05:00Z',readAt:'2032-12-29T23:06:00Z'},
 {id:'old-read',kind:'arrived',createdAt:'2032-12-28T19:00:00Z',readAt:'2032-12-28T19:01:00Z'},
 {id:'old-urgent',kind:'cancelled',createdAt:'2032-12-28T19:00:00Z'},
 {id:'old-unread',kind:'created',createdAt:'2032-12-28T18:00:00Z'},
 {id:'expired',kind:'arrived',createdAt:'2032-12-21T19:00:00Z',readAt:'2032-12-21T19:01:00Z'}];
 const view=receptionNotifications(rows,{now});
 assert.deepEqual(view.current?.map(x=>x.id),['old-urgent','old-unread','today']);
 assert.deepEqual(view.history?.map(x=>x.id),['old-read']);
 assert.equal(view.unread,2);assert.equal(view.items.length,4);
 const reread=receptionNotifications(rows.map(x=>x.id==='old-urgent'?{...x,readAt:'2032-12-29T23:07:00Z'}:x),{now});
 assert.deepEqual(reread.current.map(x=>x.id),['old-unread','today','old-urgent']);assert.equal(reread.history.length,1);assert.equal(reread.unread,1);
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
test('Hotel booking: blank room is an explicit waiting state; verified positives only for a supplied room',async()=>{
 const {bookingRoomSummary}=await import('../ui/reception/slot-board.mjs');
 const slots=[{time:'19:00',state:'available'},{time:'19:15',state:'fully_booked'}];
 const noRoom=bookingRoomSummary({room:' ',result:{slots},stale:false,online:true});
 assert.equal(noRoom.state,'room_required');assert.equal(noRoom.available,0);assert.match(noRoom.label,/chambre/i);
 const real=bookingRoomSummary({room:'987',result:{slots},stale:false,online:true});assert.equal(real.state,'open');assert.equal(real.available,1);
 assert.equal(bookingRoomSummary({room:'987',result:{slots},stale:true,online:true}).state,'stale');
 assert.equal(bookingRoomSummary({room:'987',result:null,stale:true,online:false}).state,'stale');
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateCapacityProjection:v}=require('./capacity-projection.cjs');
const start='2026-12-30T19:00:00+01:00',observedAt='2026-12-30T12:00:00Z';
const unavailable={start,status:'unavailable',openSeats:null,freeSeats:null,observedAt};
test('real contract: closed, past, or outside arrival window gives unavailable, never seats',()=>assert(v([unavailable],[start])));
test('known and unknown capacity preserve server semantics',()=>{
 assert(v([{...unavailable,status:'known',openSeats:40,freeSeats:20}],[start]));
 assert(v([{...unavailable,status:'unknown',openSeats:40}],[start]));
 assert(v([{...unavailable,status:'unknown'}],[start]));
});
test('reject mismatched instants, partial rows, extra fields, statuses, impossible counts',()=>{
 for(const patch of [{start:'2026-12-31T19:00:00+01:00'},{observedAt:'bad'},{extra:'private'},{status:'open'},{openSeats:40},{freeSeats:1},{status:'unknown',freeSeats:2},{status:'known',openSeats:40,freeSeats:41},{status:'known',openSeats:40,freeSeats:-1}])assert(!v([{...unavailable,...patch}],[start]),JSON.stringify(patch));
 assert(!v([], [start]));assert(!v([unavailable,unavailable],[start]));
});

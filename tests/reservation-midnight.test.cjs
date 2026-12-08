'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'reservation-engine.js'), 'utf8');
const sandbox = {
    module: { exports: {} },
    RestoSharedHours: {
        duration: 90,
        shifts: {
            lunch: { enabled: false, start: '12:00', end: '14:30' },
            dinner: { enabled: true, start: '00:00', end: '23:59' },
        },
    },
};
vm.runInNewContext(source, sandbox, { filename: 'reservation-engine.js' });
const engine = sandbox.module.exports;
const reservation = (id, date, time, tables = [1], changes = {}) => ({
    id, date, time, tables, type: 'exterieur', client: id, guests: 2,
    duration: 90, status: 'confirmed', ...changes,
});
const previous = reservation('previous', '2026-12-04', '23:40');
const incoming = reservation('incoming', '2026-12-05', '00:15');

test('mode complet: table réservée la veille jusqu’à 01:10 refusée à 00:15', () => {
    const result = engine.validate(incoming, [previous]);
    assert.equal(result.valid, false);
    assert.equal(result.conflict.id, previous.id);
});
test('mode complet: conflit également détecté si le dossier du lendemain existe déjà', () => {
    const result = engine.validate(previous, [incoming]);
    assert.equal(result.valid, false);
    assert.equal(result.conflict.id, incoming.id);
});
test('mode complet: la borne exacte 01:10 reste libre', () => {
    assert.equal(engine.validate({ ...incoming, time: '01:10' }, [previous]).valid, true);
});
test('mode complet: un autre jour civil sans chevauchement reste libre', () => {
    assert.equal(engine.validate({ ...incoming, date: '2026-12-06' }, [previous]).valid, true);
});
test('mode complet: une autre table compatible reste libre', () => {
    assert.equal(engine.validate({ ...incoming, tables: [2] }, [previous]).valid, true);
});
test('mode complet: les statuts terminaux ne bloquent pas le créneau', () => {
    for (const status of ['completed', 'cancelled', 'no_show', 'released']) {
        assert.equal(engine.validate(incoming, [{ ...previous, status }]).valid, true, status);
    }
});
test('mode complet: une réservation éditée est exclue de son propre conflit', () => {
    assert.equal(engine.validate(incoming, [previous], previous.id).valid, true);
});
test('mode complet: la même chambre sur une autre table reste bloquée après minuit', () => {
    const a = { ...previous, type: 'hotel', hotelRoom: '852' };
    const b = { ...incoming, type: 'hotel', hotelRoom: '852', tables: [2] };
    const result = engine.validate(b, [a]);
    assert.equal(result.valid, false);
    assert.equal(result.roomConflict.id, a.id);
    assert.equal(engine.validate({ ...b, hotelRoom: '853' }, [a]).valid, true);
    assert.equal(engine.validate({ ...b, time: '01:10' }, [a]).valid, true);
});
test('mode complet: le conflit habituel du même jour reste détecté', () => {
    const result = engine.validate(incoming, [{ ...previous, date: incoming.date, time: '00:00' }]);
    assert.equal(result.valid, false);
    assert.equal(result.conflict.id, previous.id);
});

test('heure d’été : 90 minutes depuis 01:40 à Paris bloquent jusqu’à 04:10', () => {
    const date = '2032-03-28';
    const booked = reservation('spring-previous', date, '01:40');
    const candidate = reservation('spring-incoming', date, '03:15');
    assert.equal(engine.validate(candidate, [booked]).conflict?.id, booked.id);
    assert.equal(engine.validate({ ...candidate, time: '04:10' }, [booked]).valid, true);
    assert.equal(engine.validate({ ...candidate, time: '02:15' }, []).valid, false);
    const hotel = { type: 'hotel', hotelRoom: '854' };
    const otherTable = { ...candidate, ...hotel, tables: [2] };
    assert.equal(engine.validate(otherTable, [{ ...booked, ...hotel }]).roomConflict?.id, booked.id);
});

test('heure d’hiver : la deuxième occurrence de 02:15 est distincte de la première', () => {
    const date = '2032-10-31';
    const early = reservation('fall-early', date, '02:15', [1], {
        startsAt: '2032-10-31T00:15:00Z', duration: 45, type: 'hotel', hotelRoom: '854',
    });
    const later = reservation('fall-later', date, '02:15', [1], { type: 'hotel', hotelRoom: '854' });
    assert.equal(engine.validate(later, [early]).valid, true);
    const booked = reservation('fall-before', date, '01:40');
    assert.equal(engine.validate(later, [booked]).valid, true);
});

test('Coup de feu et prévision : même borne de fin au passage à l’heure d’été', () => {
    const placement = require('../smart-placement-engine.js');
    const { availability } = require('../service-v3-table-pressure.js');
    const date = '2032-03-28';
    const booked = reservation('spring-blocker', date, '01:40', [1], { status: 'arrived' });
    const table = { number: 1, capacity: 4 };
    for (const [time, stamp, available] of [['03:15', '01:15', false], ['04:10', '02:10', true]]) {
        const now = Date.parse(date + 'T' + stamp + ':00Z');
        const options = { reservations: [booked], guests: 2, now };
        assert.equal(placement.preview({ ...options, tablePlan: [table], mode: 'walk-in', targetTables: [1] }).ok, available);
        assert.equal(availability({ ...options, tables: [table], date, time }).remaining === 1, available);
    }
});

test('Coup de feu : un passage ne déborde pas sur la réservation suivante à la milliseconde près', () => {
    const placement = require('../smart-placement-engine.js');
    const upcoming = reservation('upcoming', '2026-12-05', '01:30');
    const input = {
        reservations: [upcoming], tablePlan: [{ number: 1, capacity: 4 }],
        guests: 2, duration: 90, mode: 'walk-in', targetTables: [1],
    };
    const now = Date.parse('2026-12-04T23:00:00Z');
    assert.equal(placement.preview({ ...input, now }).ok, true);
    assert.equal(placement.preview({ ...input, now: now + 1 }).ok, false);
});

test('mode complet : le départ estimé d’un client installé reste un avertissement après minuit', () => {
    const installed = { ...previous, status: 'seated', seatedAt: '2026-12-04T22:40:00Z' };
    const following = { ...incoming, time: '01:15' };
    const [warning] = engine.seatingWarnings(following, [installed]);
    assert.equal(warning?.plannedEnd, '01:10');
    assert.equal(warning?.gapMinutes, 5);
    assert.deepEqual(engine.seatingWarnings(incoming, [installed]), []);
});

test('mode complet : le départ estimé utilise la durée écoulée pendant le changement d’heure', () => {
    const date = '2032-03-28';
    const installed = reservation('spring-installed', date, '01:40', [1], {
        status: 'seated', seatedAt: '2032-03-28T00:40:00Z',
    });
    const [warning] = engine.seatingWarnings(reservation('next', date, '04:15'), [installed]);
    assert.equal(warning?.plannedEnd, '04:10');
    assert.equal(warning?.gapMinutes, 5);
});

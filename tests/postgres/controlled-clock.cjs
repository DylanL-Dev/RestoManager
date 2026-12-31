'use strict';
// Shared time for one disposable PostgreSQL: every SQL reading of the clock moves
// by the same offset and keeps running. The engine's own functions stay untouched
// (no replaced body, no session or container time zone, no host clock).
const assert = require('node:assert/strict');
const {lit} = require('./rm012-support.cjs');
const readings = [['clock_timestamp','volatile'],['statement_timestamp','stable'],['transaction_timestamp','stable'],['now','stable']];

async function setClock(db, instant) {
  assert.match(db.container,/^rm012-tests-/,'horloge réservée aux bases jetables');
  await db.ok(`create schema if not exists fixture_clock; grant usage on schema fixture_clock to public;
    ${readings.map(([name,volatility]) => `create or replace function fixture_clock.${name}() returns timestamptz
      language internal ${volatility} strict as '${name === 'transaction_timestamp' ? 'now' : name}';
    grant execute on function fixture_clock.${name}() to public;`).join('\n')}`);
  const offset = await db.ok(`select (${lit(instant)}::timestamptz-fixture_clock.clock_timestamp())::text`);
  // SQL bodies are inlined by the planner, for plain SQL, PL/pgSQL and column defaults alike.
  await db.ok(`set allow_system_table_mods=on; begin;
    ${readings.map(([name,volatility]) => `create or replace function pg_catalog.${name}() returns timestamptz
      language sql ${volatility} parallel safe return fixture_clock.${name}()+${lit(offset)}::interval;`).join('\n')} commit;`);
  const read = await db.json(`begin;
    create temp table fixture_clock_probe(id integer,at timestamptz default now()) on commit drop;
    insert into fixture_clock_probe(id) values (1);
    create function pg_temp.probe() returns timestamptz language plpgsql volatile set search_path='' as
      $$ declare stamp timestamptz; begin stamp := clock_timestamp(); return stamp; end $$;
    select jsonb_agg(abs(extract(epoch from at-${lit(instant)}::timestamptz))<10) from (values (clock_timestamp()),
      (statement_timestamp()),(transaction_timestamp()),(now()),(pg_temp.probe()),((select at from fixture_clock_probe))) v(at);
    rollback;`);
  assert.deepEqual(read,Array(6).fill(true),'une seule horloge pour SQL, PL/pgSQL et valeurs par défaut');
}

module.exports = {setClock};

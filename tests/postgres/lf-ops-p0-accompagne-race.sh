#!/usr/bin/env bash
# LF-OPS-P0 (#404) — deux connexions simultanées (deux appareils) sur le même dossier fictif.
# Usage : PSQL="psql -h <socket> -p <port> -U postgres -d <base>" ./lf-ops-p0-accompagne-race.sh
set -euo pipefail
T=$(mktemp -d)
R=10000000-0000-4000-8000-0000000000a1
$PSQL -q -v ON_ERROR_STOP=1 -c "insert into public.reservations(id,restaurant_id,status,starts_at)
 values('$R','a0000000-0000-4000-8000-000000000001','confirmed',clock_timestamp()+interval '5 minutes')
 on conflict(id) do update set status='confirmed'; delete from employee_isolation_private.employee_claims where reservation_id='$R';"
claim() {
 $PSQL -tA <<SQL 2>&1 | grep -E "^claimed$|CLAIMED_ELSEWHERE|STALE_VERSION|ERROR" | head -1
begin;
select set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000001',true),
 set_config('test.role','fb_admin',true),set_config('test.venue','a0000000-0000-4000-8000-000000000001',true) \\gset
select public.express_claim_v1(private.rm012_sync_api()->>'revision','$R',
 (select edit_version from public.reservations where id='$R'),'accompany','$1')->>'status';
select pg_sleep(0.5) \\gset
commit;
SQL
}
claim d0000000-0000-4000-8000-0000000000a1 > $T/race-1 & claim d0000000-0000-4000-8000-0000000000a2 > $T/race-2 & wait
cat $T/race-1 $T/race-2
won=$(cat $T/race-1 $T/race-2 | grep -c '^claimed$' || true)
rows=$($PSQL -tA -c "select count(*) from employee_isolation_private.employee_claims where reservation_id='$R'")
[ "$won" = 1 ] && [ "$rows" = 1 ] && echo "OK · un seul appareil obtient la prise en charge" || { echo "ÉCHEC course"; exit 1; }

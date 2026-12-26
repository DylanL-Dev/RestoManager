#!/usr/bin/env bash
set -euo pipefail
# Only the new recipe SQL against a disposable, network-disabled schema stub.
qa=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
container=$(docker run --network none --rm -d -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine)
trap 'docker stop "$container" >/dev/null' EXIT
for tries in {1..30}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql() { docker exec -i "$container" psql -X -U postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
psql >/dev/null <<'SQL'
create role authenticated; create role anon; create role service_role;
create role rm_employee_gateway_login; create role rm_employee_isolation_service;
create schema employee_isolation_private; create schema private;
create table private.rm_release05_qa_control(restaurant_id uuid,enabled boolean);
create table public.staff_profiles(user_id uuid,restaurant_id uuid,role text,active boolean);
create table public.reservations(id uuid,restaurant_id uuid,guest_name text,status text,hotel_room text,party_size int,walkin_type text,starts_at timestamptz,ends_at timestamptz);
create table employee_isolation_private.lf405_lab(laboratory_id uuid,enabled boolean);
create table employee_isolation_private.employee_profiles(id uuid,restaurant_id uuid,display_name text,revoked_at timestamptz,role text,unique(restaurant_id,id));
create table employee_isolation_private.employee_post_identities(auth_user uuid,restaurant_id uuid,label text,revoked_at timestamptz,post_origin text,native_issued_at timestamptz,pair_hash bytea);
create table employee_isolation_private.employee_rank_assignments(restaurant_id uuid,employee_id uuid,service_day date,service_key text,
  foreign key (restaurant_id,employee_id) references employee_isolation_private.employee_profiles(restaurant_id,id) on delete cascade);
create table employee_isolation_private.employee_sessions(restaurant_id uuid);
create table employee_isolation_private.employee_claims(reservation_id uuid);
create table employee_isolation_private.lf405_context(restaurant_id uuid);
create table employee_isolation_private.lf366_work_permissions(restaurant_id uuid,employee_id uuid,reinforcement_until timestamptz);
create table employee_isolation_private.lf366_work_policy(restaurant_id uuid,updated_at timestamptz);
create table employee_isolation_private.lf366_work_audit(id bigint,restaurant_id uuid,actor_id uuid,employee_id uuid,recorded_at timestamptz);
create table employee_isolation_private.employee_actions(id bigint,restaurant_id uuid,employee_id uuid,post_id uuid,reservation_id uuid,recorded_at timestamptz);
create function employee_isolation_private.lf405_bump_revision(uuid) returns void language sql as $$select null::void$$;
create function employee_isolation_private.lf405_booking_in_service(uuid,date,text,timestamptz) returns boolean language sql as $$select true$$;
SQL
lab=6a750000-0000-4000-8000-000000000001
actor=6a760000-0000-4000-8000-000000000002
profile=6a760000-0000-4000-8000-000000000003
post=6a760000-0000-4000-8000-000000000004
reservation=6a760000-0000-4000-8000-000000000005
other=6a760000-0000-4000-8000-000000000006
start=$(psql -c "select now()-interval '10 minutes'")
stop=$(psql -c "select now()-interval '1 minute'")
manifest=$(printf '{"tenant":"%s","candidate":"b15cc6a072ce07b0539def16f9ab53331610e421","integration":"99a195273938c55ad8d7f51d6fc76768577cea05","run":"123","attempt":"2","address":"2026-12-26:dinner","baseline":"inactive-empty-v1","confirm":"QA366/123/2","lf405Before":true,"archiveSha256":"%064d","startedAt":"%s","stoppedAt":"%s","profiles":{"A":"%s"},"posts":{"P1":"%s"},"reservations":{"RA":"%s"},"managerIds":["%s"],"workAuditIds":[51],"employeeActionIds":[52]}' "$lab" 0 "$start" "$stop" "$profile" "$post" "$reservation" "$actor")
psql >/dev/null <<SQL
insert into private.rm_release05_qa_control values ('$lab',true);
insert into employee_isolation_private.lf405_lab values ('$lab',true);
insert into public.staff_profiles values ('$actor','$lab','fb_admin',true);
insert into public.reservations values ('$reservation','$lab','QA366-123-2-RA','cancelled',null,2,null,'2026-12-26 19:00Z','2026-12-26 20:30Z');
insert into employee_isolation_private.employee_profiles values ('$profile','$lab','QA366-123-2-A',now(),'server');
insert into employee_isolation_private.employee_post_identities values ('$post','$lab','QA366-123-2-P1',now(),'native',now()-interval '5 minutes',null);
insert into employee_isolation_private.employee_rank_assignments values ('$lab','$profile','2026-12-26','dinner');
insert into employee_isolation_private.lf366_work_permissions values ('$lab','$profile',null);
insert into employee_isolation_private.lf366_work_policy values ('$lab',now()-interval '5 minutes');
insert into employee_isolation_private.lf366_work_audit values (51,'$lab','$actor','$profile',now()-interval '5 minutes');
insert into employee_isolation_private.employee_actions values (52,'$lab','$profile','$post','$reservation',now()-interval '5 minutes');
insert into employee_isolation_private.employee_profiles values ('$other','$other','QA366-123-2-A',null,'server');
SQL
psql < "$qa/catalog.sql" >/dev/null 2>&1
printf 'PASS catalog read-only\n'
psql -v "manifest=$manifest" < "$qa/recover.sql"
test "$(psql -c 'select count(*) from employee_isolation_private.lf366_work_policy')" = 1
assert_denied() {
  local expected=$1 case_manifest=$2
  local output
  if output=$(psql -v "manifest=$case_manifest" -v apply=1 < "$qa/recover.sql" 2>&1); then return 1; fi
  [[ "$output" == *"$expected"* ]]
  test "$(psql -c 'select count(*) from employee_isolation_private.lf366_work_policy')" = 1
}
assert_denied 'manifeste exact' "${manifest/QA366\/123\/2/QA366\/123\/1}"
assert_denied 'droits, renfort ou audit' "${manifest/\[51\]/[]}"
psql -c "insert into employee_isolation_private.lf405_context values ('$lab')" >/dev/null
assert_denied 'vider les sessions' "$manifest"
psql -c "delete from employee_isolation_private.lf405_context where restaurant_id='$lab'" >/dev/null
psql -c "update employee_isolation_private.lf405_lab set enabled=false where laboratory_id='$lab'" >/dev/null
assert_denied 'marqueur #405' "$manifest"
psql -c "update employee_isolation_private.lf405_lab set enabled=true where laboratory_id='$lab'" >/dev/null
psql -v "manifest=$manifest" -v apply=1 < "$qa/recover.sql"
psql -v "manifest=$manifest" -v verify_clean=1 < "$qa/recover.sql"
psql -v "manifest=$manifest" -v apply=1 < "$qa/recover.sql"
test "$(psql -c 'select count(*) from employee_isolation_private.employee_rank_assignments')" = 0
test "$(psql -c 'select count(*) from employee_isolation_private.lf366_work_audit where id=51')" = 1
test "$(psql -c 'select count(*) from employee_isolation_private.employee_actions where id=52')" = 1
test "$(psql -c "select count(*) from employee_isolation_private.employee_profiles where restaurant_id='$other'")" = 1
printf 'PASS récupération locale : préflight, 4 refus de forme/scope/état, nettoyage, postflight, reprise et isolement\n'

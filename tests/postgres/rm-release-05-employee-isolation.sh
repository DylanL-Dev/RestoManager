#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
image=postgres:16-bookworm
container=$(docker run --rm --detach --network none \
  --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust \
  "$image" -c listen_addresses=)
trap 'docker stop "$container" >/dev/null' EXIT

for ((attempt=0; attempt<60; attempt++)); do
  # The entrypoint also starts a temporary server during initdb.
  if docker exec "$container" sh -c 'test "$(cat /proc/1/comm)" = postgres' &&
    docker exec "$container" pg_isready -q -U postgres; then
    break
  fi
  sleep 1
done

{
  cat tests/postgres/fixture.sql
  printf '%s\n' 'create role service_role nologin;' 'create role authenticator nologin noinherit;' \
    'grant anon, authenticated, service_role to authenticator;' 'set check_function_bodies = on;'
  cat supabase/migrations/20261210104127_rm_livefloor_persistence_dev.sql
  cat supabase/migrations/20261215084000_rm_livefloor_service_ranks_dev.sql
  cat supabase/proposals/rm-release-05-employee-isolation/employee-isolation-v1.PROPOSAL.sql
  cat tests/postgres/rm-release-05-employee-isolation.sql
} | docker exec -i "$container" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres

# Independent SQL sessions contend on two stations and the same profile.
docker exec -i "$container" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
update employee_isolation_private.employee_post_identities
set failed_attempts = 0, last_failure_at = null where auth_user in (employee_test.id(2, 1), employee_test.id(2, 2));
update employee_isolation_private.employee_profiles
set failed_attempts = 0, last_failure_at = null where id = employee_test.id(9, 3);
SQL
workers=()
for ((worker=0; worker<7; worker++)); do
  docker exec -i "$container" psql -X -qAt -v ON_ERROR_STOP=1 \
    -v fixture_post="$((worker % 2 + 1))" -U postgres -d postgres <<'SQL' &
set role rm_employee_isolation_service;
select employee_test.ok(employee_isolation_private.open_session(employee_test.digest('poste fictif', :fixture_post),
  employee_test.id(9, 3), employee_test.pin_proof('0000')) = '{"ok":false,"code":"denied"}',
  'PIN fictif incorrect refusé') as rejected \gset
SQL
  workers+=("$!")
done
for worker in "${workers[@]}"; do
  wait "$worker"
done

docker exec -i "$container" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
select employee_test.ok(
  (select failed_attempts = 4 from employee_isolation_private.employee_post_identities
    where auth_user = employee_test.id(2, 1))
  and (select failed_attempts = 3 from employee_isolation_private.employee_post_identities
    where auth_user = employee_test.id(2, 2))
  and (select failed_attempts = 5 from employee_isolation_private.employee_profiles
    where id = employee_test.id(9, 3)),
  'essais concurrents : sept échecs répartis sur deux postes, profil plafonné à cinq');
SQL

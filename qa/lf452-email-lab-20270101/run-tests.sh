#!/usr/bin/env bash
# Run inside the network-none, non-root, read-only PG17.12 container.
set -euo pipefail
umask 077
[[ "$(id -u)" != 0 && "$(node --version)" = v24.24.0 ]]
pg='/usr/lib/postgresql/17/bin'
[[ "$("$pg/postgres" --version)" = *' 17.12'* ]]
command -v openssl >/dev/null
# network none must not have non-loopback interfaces visible.
node -e 'const n=require("node:os").networkInterfaces();if(Object.keys(n).some(k=>k!=="lo"))process.exit(93);'
lab="$(mktemp -d /tmp/lf452-evidence.XXXXXX)"
trap 'rm -rf -- "$lab"' EXIT
mkdir "$lab/acl" "$lab/core" "$lab/hotel" "$lab/artifacts"
cd /repo
# Output counts and fixed summary only. Raw diagnostic output and synthetic data are private tmpfs, no artifacts.
run_count(){
 local label="$1" want="$2"; shift 2
 local log="$lab/$label.log" rc=0 n
 "$@" >"$log" 2>&1 || rc=$?
 n="$(grep -c '^PASS ' "$log" || true)"
 if [[ "$rc" != 0 || "$n" != "$want" ]]; then echo "FAIL $label rc=$rc pass-lines=$n expected=$want"; return 1; fi
 echo "PASS $label $n/$want"
}
run_count tls-runtime 5 bash /driver/run-local-pg17.sh "$pg"
run_count lifecycle 9 node tests/postgres/lf452-gate-01a-acl.cjs "$pg" "$lab/acl"
run_count rm015-core 27 env BROWSER_ARTIFACTS="$lab/artifacts" node tests/postgres/rm015.cjs --native-pg17 "$pg" "$lab/core"
run_count rm015-hotel 24 node tests/postgres/rm015-hotel.cjs --native-pg17 "$pg" "$lab/hotel"
log="$lab/direct.log"
node --test --test-reporter=tap supabase/proposals/lf-mail-gate-01a/operator-v7.test.cjs supabase/proposals/lf-mail-gate-01a/worker-direct.test.mjs >"$log" 2>&1 || { echo 'FAIL 27 direct-client mocked tests'; exit 1; }
grep -qx '# pass 27' "$log" && grep -qx '# fail 0' "$log" && grep -qx '# skipped 0' "$log"
echo 'PASS 27/27 direct-client mocked tests (not integrated TLS/STOP)'
# This laboratory does not exercise the integrated STOP collector or independent fake inbox.
echo 'Candidate native lifecycle and historic suites exercised; runtime-only TLS prerequisite; no hosted qualification.'

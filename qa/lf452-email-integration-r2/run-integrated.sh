#!/usr/bin/env bash
# Manual local preparation only. Do not execute remotely without separate Alfred decision.
set -euo pipefail
umask 077
repo="$(realpath "${1:?pass separate historical QA R1 checkout}")"
integration="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ "$repo" = /* && "$integration" = /* && "$(id -u)" != 0 && -S /var/run/docker.sock ]]
commit="$(git -C "$repo" rev-parse HEAD)"
test "$commit" = 1fe6faa5518557b27e3d7e734077b58bf61883cf
test "$(git -C "$repo" rev-parse "$commit^{tree}")" = 830b2feecb89c142b2f3245dd68ce623441c5387
sub=qa/lf452-email-lab-20270101
# Official Linux/amd64 manifests. Verify the actual runtime too below.
pg_image='postgres:17.12-bookworm@sha256:c971265bf9c7e0a53d124a8d1d08ec8ced4d51476eba8ae119301a925f8b83f5'
node_image='node:24.24.0-bookworm-slim@sha256:1e2a191da7ef812346099744c3eabe9206ad21fdde53e9c2f5d2eaa76aeb60e0'
# PHP 8.1.34 synthetic shim only, not compatibility proof for P01 or o2switch.
php_image='php:8.1.34-cli-bookworm@sha256:f853aa5199f38d517c777e402458578b8d3c7dccf95d181538f7bcfa4cb3e4da'
lab="$(mktemp -d "${TMPDIR:-/tmp}/lf452-integration.XXXXXX")"
trap 'rm -rf -- "$lab"' EXIT
# Independently verify candidate source tree; no edits to checked-out source.
idx="$lab/source-index"
GIT_INDEX_FILE="$idx" git -C "$repo" read-tree "$commit"
GIT_INDEX_FILE="$idx" git -C "$repo" ls-files -z -- .github/workflows/lf452-email-lab-20270101.yml qa/lf452-email-lab-20270101 | GIT_INDEX_FILE="$idx" git -C "$repo" update-index --force-remove -z --stdin
test "$(GIT_INDEX_FILE="$idx" git -C "$repo" write-tree)" = 67e7ffd923ab3d084f550a988bb8333d80da8775
rm -- "$idx"
# Every container has a random run label and a CID file in this run's private root.
lab_tag="${lab##*/}"
[[ "$lab_tag" =~ ^lf452-integration\.[A-Za-z0-9]+$ ]]
cid_root="$lab/cids"
mkdir -m 700 "$cid_root"
# BEGIN OWNED CLEANUP
owned_id(){
  local cid="$1" id actual
  [[ -f "$cid" && ! -L "$cid" ]] || return 1
  id="$(cat -- "$cid")" || return 1
  [[ "$id" =~ ^[0-9a-f]{64}$ ]] || return 1
  actual="$(docker --host unix:///var/run/docker.sock container inspect --format '{{.Id}}|{{index .Config.Labels "org.weblabs.lf452.lab"}}' "$id" 2>/dev/null)" || return 1
  [[ "$actual" = "$id|$lab_tag" ]] || return 1
  printf '%s\n' "$id"
}
cleanup_owned(){
  local cid id
  while IFS= read -r -d '' cid; do
    id="$(owned_id "$cid")" || continue
    docker --host unix:///var/run/docker.sock rm -f -v "$id" >/dev/null 2>&1 || return 1
  done < <(find "$cid_root" -type f -name '*.cid' -print0)
}
# END OWNED CLEANUP
cleanup(){
  local rc=$?
  if ! cleanup_owned; then
    echo 'FAIL owned container cleanup; private CID root retained' >&2
    exit 1
  fi
  rm -rf -- "$lab"
  return "$rc"
}
trap cleanup EXIT
# Prevent named services/credentials from the host from entering runners. Docker CLI uses local socket.
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH
mkdir -m 700 "$lab/docker-config"
export DOCKER_CONFIG="$lab/docker-config"
mkdir -m 755 "$lab/source" "$lab/driver" "$lab/bin" "$lab/integration"
cp "$integration/"{native-pg17-tls.cjs,candidate-tls.cjs,fake-relay.php,observe-spool.cjs,shim-test.cjs,php-runner.sh} "$lab/integration/"
chmod -R a+rX "$lab/integration"
chmod 755 "$lab/integration/php-runner.sh"
# Export only tracked files; no .git, runner credentials, secrets or private attachments.
git -C "$repo" archive --format=tar "$commit" | tar -xf - -C "$lab/source"
cp "$lab/source/$sub/"{package.json,package-lock.json} "$lab/driver/"
chmod -R a+rX "$lab/source" "$lab/driver"
# Pull anonymous public immutable images. No login, cache upload, registry push or paid runner.
for img in "$pg_image" "$node_image" "$php_image"; do docker --host unix:///var/run/docker.sock pull --platform linux/amd64 "$img" >/dev/null; done
# Dependency acquisition only. This container sees the public npm lock and no application code or credentials.
# npm checks exact lockfile integrity and no package lifecycle scripts are run.
docker --host unix:///var/run/docker.sock run --rm --name "$lab_tag-deps" --label "org.weblabs.lf452.lab=$lab_tag" --cidfile "$cid_root/deps.cid" --platform linux/amd64 --init --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1g --cpus 1 \
  --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev,size=768m,mode=1777 -e HOME=/tmp -e npm_config_cache=/tmp/npm-cache \
  --mount "type=bind,src=$lab/driver,dst=/driver" -w /driver --entrypoint /bin/sh "$node_image" -ec \
  'test "$(node --version)" = v24.24.0; npm ci --ignore-scripts --no-audit --no-fund --registry https://registry.npmjs.org >/tmp/install.log 2>&1 || { echo "FAIL locked npm acquisition"; exit 1; }; test "$(node -p '\''require("pg/package.json").version'\'')" = 8.23.1; echo "PASS exact Node and locked pg@8.23.1 dependency acquisition"'
chmod -R a+rX "$lab/driver"
# Use only the official Node executable in the PG17.12 Bookworm namespace.
# Do not assume a libatomic path: validate the actual loader and dependency closure below.
docker --host unix:///var/run/docker.sock create --name "$lab_tag-node" --label "org.weblabs.lf452.lab=$lab_tag" --cidfile "$cid_root/node.cid" --platform linux/amd64 --network none --entrypoint /bin/true "$node_image" >/dev/null
node_container="$(owned_id "$cid_root/node.cid")"
docker --host unix:///var/run/docker.sock cp -L "$node_container:/usr/local/bin/node" "$lab/bin/node"
printf '%s  %s\n' 33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f "$lab/bin/node" | sha256sum --check --status
chmod 755 "$lab/bin/node"
docker --host unix:///var/run/docker.sock rm -v "$node_container" >/dev/null; rm -- "$cid_root/node.cid"
# Actual DB and driver subprocesses can see only their own loopback and tmpfs. No host paths writable.
# There is no host Docker socket, app credentials or real mail program in the mounted test tree.
docker --host unix:///var/run/docker.sock run --rm --name "$lab_tag-pg" --label "org.weblabs.lf452.lab=$lab_tag" --cidfile "$cid_root/pg.cid" --platform linux/amd64 --network none --init --read-only --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 384 --memory 5g --cpus 3 --shm-size 256m --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=3g,mode=1777 --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=8m,mode=1777 \
  --mount "type=bind,src=$lab/source,dst=/repo,readonly" --mount "type=bind,src=$lab/driver,dst=/driver,readonly" \
  --mount "type=bind,src=$lab/bin/node,dst=/usr/local/bin/node,readonly" --mount "type=bind,src=$lab/integration,dst=/integration,readonly" \
  --entrypoint /usr/bin/env "$pg_image" -i PATH=/usr/local/bin:/usr/bin:/bin:/usr/lib/postgresql/17/bin HOME=/tmp LANG=C.UTF-8 TZ=UTC \
  bash -ec '
    # Inspect the actual copied binary under the pinned PG image loader before any test.
    # No library or loader from the host or a mutable package install is admitted.
    /lib64/ld-linux-x86-64.so.2 --verify /usr/local/bin/node || { echo "FAIL Node ELF loader compatibility"; exit 94; }
    deps="$(ldd -r /usr/local/bin/node 2>&1)" || { echo "FAIL Node dependency resolution"; exit 95; }
    if grep -Eiq "not found|undefined symbol|cannot open|not a dynamic executable" <<<"$deps"; then echo "FAIL Node unresolved dependency or relocation"; exit 95; fi
    grep -q "ld-linux-x86-64.so.2" <<<"$deps" || { echo "FAIL Node dynamic loader absent"; exit 95; }
    test "$(node --version)" = v24.24.0 || { echo "FAIL exact Node runtime"; exit 96; }
    (cd /driver && test "$(node -p '\''require("pg/package.json").version'\'')" = 8.23.1 && node -e '\''require("pg")'\'') || { echo "FAIL exact driver runtime"; exit 97; }
    echo "PASS exact Node ELF loader, dependency relocations and pg driver in isolated PG image"
    mkdir -m 700 /tmp/lf452-integrated
    exec node /integration/candidate-tls.cjs /usr/lib/postgresql/17/bin /tmp/lf452-integrated
  '
# A separate synthetic PHP spool exercise. Never present it as candidate end-to-end.
mkdir -m 700 "$lab/spool"
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$lab" DOCKER_CONFIG="$DOCKER_CONFIG" LF452_PHP_IMAGE="$php_image" LF452_INTEGRATION_DIR="$lab/integration" LF452_CID_ROOT="$cid_root" LF452_LAB_TAG="$lab_tag" "$lab/bin/node" "$lab/integration/shim-test.cjs" "$lab/spool" "$lab/integration/php-runner.sh"
echo 'PASS two distinct lab tranches; integrated STOP and P01 remain NOT QUALIFIED.'


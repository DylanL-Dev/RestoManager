#!/usr/bin/env bash
# This script is only run from the exact temporary QA branch. No hosted services.
set -euo pipefail
umask 077
[[ "$GITHUB_REF" = refs/heads/qa/lf452-email-lab-20270101 && "$GITHUB_EVENT_NAME" = push && "$GITHUB_REPOSITORY" = DylanL-Dev/RestoManager && "$RUNNER_TEMP" = /* ]]
repo="$(git rev-parse --show-toplevel)"
sub=qa/lf452-email-lab-20270101
# Official Linux/amd64 manifests. Verify the actual runtime too below.
pg_image='postgres:17.12-bookworm@sha256:c971265bf9c7e0a53d124a8d1d08ec8ced4d51476eba8ae119301a925f8b83f5'
node_image='node:24.24.0-bookworm-slim@sha256:1e2a191da7ef812346099744c3eabe9206ad21fdde53e9c2f5d2eaa76aeb60e0'
# No 8.1.35 official image found. 8.1.34 here is a runtime-only probe, not compatibility proof for P01 or o2switch.
php_image='php:8.1.34-cli-bookworm@sha256:f853aa5199f38d517c777e402458578b8d3c7dccf95d181538f7bcfa4cb3e4da'
lab="$(mktemp -d "$RUNNER_TEMP/lf452-lab.XXXXXX")"
node_container=''
pg_container="lf452-lab-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-pg"
php_container="lf452-lab-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-php"
dep_container="lf452-lab-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-deps"
cleanup(){
  local rc=$?
  for id in "$node_container" "$pg_container" "$php_container" "$dep_container"; do
    [[ -z "$id" ]] || docker rm -f -v "$id" >/dev/null 2>&1 || true
  done
  rm -rf -- "$lab"
  return "$rc"
}
trap cleanup EXIT
# Prevent named services/credentials from the host from entering runners. Docker CLI uses local socket.
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH
mkdir -m 755 "$lab/source" "$lab/driver" "$lab/bin"
# Export only tracked files; no .git, runner credentials, secrets or private attachments.
git -C "$repo" archive --format=tar HEAD | tar -xf - -C "$lab/source"
cp "$lab/source/$sub/"{package.json,package-lock.json,tls-probe.cjs,run-local-pg17.sh} "$lab/driver/"
chmod -R a+rX "$lab/source" "$lab/driver"
# Pull anonymous public immutable images. No login, cache upload, registry push or paid runner.
for img in "$pg_image" "$node_image" "$php_image"; do docker pull --platform linux/amd64 "$img" >/dev/null; done
# Dependency acquisition only. This container sees the public npm lock and no application code or credentials.
# npm checks exact lockfile integrity and no package lifecycle scripts are run.
docker run --rm --name "$dep_container" --platform linux/amd64 --init --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1g --cpus 1 \
  --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev,size=768m,mode=1777 -e HOME=/tmp -e npm_config_cache=/tmp/npm-cache \
  --mount "type=bind,src=$lab/driver,dst=/driver" -w /driver --entrypoint /bin/sh "$node_image" -ec \
  'test "$(node --version)" = v24.24.0; npm ci --ignore-scripts --no-audit --no-fund --registry https://registry.npmjs.org >/tmp/install.log 2>&1 || { echo "FAIL locked npm acquisition"; exit 1; }; test "$(node -p '\''require("pg/package.json").version'\'')" = 8.23.1; echo "PASS exact Node and locked pg@8.23.1 dependency acquisition"'
chmod -R a+rX "$lab/driver"
# Use the official Node executable and libatomic dependency in the PG17.12 Bookworm namespace.
node_container="$(docker create --platform linux/amd64 --network none --entrypoint /bin/true "$node_image")"
docker cp -L "$node_container:/usr/local/bin/node" "$lab/bin/node"
docker cp -L "$node_container:/usr/lib/x86_64-linux-gnu/libatomic.so.1" "$lab/bin/libatomic.so.1"
chmod 755 "$lab/bin/node"; chmod 644 "$lab/bin/libatomic.so.1"
docker rm -v "$node_container" >/dev/null; node_container=''
# Actual DB and driver subprocesses can see only their own loopback and tmpfs. No host paths writable.
# There is no host Docker socket, app credentials or real mail program in the mounted test tree.
docker run --rm --name "$pg_container" --platform linux/amd64 --network none --init --read-only --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 384 --memory 5g --cpus 3 --shm-size 256m --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=3g,mode=1777 --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,size=8m,mode=1777 \
  --mount "type=bind,src=$lab/source,dst=/repo,readonly" --mount "type=bind,src=$lab/driver,dst=/driver,readonly" \
  --mount "type=bind,src=$lab/bin/node,dst=/usr/local/bin/node,readonly" --mount "type=bind,src=$lab/bin/libatomic.so.1,dst=/usr/lib/x86_64-linux-gnu/libatomic.so.1,readonly" \
  --entrypoint /usr/bin/env "$pg_image" -i PATH=/usr/local/bin:/usr/bin:/bin:/usr/lib/postgresql/17/bin HOME=/tmp LANG=C.UTF-8 TZ=UTC \
  bash /repo/qa/lf452-email-lab-20270101/run-tests.sh
# PHP prerequisite runtime only. The proprietary/private P01 relay and synthetic observer fixtures remain outside GitHub.
docker run --rm --name "$php_container" --platform linux/amd64 --network none --init --read-only --cap-drop ALL --security-opt no-new-privileges \
  --pids-limit 64 --memory 256m --cpus 1 --user www-data --tmpfs /tmp:rw,nosuid,nodev,size=32m,mode=1777 \
  --entrypoint /usr/local/bin/php "$php_image" -n -d extension=sodium -d allow_url_fopen=0 -d allow_url_include=0 \
  -d disable_functions=mail,curl_init,curl_exec,fsockopen,pfsockopen,stream_socket_client,socket_create,exec,shell_exec,system,passthru,popen -r \
  'if(PHP_VERSION!=="8.1.34"||!extension_loaded("sodium")||function_exists("mail")||function_exists("fsockopen")||function_exists("stream_socket_client")||ini_get("allow_url_fopen")!=="0")exit(91); $pair=sodium_crypto_sign_keypair(); $s=sodium_crypto_sign_detached("synthetic",sodium_crypto_sign_secretkey($pair)); if(!sodium_crypto_sign_verify_detached($s,"synthetic",sodium_crypto_sign_publickey($pair)))exit(92); echo "PASS PHP 8.1.34/Sodium synthetic runtime only; P01 not executed\n";'
printf '%s\n' 'LABORATORY PASS if every reported stage is green; integrated STOP, hosted delivery and production remain NOT QUALIFIED. No real mail.'

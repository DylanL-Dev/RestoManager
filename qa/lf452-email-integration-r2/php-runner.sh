#!/usr/bin/env bash
set -euo pipefail
[[ "$(id -u)" != 0 && -S /var/run/docker.sock && "$#" = 1 && "$1" = /* && "$LF452_INTEGRATION_DIR" = /* && "$LF452_PHP_IMAGE" = 'php:8.1.34-cli-bookworm@sha256:f853aa5199f38d517c777e402458578b8d3c7dccf95d181538f7bcfa4cb3e4da' ]]
[[ "$LF452_LAB_TAG" =~ ^lf452-integration\.[A-Za-z0-9]+$ && "$LF452_CID_ROOT" = /* && -d "$LF452_CID_ROOT" && ! -L "$LF452_CID_ROOT" ]]
cid_dir="$(mktemp -d "$LF452_CID_ROOT/php.XXXXXX")"
exec docker --host unix:///var/run/docker.sock run --rm -i --name "$LF452_LAB_TAG-${cid_dir##*/}" --label "org.weblabs.lf452.lab=$LF452_LAB_TAG" --cidfile "$cid_dir/php.cid" --platform linux/amd64 --network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 256m --cpus 1 --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev,size=32m,mode=1777 \
 --mount "type=bind,src=$LF452_INTEGRATION_DIR/fake-relay.php,dst=/fake-relay.php,readonly" --mount "type=bind,src=$1,dst=/spool" \
 --entrypoint /usr/local/bin/php "$LF452_PHP_IMAGE" -n -d allow_url_fopen=0 -d allow_url_include=0 \
 -d disable_functions=mail,curl_init,curl_exec,fsockopen,pfsockopen,stream_socket_client,socket_create,exec,shell_exec,system,passthru,popen,proc_open /fake-relay.php /spool


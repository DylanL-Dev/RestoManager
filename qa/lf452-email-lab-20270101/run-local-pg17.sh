#!/usr/bin/env bash
# Standalone infrastructure smoke. Does not execute application SQL or network mail.
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd)"
PG_BIN="${1:?absolute path to existing PostgreSQL 17 bin directory}"
[[ "$PG_BIN" = /* && "$(id -u)" != 0 ]]
for c in initdb pg_ctl psql; do [[ -x "$PG_BIN/$c" ]]; done
[[ "$("$PG_BIN/initdb" --version)" =~ PostgreSQL\)\ 17\. ]]
cd "$here"
node -e 'require("./node_modules/pg/package.json")' >/dev/null
lab="$(mktemp -d /tmp/lf452-local.XXXXXX)"
started=0
clean() {
 if (( started )) || { [[ -d "$lab/data" ]] && "$PG_BIN/pg_ctl" -D "$lab/data" status >/dev/null 2>&1; }; then "$PG_BIN/pg_ctl" -D "$lab/data" -m fast -w stop >/dev/null || { echo "STOP failed: private lab retained" >&2; return 1; }; fi
 rm -rf -- "$lab"
}
trap clean EXIT
mkdir "$lab/socket"
openssl rand -hex 32 > "$lab/fixture-password"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -sha256 -subj /CN=LF452SyntheticCA -keyout "$lab/ca.key" -out "$lab/ca.crt" >/dev/null 2>&1
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -sha256 -subj /CN=LF452WrongCA -keyout "$lab/wrong.key" -out "$lab/wrong.crt" >/dev/null 2>&1
openssl req -new -newkey rsa:2048 -nodes -subj /CN=127.0.0.1 -keyout "$lab/server.key" -out "$lab/server.csr" >/dev/null 2>&1
printf '%s\n' 'subjectAltName=IP:127.0.0.1' 'extendedKeyUsage=serverAuth' > "$lab/server.ext"
openssl x509 -req -in "$lab/server.csr" -CA "$lab/ca.crt" -CAkey "$lab/ca.key" -CAcreateserial -days 1 -sha256 -extfile "$lab/server.ext" -out "$lab/server.crt" >/dev/null 2>&1
openssl verify -CAfile "$lab/ca.crt" -verify_ip 127.0.0.1 "$lab/server.crt"
"$PG_BIN/initdb" -D "$lab/data" -U lf452_bootstrap --auth-local=trust --auth-host=scram-sha-256 --no-locale --encoding=UTF8 >/dev/null
port="$(node -e 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
cat >> "$lab/data/postgresql.conf" <<CONF
listen_addresses = '127.0.0.1'
port = $port
unix_socket_directories = '$lab/socket'
ssl = on
ssl_cert_file = '$lab/server.crt'
ssl_key_file = '$lab/server.key'
password_encryption = 'scram-sha-256'
log_connections = off
log_statement = 'none'
CONF
cat > "$lab/data/pg_hba.conf" <<'HBA'
local all lf452_bootstrap trust
hostssl postgres lf452_lab 127.0.0.1/32 scram-sha-256
host all all 127.0.0.1/32 reject
HBA
"$PG_BIN/pg_ctl" -D "$lab/data" -l "$lab/pg.log" -w start >/dev/null
started=1
# Random fictitious password, transferred via stdin only; do not print.
{ printf "CREATE ROLE lf452_lab LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"; tr -d '\n' < "$lab/fixture-password"; printf "';\n"; } | env -i PATH="$PATH" "$PG_BIN/psql" -X -v ON_ERROR_STOP=1 -h "$lab/socket" -p "$port" -U lf452_bootstrap postgres >/dev/null
env -i PATH="$PATH" node "$here/tls-probe.cjs" "$lab" "$port"

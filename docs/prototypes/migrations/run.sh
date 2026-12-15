#!/usr/bin/env bash
# PROTOTYPE — throwaway. Starts a disposable loopback PostgreSQL cluster, runs both experiments.
set -eu
cd "$(dirname "$0")"
dir=$(mktemp -d)
trap 'pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
port=$(shuf -i 30000-50000 -n 1)
pw=$(cat /proc/sys/kernel/random/uuid)
echo "$pw" > "$dir/password"
initdb -D "$dir/data" -U demo --pwfile="$dir/password" -A scram-sha-256 --locale=C -E UTF8 >/dev/null
pg_ctl -D "$dir/data" -l "$dir/log" -o "-k $dir -h 127.0.0.1 -p $port" -w start >/dev/null
echo "bun $(bun --version), $(postgres --version)"
DEMO_URL="postgres://demo:$pw@127.0.0.1:$port/postgres" bun pg.ts
SQLITE_DIR="$dir" bun sqlite.ts

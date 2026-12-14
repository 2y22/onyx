#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
bun install --frozen-lockfile
bun generate.ts
dir=$(mktemp -d)
trap 'pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
port=$(shuf -i 30000-50000 -n 1)
pw=$(cat /proc/sys/kernel/random/uuid)
echo "$pw" > "$dir/password"
initdb -D "$dir/data" -U demo --pwfile="$dir/password" -A scram-sha-256 --locale=C -E UTF8 >/dev/null
pg_ctl -D "$dir/data" -l "$dir/log" -o "-k $dir -h 127.0.0.1 -p $port" -w start
DEMO_URL="postgres://demo:$pw@127.0.0.1:$port/postgres" bun experiment.ts

#!/usr/bin/env bash
# PROTOTYPE — throwaway. Saturation run: server pinned to CPU 0 (its SMT sibling idle),
# load generator on other cores. Usage: e2e.sh DECODER PATH BODY SECONDS CONC PORT
set -euo pipefail
cd "$(dirname "$0")"
OHA=$(cat .oha-path)
DEC=$1; P=$2; BODY=$3; SECS=$4; C=$5; PORT=${6:-3100}
DECODER=$DEC PORT=$PORT taskset -c 0 bun ts/server.ts >/dev/null 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; wait $SRV 2>/dev/null || true' EXIT
for i in $(seq 50); do curl -s -o /dev/null -X POST "http://127.0.0.1:$PORT/noop" && break; sleep 0.1; done
taskset -c 2-5,8-11 $OHA -z 2s -c $C --no-tui -m POST -T application/json -D "bodies/$BODY" "http://127.0.0.1:$PORT$P" >/dev/null 2>&1
taskset -c 2-5,8-11 $OHA -z ${SECS}s -c $C --no-tui --output-format json -m POST -T application/json -D "bodies/$BODY" "http://127.0.0.1:$PORT$P" \
  | bun -e 'const r=JSON.parse(await Bun.stdin.text()); const codes=r.statusCodeDistribution; const ok=codes["201"]??0; const all=Object.values(codes).reduce((a,b)=>a+b,0); console.log(JSON.stringify({rps: ok/r.summary.total, p50: r.latencyPercentiles.p50*1e3, p99: r.latencyPercentiles.p99*1e3, okRate: ok/all, codes}))'

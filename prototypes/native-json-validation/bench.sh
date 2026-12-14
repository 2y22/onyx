#!/usr/bin/env bash
# PROTOTYPE — throwaway. Paired, rotated saturation runs. Output: results/e2e.jsonl
set -uo pipefail
cd "$(dirname "$0")"; mkdir -p results
REPS=${REPS:-8}; SECS=${SECS:-6}
DECS=(ts rust zig)
for rep in $(seq $REPS); do
  for b in single batch10 batch100 batch1000; do
    P=$([ $b = single ] && echo /users || echo /users/import)
    C=$([ $b = batch1000 ] && echo 16 || echo 32)
    # rotate order each repetition
    for k in 0 1 2; do
      d=${DECS[$(( (k + rep) % 3 ))]}
      r=$(./e2e.sh $d $P $b.json $SECS $C 3200)
      echo "{\"rep\":$rep,\"payload\":\"$b\",\"decoder\":\"$d\",\"r\":$r}" | tee -a results/e2e.jsonl
    done
  done
done

#!/usr/bin/env bash
# 大きな部屋の分けた総当たり（tests/model、docs/verification.md）の、1 つのジョブの分を回す。
# ジョブ JOB（0 から）は、層 SH_MC_LAYER を JOBS×PROCS に分けたうちの JOB*PROCS 〜 JOB*PROCS+PROCS-1 番目を、
# PROCS 個の処理で同時に回す（ランナーの CPU の数だけ）。どれかが落ちたら落ちる。
set -euo pipefail
: "${SH_MC_ROOM:?}" "${SH_MC_LAYER:?}" "${JOB:?}" "${JOBS:?}" "${PROCS:?}"
total=$((JOBS * PROCS))
pids=()
for p in $(seq 0 $((PROCS - 1))); do
  shard=$((JOB * PROCS + p))
  SH_MC_SHARD="$shard/$total" pnpm model tests/model/full.test.ts >"model-shard-$shard.log" 2>&1 &
  pids+=("$!")
done
status=0
for i in "${!pids[@]}"; do
  shard=$((JOB * PROCS + i))
  if wait "${pids[$i]}"; then
    echo "::group::分け前 $shard/$total"
  else
    status=1
    echo "::error::層 $SH_MC_LAYER の分け前 $shard/$total が落ちた"
    echo "::group::分け前 $shard/$total（落ちた）"
  fi
  cat "model-shard-$shard.log"
  echo "::endgroup::"
done
exit "$status"

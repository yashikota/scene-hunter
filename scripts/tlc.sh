#!/usr/bin/env bash
# spec/ の TLA+ のモデルを TLC で検査する。
#   今のコード（spec/*.cfg）：全部の性質が成り立つこと。
#   直す前（spec/bugs/*.cfg）：性質が破れること（モデルが甘くてバグを見逃していないことの確認）。
# 使い方：TLA2TOOLS=path/to/tla2tools.jar scripts/tlc.sh
set -euo pipefail
cd "$(dirname "$0")/../spec"
jar="${TLA2TOOLS:?TLA2TOOLS に tla2tools.jar のパスを入れる}"
tlc() { java -XX:+UseParallelGC -cp "$jar" tlc2.TLC -workers auto -deadlock -cleanup -config "$1" GmTransfer.tla; }

status=0
echo "== GmTransfer.cfg（今のコード）"
if ! tlc GmTransfer.cfg; then
  echo "::error::GmTransfer.cfg で性質が破れた"
  status=1
fi
for cfg in bugs/*.cfg; do
  echo "== $cfg（直す前。破れるはず）"
  # TLC の終了コード：12 は不変条件（Safety）、13 は時相の性質（Liveness）が破れた
  rc=0
  out=$(tlc "$cfg" 2>&1) || rc=$?
  if [ "$rc" -eq 12 ] || [ "$rc" -eq 13 ]; then
    echo "$out" | grep -m1 -E "^Error: .*(violated|is violated)" || echo "破れた（終了コード $rc）"
  elif [ "$rc" -eq 0 ]; then
    echo "::error::$cfg で性質が破れなかった（モデルがこのバグを捉えていない）"
    status=1
  else
    echo "$out" | tail -30
    echo "::error::$cfg が性質の違反以外の理由で失敗した（終了コード $rc）"
    status=1
  fi
done
exit $status

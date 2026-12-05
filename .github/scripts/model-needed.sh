#!/usr/bin/env bash
# 大きな部屋の分けた総当たり（model-check.yml）は時間がかかるので、PR と main への push では、
# ゲームの流れ（GM の状態機械・プレイヤーの画面・共有の型と採点）か検査そのものが変わったときだけ回す。
# 週に一度の定期実行と手動の実行では必ず回す。
#
# 使う環境変数：GITHUB_EVENT_NAME, GITHUB_OUTPUT, BASE_SHA（PR の base か、push の前の commit）, HEAD_SHA
set -euo pipefail

decide() {
  echo "run=$1" >>"$GITHUB_OUTPUT"
  echo "model: run=$1 ($2)"
  exit 0
}

case "$GITHUB_EVENT_NAME" in
  pull_request | push) ;;
  *) decide true "event $GITHUB_EVENT_NAME" ;;
esac
if [[ -z "${BASE_SHA:-}" || "$BASE_SHA" =~ ^0+$ ]]; then decide true "no base commit"; fi
if ! git cat-file -e "$BASE_SHA^{commit}" 2>/dev/null; then decide true "base $BASE_SHA not fetched"; fi

mapfile -t files < <(git diff --name-only "$BASE_SHA...$HEAD_SHA")
for f in "${files[@]}"; do
  case "$f" in
    src/client/game/* | src/shared/* | tests/model/* | tests/unit/gameModel.ts) decide true "changed: $f" ;;
    .github/workflows/model-*.yml | .github/scripts/model-*.sh | package.json | pnpm-lock.yaml) decide true "changed: $f" ;;
  esac
done
decide false "game flow unchanged (${#files[@]} files)"

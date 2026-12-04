#!/usr/bin/env bash
# 変更されたファイルが画像やドキュメントだけなら、e2e（本物のブラウザでのテスト）は動かさない。
# ワークフローごと paths で止めると、必須チェックにしたジョブが「待ち」のまま残るので、
# ワークフローは毎回動かし、このスクリプトの結果（run=true/false）でジョブを飛ばす（飛ばしたジョブは成功扱い）。
#
# 使う環境変数：GITHUB_EVENT_NAME, GITHUB_OUTPUT, BASE_SHA（PR の base か、push の前の commit）, HEAD_SHA
set -euo pipefail

decide() {
  echo "run=$1" >>"$GITHUB_OUTPUT"
  echo "e2e: run=$1 ($2)"
  exit 0
}

case "$GITHUB_EVENT_NAME" in
  pull_request | push) ;;
  *) decide true "event $GITHUB_EVENT_NAME" ;;
esac
if [[ -z "${BASE_SHA:-}" || "$BASE_SHA" =~ ^0+$ ]]; then decide true "no base commit"; fi
if ! git cat-file -e "$BASE_SHA^{commit}" 2>/dev/null; then decide true "base $BASE_SHA not fetched"; fi

mapfile -t files < <(git diff --name-only "$BASE_SHA...$HEAD_SHA")
if [[ ${#files[@]} -eq 0 ]]; then decide true "no changed files found"; fi

for f in "${files[@]}"; do
  case "$f" in
    docs/* | *.md | LICENSE | .github/ISSUE_TEMPLATE/*) ;;
    *.png | *.jpg | *.jpeg | *.gif | *.webp | *.avif | *.svg | *.ico) ;;
    *) decide true "code changed: $f" ;;
  esac
done
decide false "only assets/docs changed (${#files[@]} files)"

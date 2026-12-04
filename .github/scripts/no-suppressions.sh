#!/usr/bin/env bash
# lint と型の検査を黙らせるコメント（oxlint-disable、eslint-disable、@ts-ignore、@ts-expect-error、@ts-nocheck）を禁じる。
# 引っかかったら、コメントで逃げずにコードを直す。生成されたルートの木（routeTree.gen.ts）は除く。
set -euo pipefail

pattern='(oxlint|eslint)-disable|@ts-(ignore|expect-error|nocheck)'
if git grep -nE "$pattern" -- \
  ':!src/client/routeTree.gen.ts' \
  ':!.github/scripts/no-suppressions.sh'; then
  echo "::error::lint や型の検査を黙らせるコメントがあります。コードを直してください。"
  exit 1
fi

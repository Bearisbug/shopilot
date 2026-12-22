#!/usr/bin/env bash
# 设计师测试站的开发模式实例：跟着 ui-live 分支走，推送后几秒内热更新。
set -euo pipefail
[ -d .git ] || { git init -q; git remote add origin https://github.com/Bearisbug/shopilot.git; }
pull() { timeout 60 git fetch -q --depth 1 origin ui-live && git reset -q --hard FETCH_HEAD; }
pull || [ -f package.json ]
CI=1 pnpm install --frozen-lockfile
node node_modules/next/dist/bin/next dev -H 0.0.0.0 -p 3000 &
next=$!
trap 'kill "$next"; exit 0' TERM INT
deps=$(git rev-parse HEAD:pnpm-lock.yaml)
while kill -0 "$next" 2>/dev/null; do
  pull || true
  # 依赖变了就退出，由 Docker 重启时重装
  [ "$(git rev-parse HEAD:pnpm-lock.yaml)" = "$deps" ] || { kill "$next"; exit 1; }
  sleep 3 & wait $!
done
exit 1

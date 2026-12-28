#!/usr/bin/env bash
# 服务器 /srv/shopilot/remote.sh 的事实源副本：一次发布在服务器上的四个动作，CI（.github/workflows/deploy.yml）
# 与本机兜底（deploy/release.sh）共用。源码须已同步到 /srv/shopilot/build/。
#   remote.sh switch <TAG>   构建镜像 → 备份 → db 配置有变时重建 db → 迁移 → 切到新版本（先 web 后 worker，web 重建时几秒不可用）
#   remote.sh health <TAG>   直连 127.0.0.1:3001 断言本项目标识与版本
#   remote.sh confirm <TAG>  记为最后一次验证健康的版本，清理旧镜像与构建缓存，确保每日备份的 crontab 在
#   remote.sh rollback       切回 .last_good
# docker 命令一律接 </dev/null：脚本经 ssh 标准输入传来时，不接会把余下的脚本当输入吞掉。
# web 与 worker 必须分开重建：同一条 up 里 Compose 要等两个旧容器都停完才启动新容器，
# 而 worker 优雅停机最长等 110 秒让任务收尾，web 会跟着停这么久（2026-10-15 实测全站 503 约 110 秒）。
set -euo pipefail
cd /srv/shopilot
cmd=${1:?用法见文件头}

case "$cmd" in
  switch)
    TAG=${2:?缺 TAG}
    # 构建期间停掉同机的设计师测试站：它常驻 1.2–2.5 GB，和构建一起会把内存挤进交换区，
    # 2026-12-22 因此接口最慢 25 秒、数据库重启一次。停着时 Caddy 把 /ui-test 等页面转给生产容器；不管成败，退出时都拉起来
    live=/srv/shopilot-ui-live/compose.yaml
    if [ -f "$live" ]; then
      trap 'docker compose -f "$live" start </dev/null || echo "测试站没有拉起来，见 docs/DEPLOY.md 第 8.1 节"' EXIT
      docker compose -f "$live" stop </dev/null || true
    fi
    # 构建输出先写进临时文件：成功只打印最后 3 行，失败打印最后 60 行，让 Actions 日志里看得到报错原因
    log=$(mktemp)
    if ! docker build -t "shopilot:$TAG" build </dev/null >"$log" 2>&1; then
      tail -60 "$log"; rm -f "$log"; exit 1
    fi
    tail -3 "$log"; rm -f "$log"
    ./backup.sh </dev/null
    # db 的启动参数等配置改了才重建（约 10 秒连不上库），没改时什么都不做；放在迁移之前，迁移按新配置跑
    docker compose up -d --wait --wait-timeout 120 db </dev/null
    sed -i "s/^TAG=.*/TAG=$TAG/" .env
    docker compose run --rm migrate </dev/null
    # 容器重建后旧日志就没了：切换前把 web、worker 的日志压缩存进 logs/，留最近 30 份
    mkdir -p logs
    docker compose logs --no-color -t web worker </dev/null 2>/dev/null | gzip > "logs/until-$(date +%Y%m%d-%H%M)-$TAG.log.gz" || true
    ls -1t logs/until-* 2>/dev/null | tail -n +31 | xargs -r rm --
    docker compose up -d --wait --wait-timeout 180 web </dev/null
    docker compose up -d --wait --wait-timeout 300 worker </dev/null
    ;;
  health)
    TAG=${2:?缺 TAG}
    body=$(curl -fsS --retry 12 --retry-delay 5 --retry-all-errors http://127.0.0.1:3001/api/health)
    echo "$body"
    # 身份断言：端口上若是别的服务，HTTP 照样 200
    echo "$body" | grep -q '"service":"shopilot"' || { echo "健康响应缺本项目标识"; exit 1; }
    echo "$body" | grep -q "\"version\":\"$TAG\"" || { echo "运行的不是 $TAG"; exit 1; }
    ;;
  confirm)
    TAG=${2:?缺 TAG}
    echo "$TAG" > .last_good
    # 镜像只留最新 5 个（含当前与上一个健康版本）；构建缓存总量压到 10 GB（每次发布新增 2–4 GB，按天数清会撑满 96 GB 系统盘）
    docker images shopilot --format '{{.Tag}}' </dev/null | tail -n +6 | xargs -r -I{} docker rmi "shopilot:{}" >/dev/null || true
    docker builder prune -f --max-used-space 10GB </dev/null >/dev/null
    # 每日 03:30（服务器时区 Asia/Kuala_Lumpur）备份；幂等写入 deploy 用户的 crontab
    mkdir -p backups
    line="30 3 * * * /srv/shopilot/backup.sh >> /srv/shopilot/backups/backup.log 2>&1"
    { crontab -l 2>/dev/null | grep -vF "/srv/shopilot/backup.sh" || true; echo "$line"; } | crontab -
    ;;
  rollback)
    [ -s .last_good ] || { echo "没有健康版本记录，跳过回滚"; exit 0; }
    GOOD=$(cat .last_good)
    echo "切回 $GOOD"
    sed -i "s/^TAG=.*/TAG=$GOOD/" .env
    docker compose up -d --wait --wait-timeout 180 web </dev/null
    docker compose up -d --wait --wait-timeout 300 worker </dev/null
    ;;
  *)
    echo "未知命令 $cmd"; exit 2 ;;
esac

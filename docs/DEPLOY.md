# Shopilot 部署手册

本手册是 Shopilot 部署操作的唯一出处：发布、看日志、回滚、密钥位置、备份恢复都照这里做。上线时做了什么、还缺什么见 [LAUNCH.md](LAUNCH.md)。push 到 `main` 即自动发布；单实例部署，发布时有几秒不可用。

## 1. 环境信息表

| 项 | 值 |
| --- | --- |
| 部署目标 | `server-docker` |
| 服务器 | shopilot-prod · AWS ap-east-1（香港）· EC2 t4g.large（2 vCPU / 8 GB，ARM，突发型）· 100 GB gp3 · 固定公网 IP（即 `dig +short shopilot.live`）· AWS profile `kando`。实例、磁盘、固定 IP、安全组都带标签 `project=shopilot`，ID 用 `aws ec2 describe-instances --profile kando --region ap-east-1 --filters Name=tag:project,Values=shopilot` 这类命令查 |
| SSH | `ssh -i ~/.ssh/shopilot-hk.pem deploy@shopilot.live`（应用操作）；`ubuntu@` 同一把密钥（系统维护，有 sudo）。安全组 `shopilot-web` 的 22 端口按来源 IP 放行。部署时由 CI 临时放行运行器并在结束时收回。人工维护前先检查已有授权 |
| 应用目录 | `/srv/shopilot/`：`compose.yaml`、`.env`（`TAG=` 版本指针）、`.env.production`（运行时配置与密钥）、`.last_good`、`backup.sh`、`remote.sh`、`backups/`、`build/`（发布时同步的源码） |
| 镜像 | 在服务器上原生构建（ARM），不推镜像仓库：`shopilot:<TAG>`，`TAG` = commit 哈希，只留最新 5 个。接入 git 之前的两个版本 TAG 是 `<日期-时分>-<源码指纹>` |
| 发布策略 | recreate 单实例（降级，原因见 LAUNCH.md 遗留登记） |
| 代码仓库 | [Bearisbug/shopilot](https://github.com/Bearisbug/shopilot)（公开），默认分支 `main`。内部评审材料、录屏和运行环境配置保留在仓库外 |
| CI | GitHub Actions `.github/workflows/deploy.yml`；环境契约 = 仓库根 `deploy.yaml`。部署时经 AWS OIDC 角色 `shopilot-gha-deploy`（ARN 在仓库变量 `AWS_DEPLOY_ROLE_ARN`）给本次 runner IP 临时放行安全组（仓库变量 `DEPLOY_SG_ID`）的 22 端口，结束时收回 |
| Synco 编排 | 未挂接 |
| 进程 | `web`（Next，容器 3000）、`worker`（pg-boss 后台任务）、`db`（PostgreSQL 17 + pgvector，预加载 pg_stat_statements，不发布宿主端口）；数据卷 `shopilot_pgdata`、`shopilot_appdata`（上传、发票、导出包，挂在 `/data`） |
| 端口 | `127.0.0.1:3001` → web 容器 `3000`（经 Caddy 反代对外；改端口须同步 `deploy/shopilot.caddy`）。仓库根 `compose.yaml` 的 `127.0.0.1:5460` 是本机开发库，不部署。`127.0.0.1:3002` 是经典版演示实例（第 8 节），经 Caddy 的 8443 对外 |
| 域名 | `https://shopilot.live` |
| DNS | Cloudflare（账号令牌取自 Bitwarden `CLOUDFLARE_ACCOUNT_TOKEN_RW`）· A 记录 `shopilot.live → 服务器固定 IP`，DNS only 灰云；另有飞书企业邮箱的 TXT（站点验证、SPF）与 3 条 MX |
| 反代配置 | `/etc/caddy/sites/shopilot.caddy`（事实源 `deploy/shopilot.caddy`；主 Caddyfile 只有 `import sites/*.caddy`），证书由 Caddy 自动向 Let's Encrypt 申请与续期 |
| 健康检查 | `https://shopilot.live/api/health`，响应含 `"service":"shopilot"`、`"slot":"primary"`、`"version":"<TAG>"`、`"db":"ok"`；Caddy 的 `health_body` 只认含 `"service":"shopilot"` 的上游 |
| 发信 | 飞书企业邮箱 `no-reply@shopilot.live`，SMTP `smtp.feishu.cn:465`；Worker 的 `email.send` 任务发出，结果记在 `email_outbox.status` |

## 2. 日常发布

push 到 `main` 即发布（只改 `docs/` 或 Markdown 文件的推送不触发），进度看仓库 Actions 页，手动重跑用 Actions 页的 Run workflow。流程：质量门（PostgreSQL 服务容器上迁移加种子，`pnpm lint`、`vitest`、`pnpm build`、`pnpm typecheck`）→ 建 GitHub deployment → AWS OIDC 临时放行 runner 的 SSH → rsync 源码到 `/srv/shopilot/build/`（排除表 `deploy/rsync-exclude`），同步 `compose.yaml`、`backup.sh`、`remote.sh` → `remote.sh switch <commit>`（服务器构建镜像（不重复跑类型检查，质量门已在同一提交上跑过）、`backup.sh` 备份、`db` 的启动参数等配置改了时重建 db（约 10 秒连不上库，没改时跳过）、`docker compose run --rm migrate`、切 TAG 后先重建 web 再重建 worker）→ 健康检查（`remote.sh health` 直连 3001 断言本项目标识与版本，再经 `https://shopilot.live/api/health` 确认对外已是新版本）→ `remote.sh confirm`（写 `.last_good`、清理旧镜像与 7 天前的构建缓存）→ 收回 SSH 放行。

切换或健康检查失败时，「失败回滚」步执行 `remote.sh rollback` 切回 `.last_good`，GitHub deployment 标为 failure 并带 `rolled_back`。PR 只跑质量门，不部署。

上线资格：改动已按 `docs/TEST.md` 回归策略跑过受影响用例与冒烟集。数据库迁移必须向后兼容：回滚只切镜像、不回退表结构，旧版本要能在新表结构上运行。

## 3. 查日志 / 排障

- 应用日志：`ssh -i ~/.ssh/shopilot-hk.pem deploy@shopilot.live` → `cd /srv/shopilot && docker compose logs -f --tail 200 web worker`。
- 往期日志：容器每次发布都会重建，当前容器只有本次发布之后的日志；发布脚本在切换前把上一版的 web、worker 日志存成 `/srv/shopilot/logs/until-<时间>-<版本>.log.gz`，留最近 30 份，用 `zcat` 查看。
- 容器状态：`docker compose ps`，web 要 healthy；`worker` 没有健康检查，看日志里有 `"msg":"worker ready"`。
- 当前版本：`curl -sS https://shopilot.live/api/health` 看 `version`；`cat /srv/shopilot/.last_good` 是最后一次验证健康的版本。
- 邮件没发出：`docker compose exec db psql -U shopilot -d shopilot -c "select to_email, template, status, created_at from email_outbox order by created_at desc limit 10"`，`queued` 长时间不变时看 worker 日志里 `email.send` 的报错。
- 慢查询：`db` 容器预加载了 `pg_stat_statements`，按总耗时取前 10：`docker compose exec -T db psql -X -U shopilot -d shopilot -c "select calls, round(total_exec_time) as total_ms, round(mean_exec_time::numeric, 1) as mean_ms, rows, left(regexp_replace(query, '\s+', ' ', 'g'), 120) as query from pg_stat_statements order by total_exec_time desc limit 10"`；统计从上次 db 重启或 `pg_stat_statements_reset()` 起累计，起算时刻看 `select stats_reset from pg_stat_statements_info`。
- 站点返回 503：Caddy 判定上游不健康。`sudo journalctl -u caddy -n 50`，出现 `response body failed expectations` 说明 3001 端口上的不是本项目；否则看 web 容器是否 healthy。
- 平台推送：Shopee 推送打到 `https://shopilot.live/api/webhooks/shopee/<应用ID>`，TikTok 打到 `.../api/webhooks/tiktok/<应用ID>`；收到但验签失败时 web 日志有记录。
- 磁盘：`df -h /`；镜像与构建缓存由发布脚本清理，备份保留 7 份。本机不构建镜像，本机侧无需清理。
- 发布构建失败：发布失败且停在「切换新版本」步时，Actions 日志里有服务器构建输出的最后 60 行；构建时 `src/app/layout.tsx` 的 `next/font/google` 会在线下载字体，偶发下载失败时重跑失败的 job（`gh run rerun <run id> --failed`）。
- 发布连接断开：构建和备份各有几分钟没有输出，ssh 每 20 秒保活一次，2 分钟没回应就报错并执行「失败回滚」。连接一断，服务器上的脚本也会退出，设计师测试站可能还停着；重跑失败的 job 会在结束时拉起它，不重跑就按第 8.1 节拉起。

## 4. 回滚

切回最后一次验证健康的版本：

```bash
ssh -i ~/.ssh/shopilot-hk.pem deploy@shopilot.live 'cd /srv/shopilot && GOOD=$(cat .last_good) \
  && sed -i "s/^TAG=.*/TAG=$GOOD/" .env \
  && docker compose up -d --wait --wait-timeout 180 web </dev/null \
  && docker compose up -d --wait --wait-timeout 300 worker </dev/null \
  && curl -fsS 127.0.0.1:3001/api/health'
```

回到更早的版本：`docker images shopilot` 列出服务器上留存的 5 个 TAG，把 `GOOD=$(cat .last_good)` 换成 `GOOD=<TAG>`。回滚只换镜像，不回退数据库；需要回退数据时按第 6 节恢复备份。回滚后在第 10 节登记一行。

## 5. 密钥清单（只有键名，无值）

| 层 | 键名 | 用途 |
| --- | --- | --- |
| GitHub Secrets | `DEPLOY_HOST` / `DEPLOY_USER` / `DEPLOY_SSH_KEY` | CI 登录服务器（专用部署密钥对 `gha-deploy@shopilot`，公钥在 deploy 用户的 authorized_keys） |
| GitHub 仓库变量（非密钥） | `AWS_DEPLOY_ROLE_ARN` / `DEPLOY_SG_ID` | CI 要扮演的 IAM 角色与要临时放行的安全组 |
| AWS IAM | 角色 `shopilot-gha-deploy`（OIDC，只信任 `repo:Bearisbug@109200659/shopilot@1419523711:ref:refs/heads/main`，GitHub 不可变主体格式，仓库删除重建后要改） | CI 临时放行 SSH，只能改 `shopilot-web` 安全组的入站规则；无长期 AWS 密钥 |
| 服务器 `/srv/shopilot/.env.production`（权限 600，属主 deploy） | 见项目根 `.env.example`（运行时键名唯一登记处） | 运行时配置与密钥，仅此一份 |
| 本机 `~/.ssh/shopilot-hk.pem` | EC2 密钥对 `shopilot-hk`（ed25519） | SSH 登录 ubuntu 与 deploy |
| Bitwarden | `DEEPSEEK_API_KEY`、`SHOPILOT_SMTP_PASS`、`SHOPILOT_JEV_API_KEY`、`CLOUDFLARE_ACCOUNT_TOKEN_RW` | 前三项供服务器运行时使用，JEV 对应 `JEV_API_KEY`。最后一项只在改 DNS 时用 |

`POSTGRES_PASSWORD`、`BETTER_AUTH_SECRET`、`APP_ENCRYPTION_KEY` 在服务器上用 openssl 生成，不入 Bitwarden、不离开服务器。`APP_ENCRYPTION_KEY` 加密了库里的平台凭证与店铺 token，丢失后这些凭证无法解密，只能让商户重新填写与授权；更换它之前先导出并重新加密全部平台凭证。

## 6. 数据库备份与恢复

- 备份方式与频率：deploy 用户的 crontab 每天 03:30（服务器时区 Asia/Kuala_Lumpur）执行 `/srv/shopilot/backup.sh`（这条 crontab 由发布脚本 `remote.sh confirm` 每次幂等写入，`crontab -l` 可核对），`pg_dump` 压缩成 `backups/db-<时间>.sql.gz`，上传文件卷打包成 `backups/files-<时间>.tar.gz`，各保留 7 份，日志在 `backups/backup.log`。备份与数据在同一块盘上，机器丢失时备份一起丢失（见 LAUNCH.md 遗留登记）。
- 手动立即备份：`ssh ... deploy@shopilot.live /srv/shopilot/backup.sh`；发布脚本在迁移前也会先备份一次。
- 恢复步骤：先停应用写入 `docker compose stop web worker`；`docker compose exec -T db psql -U shopilot -d postgres -c "drop database shopilot" -c "create database shopilot"`；`gunzip -c backups/db-<时间>.sql.gz | docker compose exec -T db psql -U shopilot -d shopilot -v ON_ERROR_STOP=1`；上传文件用 `docker run --rm -v shopilot_appdata:/data -v /srv/shopilot/backups:/in alpine sh -c "rm -rf /data/* && tar xzf /in/files-<时间>.tar.gz -C /data"`；最后 `docker compose up -d --wait web worker` 并检查健康端点。
- 迁移执行点：发布脚本在切版本前执行 `docker compose run --rm migrate`（`scripts/db-migrate.ts`，按 `drizzle/` 迁移文件），之前已先备份。

## 7. 手动部署兜底（Actions 不可用时）

在项目根执行 `bash deploy/release.sh`：要求工作区已提交，版本号取当前 commit 哈希，步骤与 CI 相同（本机质量门 → 同步 → `remote.sh switch` → `health` → `confirm`，健康检查不过自动 `rollback`）。脚本也跑不动时逐条执行：

```bash
# 本机，项目根（工作区已提交）
TAG=$(git rev-parse HEAD)
pnpm lint && pnpm typecheck && (set -a; . ./.env; set +a; pnpm exec vitest run) && pnpm build
rsync -az --delete -e "ssh -i ~/.ssh/shopilot-hk.pem" --exclude-from=deploy/rsync-exclude ./ deploy@shopilot.live:/srv/shopilot/build/
scp -i ~/.ssh/shopilot-hk.pem deploy/compose.yaml deploy/backup.sh deploy/remote.sh deploy@shopilot.live:/srv/shopilot/

# 服务器（deploy 用户）
/srv/shopilot/remote.sh switch $TAG
/srv/shopilot/remote.sh health $TAG && /srv/shopilot/remote.sh confirm $TAG || /srv/shopilot/remote.sh rollback
```

## 8. 经典版演示实例（8443 端口）

给设计师看的 12-02 版（侧边导航、暖色主题），加上 `/ui-test` 设计师测试站，地址 `https://shopilot.live:8443`，所有人可访问，响应头带 `X-Robots-Tag: noindex, nofollow`。它和生产同机运行，但库、卷、密钥、端口都分开；数据全是种子假数据，平台、AI、知识库、飞书都用替身，不配 SMTP，所以不会发信。这个实例不进 CI，也不备份，坏了直接重建。

| 项 | 值 |
| --- | --- |
| 代码 | 分支 `classic` = `ab81885` + `/ui-test` + `deploy/classic/`，不合回 main；push 这个分支不触发部署 |
| 目录 | `/srv/shopilot-classic/`：`compose.yaml`（事实源 `classic` 分支 `deploy/classic/compose.yaml`）、`.env`（`TAG=`）、`.env.production`（服务器上随机生成的密钥加替身配置，不含任何生产密钥）、`build/`（源码） |
| 容器 | Compose 项目 `shopilot-classic`：`db`、`web`（`SLOT=classic`，`127.0.0.1:3002`）、`worker`；镜像 `shopilot-classic:<commit>`，卷 `shopilot-classic_pgdata`、`shopilot-classic_appdata`。生产 `remote.sh` 只清理名为 `shopilot` 的镜像，不会动这里 |
| 反代 | `/etc/caddy/sites/shopilot-classic.caddy`（事实源 `classic` 分支 `deploy/classic/shopilot-classic.caddy`），`health_body` 断言 `"slot":"classic"`；ufw 与安全组 `shopilot-web` 放行 TCP 8443 |
| 演示账号 | `owner@demo.test`、`admin2@demo.test`、`lead@demo.test`、`agent@demo.test`，口令见 `classic` 分支 `scripts/seed.ts` |

更新代码（`classic` 分支已提交）：

```bash
# 本机
TAG=$(git rev-parse classic)
git archive classic | gzip | ssh -i ~/.ssh/shopilot-hk.pem deploy@shopilot.live \
  "cd /srv/shopilot-classic && rm -rf build && mkdir build && tar -xz -C build && cp build/deploy/classic/compose.yaml . && echo TAG=$TAG > .env"

# 服务器（deploy 用户）
cd /srv/shopilot-classic && . ./.env
docker build -t shopilot-classic:$TAG build
docker compose run --rm migrate </dev/null && docker compose up -d --wait web worker
curl -s http://127.0.0.1:3002/api/health   # 应含 "slot":"classic" 与新 TAG
```

确认新版正常后，用 `docker rmi shopilot-classic:<旧 TAG>` 删掉旧镜像，磁盘紧张时只留一个。经 `ssh … 'bash -s' < 脚本` 执行时，`docker compose run` 和 `docker run` 都要加 `</dev/null`，否则它们会读走标准输入里后面的脚本，执行就停在那一步。

重置数据（回到种子状态）：

```bash
cd /srv/shopilot-classic && . ./.env
docker compose down -v && docker compose up -d --wait db
docker compose run --rm migrate </dev/null && docker compose up --no-start web worker
umask 077 && sed 's#@db:5432/#@127.0.0.1:5432/#' .env.production > .env.seed   # 种子脚本只接受本机地址的库
docker run --rm --network container:$(docker compose ps -q db) --env-file .env.seed -v shopilot-classic_appdata:/data shopilot-classic:$TAG node --import tsx scripts/seed.ts </dev/null
rm -f .env.seed && docker compose up -d --wait web worker
```

停用：`docker compose down -v`，`docker rmi shopilot-classic:$TAG`，删除 `/etc/caddy/sites/shopilot-classic.caddy` 后 `systemctl reload caddy`，`ufw delete allow 8443/tcp`，再撤掉安全组的 8443 入站规则。

## 8.1 设计师测试站的开发模式实例

`https://shopilot.live/ui-test`、`/design-system`、`/design-system/packages` 由同机一个 `next dev` 实例提供，推送 `ui-live` 分支后约 5 秒热更新到已打开的页面，不走 CI。它不连数据库、不带任何密钥，Compose 项目 `shopilot-ui-live`，目录 `/srv/shopilot-ui-live/`（事实源 `deploy/ui-live/`），`127.0.0.1:3003`，限 2.5 GB 内存、1 个 CPU。Caddy 只放行这三个页面和 `/ui-live/_next/` 下的静态资源与热更新；实例不健康时，三个页面回落到生产容器里的版本。

- 更新：`git push -f origin HEAD:refs/heads/ui-live`。定稿后再推 `main`，让生产容器里的版本跟上。依赖变化时容器自己重启重装。
- 日志：`cd /srv/shopilot-ui-live && docker compose logs --tail 100`。
- 改了 `deploy/ui-live/`：把文件同步到上面的目录，执行 `docker compose up -d --build`。
- 发布期间会停：`remote.sh switch` 构建前停掉这个实例、结束后拉起来，把内存让给构建，期间三个页面显示生产容器里的版本。没拉起来时执行 `cd /srv/shopilot-ui-live && docker compose start`。
- 停用：恢复 `deploy/shopilot.caddy` 里只有 `127.0.0.1:3001` 的写法并 `systemctl reload caddy`，再 `docker compose down -v`。

## 10. 变更记录

| 日期 | 事件 | 记录 |
| --- | --- | --- |
| 2026-10-14 | 服务器初始化 | Ubuntu 24.04 arm64；`sshd -T`：passwordauthentication no、permitrootlogin without-password；Docker 与 Compose v5.6.0（`up --help` 含 `--wait`）、`hello-world` 通过；Caddy v2.11.7，主 Caddyfile 改为 `import sites/*.caddy`；ufw 只放行 OpenSSH、80、443；2 GB swap；deploy 用户在 docker 组；新机无其他项目，端口 3001 无占用 |
| 2026-10-14 | 规格调整 | 用户确认 t4g.medium 后改为 m7g.large、磁盘 30 GB 扩到 100 GB（按 50+ 商户预估） |
| 2026-10-15 | 首次发布 `20261015-0003-7919068f` | 迁移完成；本机直连与 `https://shopilot.live/api/health` 均返回该版本、`db: ok`；`/mock/simulator`、`/dev/outbox`、`/api/mock/sim/state` 返回 404；外网直连 3001 不通；注册接口冒烟 201，验证邮件经飞书 SMTP 发出（`email_outbox.status = delivered`），冒烟商户已删除 |
| 2026-10-15 | 第二次发布与回滚演练 | `release.sh` 发布 `20261015-0019-27afec35`（TikTok Service ID，迁移 `0001` 只加列）；按第 4 节切回 `20261015-0003-7919068f`，对外版本随即变为旧版、`db: ok`（旧代码在新表结构上正常），再切回新版正常 |
| 2026-10-15 | 接入 git 与 CI | 建私有仓库 `Bearisbug/shopilot`，首个提交 `3ecfeed`；Actions 因 GitHub 账户扣款问题未启动，用 `deploy/release.sh` 兜底发布 `3ecfeedd82086833def69a5297677a164c20f92a`：本机质量门通过，直连与外网健康检查均返回该版本、`db: ok` |
| 2026-10-15 | 仓库公开与 CI 首次跑通 | 删库重建为单一提交 `c8a9ee3` 后公开；部署密钥轮换；OIDC 信任改为不可变主体；push `b84f0fb` 触发的 run 38606640331 通过质量门、部署、健康检查，临时 SSH 规则已收回 |
| 2026-10-15 | 只读接入 OBSBOT 影子 | `scripts/import-readonly.ts --setup` 建商户「OBSBOT 影子」（test@shopilot.live 管理员），2 个只读应用、11 家店；Shopee token 从现网只读重取后 `--tokens` 更新 6 家；`inbound.poll` 运行无报错，历史回补进行中 |
| 2026-10-15 | 发布期间全站 503 约 110 秒 | 文档提交 `df5ba5c` 触发的部署里，Compose 用同一条 `up` 重建 web 与 worker，要等旧 worker 优雅停机（等任务收尾 110 秒）后才启动新 web。`remote.sh` 改为先 web 后 worker 分开重建；只改文档的推送不再触发部署 |
| 2026-10-15 | 备份恢复演练 | `backup.sh` 生成 `db-20261015-0006.sql.gz`，恢复到临时库 `restore_drill` 后表数 56 与线上一致、迁移记录 1 与线上一致，临时库已删除 |
| 2026-11-04 | db 预加载 pg_stat_statements | push `b6f1982` 触发的 run 41790459141 通过；`remote.sh` 备份后重建 db（07:20:31 启动，`shared_preload_libraries` 为 `pg_stat_statements`），迁移 0020 建扩展 1.11；对外健康检查返回 `b6f1982`、`db: ok`；发布后约 2 分钟视图里 150 行，web 与 worker 无 error 级日志 |
| 2026-11-28 | 构建失败日志 | run 46046729731 首次在服务器构建失败，日志只留最后 3 行，仅见 `pnpm build` 退出码 1（推测 `next/font/google` 在线下载字体失败，日志截断无法确认）；在 vn-mini（linux/arm64 Docker）用同一 Dockerfile 构建提交 `492c388` 通过，重跑失败的 deploy job 后成功上线（约 5 分钟）。`deploy/remote.sh` 的 `switch` 改为先将构建输出写入临时文件：失败时打印最后 60 行并以退出码 1 结束（不执行后续备份、迁移与切换），成功时仍打印最后 3 行，临时文件随即删除 |
| 2026-11-30 | 资料检索改在自己库里做 | push `8ae9106`（资料检索改在 PostgreSQL 里做：向量加关键词融合取 10 段；同一任务只改写与检索一次；设计文档 v1.40）触发的 run 46397213172 全绿，质量门 10:08–10:12、部署 10:12–10:18（UTC）；迁移 0021 给 `knowledge_chunk` 加 `embedding`（vector 1024 维）与 `embedding_model` 两列、删掉 `dev_knowledge_stub.last_query`，`knowledge_chunk` 只加列，旧版本可在新表结构上运行；对外健康检查返回 `8ae9106`、`db: ok`，`.last_good` 已更新到该版本 |
| 2026-12-01 | 发布 `8ae9106` 后核对资料检索 | 临时放行 22 端口后一次 SSH 只读查库（只读事务、语句超时 30 秒），退出时收回临时规则，22 端口规则与查询前一致；11-30 10:18 至 12-01 04:16（UTC）共 14 份草稿（辅助 3、全接管 11），全部带检索快照，降级 0；改写、原文两路都走向量加关键词（`hybrid`），无报错，没有一次退回只用关键词（`keyword_only`）；合并后为空 0；问答检索与经验卡候选报错 0，14 份都检索到资料与问答；`knowledge_chunk` 共 426 段，向量全部算好；对照发布前 7 天（11-23 10:18 至 11-30 10:18 UTC）129 份草稿检索全部降级、合并后为空，原因是 AI Search 报 7069 monthly_query_quota_exceeded |
| 2026-12-02 | 今日看板（入口暂不开放）、经验卡改版、问答多语言与手机端修复 | push `ab81885`（设计文档 v1.41–v1.48）触发的 run 46818100775 全绿，质量门 05:34–05:38、部署 05:38–05:45（UTC）；切换前备份 `20261202-1342`，迁移 0022 新建 `assessment_target` 表、0023 给 `experience_card_version` 加 `benefits` 列并把已有整卡问答写进第 1 步、0024 给 `knowledge_qa` 加 `answer_variants`（默认空数组），都只加表、加列或给 JSON 补键，旧版本可在新表结构上运行；web 05:44:36 重建、05:44:42 健康，worker 05:44:44 健康；对外健康检查返回 `ab81885`、`db: ok` |
| 2026-12-15 | 工作台底栏、官网、质检、买家之声、多语言知识库、JEV 判分与 Shopee 会话核对 | [a7b66c6 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/49455725389)。香港生产环境先备份，迁移 0025 新增质检 2 表与 VOC 3 表。判分验证、会话补抓及幂等复查通过。线上公开页验证见 RUN-102。回滚应用保留新表。 |
| 2026-12-15 | Shopee 来信与可见历史消息优先采用 DeepSeek 译文 | [e05926f 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/49457250534)。复用现有翻译配置，无新增表。健康检查和公开页验证见 RUN-103。 |
| 2026-12-16 | 官网、认证页与客服工作区改版 | [`179b65a` 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/49640105948)。714 项自动化测试、类型检查和构建通过。切换前完成备份 `20261216-0439`，无新增数据库迁移。香港时间 04:41:32 首次探测到新版。239 次健康探测中，单实例切换时连续 3 次返回 503，前后健康响应相隔约 8 秒。随后 23 次均返回新版且数据库正常。Web 和 Worker 已启动，确认版本后撤销运行器的临时 SSH 规则。[RUN-225 公开页冒烟](test-runs/run-225-TC-SITE-007.json)通过。 |
| 2026-12-16 | 买家之声按产品统计的只读排查 | 正式版 `179b65a`。经授权仅为当前出口临时放行 SSH，使用只读事务核对订单、商品目录和产品对应关系，未读取买家原文或导出明细。查询后立即撤销临时规则，入站 22 端口原有 5 条规则逐项一致。未发布或改写业务数据。 |
| 2026-12-16 | 卖家 SKU 按店铺关联产品 | [`5475a60` 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/49719275914)。731 项自动化、lint、构建与类型检查通过。切换前完成备份 `20261216-1242`。迁移 `0026` 新增关联表，未预填商户数据。Web 和 Worker 启动成功，香港时间 12:44:36 首次探测到新版。216 次公开健康探测都返回 200 且数据库正常，其中最后 25 次为新版。确认版本后已收回运行器的临时 SSH 放行。公开页见 RUN-257。应用回滚时保留新表。 |
| 2026-12-16 | 买家之声按日期看市场，产品补充系列、类目与颜色 | [`0517eea` 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/49753079527)。隔离环境通过 858 项自动化、24 项免费冒烟、售前观察期复测及 14 项专项，未调付费模型。发布前备份 `20261216-1635`，迁移 `0027` 新增三个可空字段，未补填商户数据。Web、Worker 和数据库健康。110 次外部探测中，香港时间 16:37:22 有一次未取得有效响应，16:37:29 起连续 8 次读到新版且数据库正常。确认版本后已收回临时 SSH 放行，未回滚。公开页见 RUN-264。若回滚应用，保留新增字段。 |
| 2026-12-21 | 经典版演示实例上线 | 分支 `classic` 的 `5146b30`（`ab81885` 加 `/ui-test`），在服务器上构建镜像 `shopilot-classic:5146b30…`（约 6 分钟，2.53 GB）。构建前清理了 1 小时前的构建缓存（释放 3.8 GB）。迁移、种子共 2 个商户、11 家模拟店、25 段会话、22 个订单。`127.0.0.1:3002` 与 `https://shopilot.live:8443/api/health` 都返回 `slot: classic`、`db: ok`。演示账号登录后会话详情、替身翻译、订单镜像正常，`/ui-test` 交互正常，控制台 0 报错。容器经公网访问 8443 可达。三个容器共占内存约 355 MB。上线后磁盘剩 8.8 GB（91%），其中 `/srv/shopilot/backups` 占 46 GB。生产健康检查始终返回 `4eeb21b`、`db: ok`。临时 SSH 放行已撤，22 端口规则与操作前一致 |
| 2026-12-22 | 磁盘腾空间 | 磁盘 96G 已用 88G（91%），其中备份 46G、构建缓存 22G。经用户批准：`docker builder prune -af` 清掉 22.05GB 构建缓存，数据库与文件备份各从 14 份删到最近 7 份，`backup.sh` 改为保留 7 份；之后已用 48G（50%），备份 24G。临时放行 22 端口，结束后收回 |
| 2026-12-22 | OBSBOT.th 打开「AI 读图片和卡片」灰度 | 发布 `5cdd37d`（迁移 0039 加 `shop_reception.read_non_text`，默认关）后，经用户批准（D24、D28）用 SQL 只给 OBSBOT 商户的 OBSBOT.th（Shopee，工作时间内外都是辅助模式）设为开，其余 10 家店未动；直接改库没有走接待设置页，审计日志里没有这条操作。关掉：在接待设置页关闭该店开关，或把这一列改回 false。临时放行 22 端口，结束后收回 |
| 2026-12-22 | 经典版演示实例更新 | 按设计师意见改 `/ui-test`（气泡区留白、右栏边距与页签、按钮图标尺寸、阶段条空心点、链接样式），`classic` 分支与 main 同步，按第 8 节在服务器上重建两次：`ce0aff2`（对应 main `fccfe87`），再到 `08aec04`（对应 main `2199df9`）。迁移无变化，web 与 worker 重建后健康；`https://shopilot.live:8443/api/health` 返回 `08aec04…`、`slot: classic`、`db: ok`。旧镜像随即删除，只留当前一个，之后磁盘已用 69G（72%）。生产健康检查始终返回 `db: ok`。每次临时放行 22 端口，结束后收回，22 端口规则与操作前一致 |
| 2026-12-22 | 设计师测试站改为开发模式实例 | 第 8.1 节。服务器可用内存 4.5 GB 时启动，实例占 1.36 GB。推 `ui-live` 到已打开页面更新实测约 5 秒，页面不重载。`/ui-live/login`、`/ui-live/_next/mcp` 返回 404，生产健康检查 `db: ok`。回落到生产容器未演练。临时 SSH 放行已撤 |
| 2026-12-23 | OBSBOT 其余 10 家店打开「AI 读图片和卡片」 | 经用户批准，12:10（北京时间）用 SQL 把 OBSBOT 商户其余 10 家店的 `shop_reception.read_non_text` 设为开，其中 5 家 TikTok 店是自动模式；连同 OBSBOT.th 共 11 家全开，其他商户未动。直接改库没有走接待设置页，审计日志里没有这条操作。关掉：在接待设置页逐店关闭，或把这一列改回 false。临时放行 22 端口，结束后收回 |
| 2026-12-23 | 知识库检查页与按人权限 | [`4dfb886` 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/51278494932)。切换前备份 `20261223-1555`，迁移 0044（负责范围、主负责人、个人档位，并按现有分店回填）、0045（检查页 5 张表与 `experience_card.forked_from`）只加表和列。339 次外部健康探测中 1 次 502（15:57:58，北京时间），15:58:01 起为新版。上线后只读核对：OBSBOT 三位组长都保留「能改共用内容」，10 个格子都有主负责人，web 与 worker 无 error 日志。回滚只换镜像：旧版本不认个人档位，收回过的权限会重新打开；另存给本国的经验卡要先下架，否则会和原卡同时参与出稿 |
| 2026-12-24 | 出稿与重复内容建议 | [`206646d` 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/51517349066)，13:39（北京时间）起为新版，无数据库迁移。平台机器人回复不再挡住买家先发的图片，问答优先于资料，别的型号的资料不当依据，时间按店铺站点当地时间，回复夹别种文字时重写或转人工；重复内容建议改为先思考再答。上线后 web 与 worker 无 error 日志，还没有新版产出的真实回复可看。回滚只换镜像 |
| 2026-12-24 | 官网首页改版，发布连接加保活 | 第一次 [`e2899e4`](https://github.com/Bearisbug/shopilot/actions/runs/51610593491) 停在「切换新版本」，30 分钟后超时取消，线上仍是 `206646d`，访问正常；设计师测试站从 23:08（北京时间）停到第二次发布结束。现象与 12-22 的 `71df418` 相同：服务器构建和备份没有输出时连接断开，两头都不知道；这次没有登录服务器确认。补上保活后 [`d181cbd` 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/51618784581)，切换用时 8 分 56 秒，切换前备份 `20261225-0004`，无数据库迁移。210 次外部健康探测中 1 次 502（12-25 00:07:08），00:07:13 起为新版。上线后按 `TC-SITE-007` 走了一遍，中英两页、注册和登录表单正常，控制台 0 报错，未提交表单；测试站已恢复。回滚只换镜像 |
| 2026-12-31 | 减少不必要的转人工 | [`ccad1db` 发布成功](https://github.com/Bearisbug/shopilot/actions/runs/52985043793)，23:05（北京时间）核对为新版，无数据库迁移。出稿规则改动见 DESIGN v2.19；`draft.generate` 时限 60 秒改 90 秒，已在生产队列上核对生效。上线后 web 与 worker 无 error 日志，还没有新版产出的真实回复可看。构建期间可用内存最低 3258 MB、swap 最高约 1.8 GB（共 2 GB，构建头 2 分钟没有数据），切换后 swap 回落到 728 MB。商户自己存的阶段提示词不随发布更新。回滚只换镜像 |
| 2026-12-31 | 换机型 m7g.large → t4g.large | 停机前手动备份 `20261231-2350`。正常 stop 后改机型再启动，对外不可用 46 秒（23:54:02–23:54:48，北京时间），固定 IP 与磁盘不变，版本仍是 `ccad1db`。启动后核对：7 个容器都在跑，worker ready，swap 2 GB 已启用，数据库正常关闭、无恢复过程，内核日志无 OOM；停机前后没有失败或中断的任务，也没有发送中或失败的消息。逐店比对平台 22:55 以后的消息：两个平台都没有买家消息，库里没有漏收；没入库的 9 条是平台机器人或系统消息，所在会话买家没说过话，按设计忽略。内存仍是 8 GB，构建期间 swap 接近用满的情况不变；CPU 长时间超过基线会按 unlimited 模式另计费 |

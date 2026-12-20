# Shopilot

多商户聚合客服 SaaS：商户接入自建的 Shopee / TikTok Shop 应用，客服在一个工作台处理全部店铺的买家会话，AI 按店铺接待模式起草或代发。Next.js 16 全栈（页面、API、平台回调）+ 独立 Worker 进程（pg-boss）+ PostgreSQL。

- [开发入口](README.md)按任务列出代码、设计和验收。当前计划见本机 `docs/implementation-handoff.md`。历史原型只供回查。
- 现网 Obsbot v2（`~/Documents/Projects/Bots/Obsbot`）只作逻辑参考，不改、不连它的生产机。客服不主动发起会话：不实现主动联系买家、重新打开并联系、TikTok Create Conversation。

## 远端开发机 vn-mini（spr）

- 2026-11-10 起，数据库、`pnpm dev`、类型检查、lint、测试、无头截图都在越南 Mac mini 跑（ssh 别名 `vn-mini`，`100.99.183.49`，账户 `phamkhanh`，16 GB 内存），本机只改代码和管 git，不在本机起 node、tsc、postgres、浏览器。
- 命令是 `~/.local/bin/spr`：`spr '<命令>'` 先把代码 rsync 到远端 `~/shopilot` 再执行（如 `spr 'pnpm -s typecheck'`）；`spr sync` 只同步；`spr pull <相对路径>` 把远端生成的文件（drizzle 迁移、截图）拉回本机再提交；`spr up|down|log` 管远端 tmux 会话里的开发服务；`spr tunnel` 把本机 `127.0.0.1:3360` 转到远端。
- 不同步：`.git`、`node_modules`、`.next`、`data`、`docs`、`design`、`.env*`。远端 `.env` 是在远端单独生成的，`AI_MODE=stub`。
- 2026-12-01 评估过改用通用命令 `offload`（mutagen 同步），没有采用：`spr` 已经带数据库、开发服务和端口转发，`offload` 的远端没有 `.env` 和数据库。本项目继续只用 `spr`，不要再给它建 `offload` 同步。

## 功能开发纪律
日常功能和修复从相关代码与测试入手，按需查 `docs/DESIGN.md` 的具体规则或 `docs/TEST.md` 的用例。业务规则或对外契约变化时同步对应条目。一般改动只验证受影响范围，不要求同时更新两份文档、建卡或登记 RUN。正式验收按项目要求执行，不可逆变更先取得明确授权。

## 密钥纪律
<!-- project-workflow:密钥纪律 rev 2026-10 -->
适用范围看动作与文件：新增、存放、读取、轮换任何密钥（第三方 API key、平台 token、数据库口令、私钥），或往 `.env*`、`.env.example` 里加密钥键，即适用。动手前加载 `project-workflow` 技能，按其「密钥纪律」执行（集中层、会话与解锁、入库范围都以它为准）。密钥值不出现在聊天、代码、文档、commit、日志的任何位置，主密码与解锁只由人执行；发现仓内明文密钥立即停下提示轮换（git 历史同样已泄漏）。派给 subagent 时，在任务里写明要加载 `project-workflow`（subagent 不继承）。技能不可用时停下告知用户。

## 前端实现纪律
局部文案、颜色、字号、间距等沿用现有组件，做针对性检查即可，不加载 UI 技能或重查规则卡。交互修复复现并验证受影响路径。新页面、布局重构或专项审查按需使用 `ui-constraints`，涉及可访问性、共享样式或业务行为时核对受影响范围。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 部署
<!-- deploy-pipeline:部署 rev 2026-10 -->
本项目已接 push 即部署：push main 自动发布，手册（发布、日志、回滚、密钥键名）见 `docs/DEPLOY.md`。适用范围看改到的文件与动作：改 `.github/workflows/`、`Dockerfile`、compose 文件、Caddy / nginx 站点、systemd 单元、`*.tf`、`deploy.yaml`、`docs/DEPLOY.md`，或重新部署、回滚、排查发布失败、发布含数据库迁移的改动，即适用；拿不准时按适用处理。适用时动手前加载 `deploy-pipeline` 技能并按它执行。日常功能改动先按测试文档过冒烟集再 push main。新增运行时密钥按序做：先登记进 `.env.example`，再按 `docs/LAUNCH.md` 密钥表配到运行环境，最后 push（缺环境变量的新版本起不来，会被健康门回滚）。派给 subagent 时，在任务里写明要加载 `deploy-pipeline`（subagent 不继承）。技能不可用时停下告知用户，不要徒手改管线或手工上线。

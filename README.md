# Shopilot

跨境卖家把 Shopee、TikTok Shop 的店铺接到同一个工作台。客服认领买家会话，按店铺设置使用 AI 草稿或自动接待，遇到售后再跟进订单、开票和工单。客服只能回复已有会话。

改功能先看[链路总览](docs/DESIGN.md#l1-链路总览)，按角色找到需求编号。有链路卡时读完整张卡，再查[接口](docs/DESIGN.md#8-接口契约-api-first)和[权限](docs/roles.md)。验收从[测试环境](docs/TEST.md#3-环境与前置)和[回归策略](docs/TEST.md#5-回归策略)开始。

## 按任务找代码和用例

| 要改什么 | 从哪里读代码 | 验收 |
| --- | --- | --- |
| 官网、注册与租户隔离 | [官网](src/components/site/) → [注册](src/app/api/v1/signup/route.ts) → [开通商户](src/server/merchants/provision.ts) · [当前成员](src/server/auth/context.ts) | [注册登录](docs/TEST.md#认证与账号) · [隔离](docs/TEST.md#权限与商户隔离) |
| 店铺接入和平台回调 | [授权](src/server/shops/) · [平台适配器](src/server/platforms/) → [入站](src/server/inbound/) | [店铺接入](docs/TEST.md#店铺接入与授权) |
| 工作台和 AI 回复 | [会话处理](src/server/conversations/) → [出稿](src/server/ai/draft.ts) → [发送](src/server/conversations/send.ts) | [会话](docs/TEST.md#会话与工作台) · [出稿](docs/TEST.md#ai-出稿) |
| 接待、知识库和快捷回复 | [接待设置](src/server/reception/) · [知识检索与学习](src/server/knowledge/) · [回复语言](src/lib/quick-reply.ts) | [接待设置](docs/TEST.md#接待设置) · [知识库](docs/TEST.md#知识库) |
| 订单、售后与工单 | [订单](src/server/orders/) · [开票](src/server/invoices/) · [工单流转](src/server/tickets/engine.ts) | [订单与开票](docs/TEST.md#订单售后与开票) · [工单](docs/TEST.md#工单) |
| 导航、今日看板与数据 | [侧栏](src/components/shell/sidebar.tsx) · [登录落点](src/lib/home.ts) · [今日](src/server/today/) · [数据](src/server/dashboard/) | [今日看板](docs/TEST.md#今日看板) · [数据](docs/TEST.md#看板) |
| 团队和商户管理 | [团队](src/server/team/) · [权限](src/lib/permissions.ts) · [套餐](src/server/billing/) · [设置](src/server/settings/) | [成员](docs/TEST.md#团队与成员) · [套餐](docs/TEST.md#用量与套餐) · [设置](docs/TEST.md#商户设置) |

[Next.js 页面](src/app/)通过 [API](src/app/api/v1/) 调用领域服务。[契约](src/contracts/)约定请求和响应，[Drizzle 表结构](src/server/db/schema.ts)描述 PostgreSQL 数据。[Worker](src/worker/handlers.ts) 用 pg-boss 处理异步任务。完整流程见[架构图](docs/DESIGN.md#6-总体架构)。

例如改「维护问答」，可从[链路卡](docs/DESIGN.md#flow-kb-qa--维护问答)查分支，再对照[问答服务](src/server/knowledge/qa.ts)和[知识库用例](docs/TEST.md#知识库)。本机装有 `design-doc` 时可直接查关联项。

```sh
bun ~/.codex/skills/design-doc/scripts/impact.mjs docs/DESIGN.md FLOW-KB-QA --test docs/TEST.md
```

## 开发与验证

已配置团队开发机时，在仓库根目录运行以下命令。应用、数据库和测试都在远端运行，文档留在本机。同步范围和开发约定见 [AGENTS.md](AGENTS.md)。

```sh
spr up
spr tunnel
curl -fsS http://127.0.0.1:3360/api/health
```

响应里应有 `"service":"shopilot"` 和 `"db":"ok"`。改完运行 `spr 'pnpm typecheck && pnpm lint && pnpm test'`，再按[用例库](docs/TEST.md#4-用例库)执行受影响用例和冒烟集，登记[执行记录](docs/TEST.md#6-执行记录)。结束转发用 `spr untunnel`。

## 文档分工

- [设计](docs/DESIGN.md)管产品行为和契约，[测试](docs/TEST.md)管步骤和结果，[视觉规范](brand/DESIGN.md)管界面。
- [上线清单](docs/LAUNCH.md)记录准备事项，[部署手册](docs/DEPLOY.md)说明发布和回滚。推送到 `main` 会触发部署。
- 本机的 `docs/implementation-handoff.md` 记录 1.0 待办与未决问题。原型、[早期接口对照](docs/ui-feasibility.md)和[历史评审](docs/archive/review-2026-10-13.md)只供追溯。

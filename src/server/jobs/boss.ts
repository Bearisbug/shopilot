// 后台任务队列（ADR-006）：pg-boss。Web 进程只投递，Worker 进程（src/worker）注册处理器与定时。
import { PgBoss } from "pg-boss";
import { env } from "../env";
import { PRODUCT_DAILY_SYNC_CRON } from "@/contracts/kb-policy";

export const QUEUES = {
  "inbound.process": { policy: "key_strict_fifo" as const, expireInSeconds: 60, retryLimit: 3, retryDelay: 10, retryBackoff: true },
  // Shopee 卖家后台回复的补拉：同一会话最多一个排队、一个执行中（singletonKey = 店铺:会话），平台出错 30 秒后重试 2 次
  "inbound.refetch": { policy: "stately" as const, expireInSeconds: 60, retryLimit: 2, retryDelay: 30 },
  // Shopee 常见问题记录（bundle_message）按 ID 拉成员：超时、5xx 退避重试 4 次（15、30、60、120 秒）
  "shopee.bundle": { policy: "standard" as const, expireInSeconds: 60, retryLimit: 4, retryDelay: 15, retryBackoff: true },
  // 出稿含改写 6 + 检索 13 + 出稿 25 秒，任务超时 60 秒（§17）
  "draft.generate": { policy: "stately" as const, expireInSeconds: 90, retryLimit: 0 },
  // 知识库：入库单份 ≤ 20 分钟（任务内自己计时，这里留余量）；删除重试 5 次指数退避，每小时补扫
  "knowledge.ingest": { policy: "stately" as const, expireInSeconds: 1320, retryLimit: 0 },
  "knowledge.purge": { policy: "standard" as const, expireInSeconds: 300, retryLimit: 5, retryDelay: 30, retryBackoff: true },
  // 整理成问答：每批 DeepSeek 最长 90 秒，资料最多 200 条候选；失败记到资料上，由管理员重新发起，任务本身不重试
  "knowledge.qa_extract": { policy: "stately" as const, expireInSeconds: 1800, retryLimit: 0 },
  // 补问答向量（已发布、待审核里向量为空的），顺带把卡住的「整理中」标失败
  "knowledge.qa_embed": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  // 重复比对：不带商户 = 每周一次给各商户各排一个；带商户 = 比对那一个。建议逐对落库，重试只问没给过的
  "knowledge.dup_scan": { policy: "stately" as const, expireInSeconds: 3600, retryLimit: 2, retryDelay: 300 },
  // AI 补一条外语版（翻译 45 秒 + 回译比对 15 秒）；失败记到任务行上由人重试，任务本身不重试
  "knowledge.variant_draft": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  // 重新拉各店商品目录写卖家 SKU 对应关系（导入产品清单后、或管理员点「重新对应」）
  "product.listing_sync": { policy: "stately" as const, expireInSeconds: 1800, retryLimit: 1, retryDelay: 60 },
  "message.translate": { policy: "standard" as const, expireInSeconds: 20, retryLimit: 1, retryDelay: 1 },
  // 聊天视频：Shopee 上传最长 90 秒 + 等平台处理最长 120 秒 + 发送；TikTok 100 MB 分 5 块、每块最长 60 秒 + 初始化 + 发送；
  // 失败记到消息上由客服重试，任务本身不重试
  "message.video_send": { policy: "standard" as const, expireInSeconds: 600, retryLimit: 0 },
  "draft.translate": { policy: "standard" as const, expireInSeconds: 20, retryLimit: 1, retryDelay: 1 },
  "order.sync": { policy: "stately" as const, expireInSeconds: 300, retryLimit: 2, retryDelay: 30 },
  "shop.backfill": { policy: "stately" as const, expireInSeconds: 1800, retryLimit: 3, retryDelay: 60 },
  "data.export": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  "order.images": { policy: "stately" as const, expireInSeconds: 3600, retryLimit: 0 },
  // 订单发货时间回填：手动触发，可重跑，查过的订单不再查
  "order.ship_backfill": { policy: "stately" as const, expireInSeconds: 14400, retryLimit: 0 },
  "product.prefetch": { policy: "stately" as const, expireInSeconds: 3600, retryLimit: 0 },
  "email.send": { policy: "standard" as const, expireInSeconds: 60, retryLimit: 5, retryDelay: 30, retryBackoff: true },
  // 飞书卡片：构卡含 AI 总结 6 秒、译文与图片上传，发送 10 秒；重试 5 次指数退避
  "feishu.send": { policy: "standard" as const, expireInSeconds: 90, retryLimit: 5, retryDelay: 30, retryBackoff: true },
  "product.fetch": { policy: "standard" as const, expireInSeconds: 60, retryLimit: 2, retryDelay: 60, retryBackoff: true },
  // 定时任务（cron 驱动，每个都是单例）
  "inbound.sweep": { policy: "stately" as const, expireInSeconds: 60, retryLimit: 0 },
  // 只读接入的店：一次任务拉两轮（中间等 30 秒），单例不重叠
  "inbound.reconcile": { policy: "stately" as const, expireInSeconds: 900, retryLimit: 0 },
  "inbound.poll": { policy: "stately" as const, expireInSeconds: 180, retryLimit: 0 },
  "token.refresh": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  "shop.metrics": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  "logistics.scan": { policy: "stately" as const, expireInSeconds: 300, retryLimit: 0 },
  "conversation.idle_close": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  "draft.expire": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  "unclaimed.remind": { policy: "stately" as const, expireInSeconds: 60, retryLimit: 0 },
  "ticket.scan": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  "ticket.auto_close": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  "handover.scan": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  "invitation.expire": { policy: "stately" as const, expireInSeconds: 60, retryLimit: 0 },
  "usage.rollover": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  "data.retention_purge": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  "merchant.purge": { policy: "stately" as const, expireInSeconds: 1800, retryLimit: 0 },
  // 看板问题提取：每轮最多 50 段、4 路并发，每段 AI 限时 15 秒
  "issue.extract": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  // 历史重提取：每批 50 段、逐段限速；按运行 id 去重（一个运行同时最多一批在跑、一批在排）
  "issue.reextract": { policy: "stately" as const, expireInSeconds: 900, retryLimit: 0 },
  // AI 草稿与人工回复对比：每轮最多 50 份、4 路并发，每份 AI 限时 15 秒
  "draft.compare": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  // 会话学习：每个任务一次分析（DeepSeek 60 秒 + 内部测试或复测的模拟出稿），失败记到任务上由审核人重新分析，任务本身不重试
  "learning.analyze": { policy: "standard" as const, expireInSeconds: 600, retryLimit: 0 },
  // Agent 每天挑已结束的会话段建学习任务（每商户最多 LEARNING_PICK_PER_MERCHANT 段，同题合成一张）
  "learning.pick": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  // 学习任务超时：客服满 2 个工作日没确认的转给组长（RULE-KB-010）
  "learning.escalate": { policy: "stately" as const, expireInSeconds: 300, retryLimit: 0 },
  // 每天北京 08:30 给各商户排一次平台商品目录同步（价格与在售状态，REQ-KB-018）
  "product.daily_sync": { policy: "stately" as const, expireInSeconds: 300, retryLimit: 0 },
  // 按卡体检：每商户最多 10 张卡，建任务后交给 learning.analyze；不重试，第二天再体检
  "card.review": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  // 接待质检：按商户日幂等抽样，每轮至多处理 20 个待判样本。
  "quality.sweep": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  // AI 质量周指标：逐商户算上一周并判断是否暂停 Agent 自动改卡；不重试，重跑覆盖同一周
  "ai.quality_weekly": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  // 买家之声每周一推送：每小时一轮，只在商户当地周一 9 点那轮推上一周确认的突增，voc_push 保证一周一次；不重试
  "voc.weekly": { policy: "stately" as const, expireInSeconds: 600, retryLimit: 0 },
  // 买家之声周简报的 AI 版：一次最多两次 DeepSeek（各 20 秒）；按商户:周:范围:团队去重，失败显示规则版，不重试
  "voc.brief": { policy: "stately" as const, expireInSeconds: 120, retryLimit: 0 },
  // 测试台批量测试：最多 50 题、各答两版，4 路并发；断了由组长重新开始，不重试
  "bench.run": { policy: "stately" as const, expireInSeconds: 1800, retryLimit: 0 },
} as const;

export type QueueName = keyof typeof QUEUES;

export const SCHEDULES: Partial<Record<QueueName, string>> = {
  "inbound.sweep": "* * * * *",
  "inbound.reconcile": "*/10 * * * *",
  "inbound.poll": "* * * * *",
  "token.refresh": "*/10 * * * *",
  "shop.metrics": "7 * * * *",
  "order.sync": "15 * * * *",
  "logistics.scan": "25 * * * *",
  "conversation.idle_close": "*/10 * * * *",
  "draft.expire": "5 * * * *",
  "unclaimed.remind": "* * * * *",
  "ticket.scan": "*/5 * * * *",
  "ticket.auto_close": "35 * * * *",
  "handover.scan": "*/15 * * * *",
  "invitation.expire": "45 * * * *",
  "usage.rollover": "50 * * * *",
  "data.retention_purge": "0 * * * *",
  "merchant.purge": "30 3 * * *",
  "knowledge.purge": "40 * * * *",
  "issue.extract": "*/10 * * * *",
  "draft.compare": "3-59/10 * * * *",
  "knowledge.qa_embed": "*/5 * * * *",
  // 北京时间每周一 04:00
  "knowledge.dup_scan": "0 20 * * 0",
  "learning.pick": "20 19 * * *",
  "card.review": "40 19 * * *",
  "learning.escalate": "12 * * * *",
  "product.daily_sync": PRODUCT_DAILY_SYNC_CRON,
  "quality.sweep": "6-59/10 * * * *",
  "ai.quality_weekly": "30 0 * * 1",
  "voc.weekly": "12 * * * *",
};

/** pg-boss 定时投递用的内部队列名（pg-boss 未导出该常量） */
const SEND_IT = "__pgboss__send-it";

const g = globalThis as unknown as { __shopilotBoss?: Promise<PgBoss> };

async function create(role: "web" | "worker"): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: env().DATABASE_URL,
    schema: "pgboss",
    max: role === "web" ? 4 : 10,
    supervise: role === "worker",
    schedule: role === "worker",
  });
  boss.on("error", (err) => console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", msg: "pg-boss", err: String(err) })));
  await boss.start();
  for (const [name, opts] of Object.entries(QUEUES)) {
    const { policy, ...rest } = opts;
    // 已有队列同步超时与重试参数（策略建了就不能改）
    if (!(await boss.getQueue(name))) await boss.createQueue(name, { policy, ...rest });
    else await boss.updateQueue(name, rest);
  }
  // 定时随队列一起登记（幂等 upsert）：pnpm db:reset 删掉 pgboss schema 后，db:seed 调 boss() 重建队列时把定时也补回，
  // 不必重启 Worker。定时由 Worker 的 pg-boss 经内部队列 __pgboss__send-it 投递，它只在 Worker 启动时建，这里一并补上。
  if (!(await boss.getQueue(SEND_IT))) await boss.createQueue(SEND_IT);
  for (const [name, cron] of Object.entries(SCHEDULES)) await boss.schedule(name, cron, {}, { tz: "UTC" });
  return boss;
}

export function boss(role: "web" | "worker" = "web"): Promise<PgBoss> {
  if (!g.__shopilotBoss) g.__shopilotBoss = create(role);
  return g.__shopilotBoss;
}

/** singletonSeconds 配 singletonKey：同一键在同一时间窗内只投递一个任务（任何队列策略都生效） */
export async function enqueue(name: QueueName, data: object, opts: { singletonKey?: string; singletonSeconds?: number; startAfter?: number } = {}) {
  const b = await boss();
  return b.send(name, data, { singletonKey: opts.singletonKey, singletonSeconds: opts.singletonSeconds, startAfter: opts.startAfter });
}

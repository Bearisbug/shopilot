// 知识库与经验卡里还等 Vin 定的取值（12-09 评审稿 A 组待定 1–6 等）：先按评审稿推荐值，集中放这里，Vin 回复后只改这一处。
// 规则说明见 DESIGN.md RULE-KB-010 至 RULE-KB-012。

/** 待定 1：客服确认发布的新卡，组长抽查的百分比（按卡 id 哈希取 0–99，小于它算抽中） */
export const KB_SAMPLE_PERCENT = 30;
/** 待定 2：客服多少个工作日没确认，学习任务转给组长 */
export const KB_CONFIRM_TIMEOUT_BUSINESS_DAYS = 2;
/** 待定 3：客服只能补自己负责店铺站点的语言（"own"）；"all" 时商户已接入站点的语言都能补 */
export const KB_VARIANT_LANG_SCOPE: "own" | "all" = "own";
/** 待定 4：客服补的语言版本 AI 判意思一致后直接生效（组长事后看）；false 时也要组长点通过 */
export const KB_VARIANT_AUTO_APPLY = true;
/** 待定 5：知识库 Agent 每天给每个商户最多学几段会话 */
export const LEARNING_PICK_PER_MERCHANT = 10;
/** 待定 6：客服自己「提交学习」学出的新卡交给谁确认："self" 提交人本人，"lead" 直接给组长 */
export const KB_SELF_CONFIRM: "self" | "lead" = "self";
/** 同一问题聚类：同阶段、买家最后一句的向量余弦距离不超过它算同一个问题 */
export const LEARNING_CLUSTER_MAX_DISTANCE = 0.2;

/** 全组快捷回复建议不超过几条（只提示，不拦） */
export const QUICK_REPLY_TEAM_SOFT_LIMIT = 20;
/** 加了满几周、近几周没人用的快捷回复标「闲置」 */
export const QUICK_REPLY_IDLE_WEEKS = 4;

/** 卡被抽中：同一张卡结果固定，测试可复现 */
export function sampledCard(cardId: string, percent = KB_SAMPLE_PERCENT): boolean {
  let h = 0;
  for (const ch of cardId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 100 < percent;
}

/** 每天同步各店商品目录价格与在售状态的时刻（UTC 00:30 = 北京 08:30） */
export const PRODUCT_DAILY_SYNC_CRON = "30 0 * * *";

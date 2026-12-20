export type NavSummary = {
  counts: { queue: number; ai: number; mine: number; team: number; done: number };
  ticketsBadge: number;
  /** 知识库待办（REQ-KB-016）：组长、管理员 = 要你处理 + 语言版本 + 抽查未看；员工 = 待我确认 */
  knowledgeBadge: number;
  shopsAttention: number;
  unreadNotifications: number;
};

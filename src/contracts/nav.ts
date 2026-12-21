export type NavSummary = {
  counts: { queue: number; ai: number; mine: number; team: number; done: number };
  ticketsBadge: number;
  /** 知识库待办（REQ-KB-016）：组长、管理员 = 要你处理 + 语言版本 + 抽查未看；员工 = 待我确认 */
  knowledgeBadge: number;
  shopsAttention: number;
  /** 质检待复核数（管理员、组长；员工为 0） */
  qualityTodo: number;
  unreadNotifications: number;
  /** 买家之声：待认领的确认突增事项数（只给组长与管理员；还没算出来时不带） */
  vocSpikes?: number;
};

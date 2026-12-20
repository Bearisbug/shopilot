export type NavSummary = {
  counts: { queue: number; ai: number; mine: number; team: number; done: number };
  ticketsBadge: number;
  shopsAttention: number;
  /** 质检待复核数（管理员、组长；员工为 0） */
  qualityTodo: number;
  unreadNotifications: number;
};

export type NavSummary = {
  counts: { queue: number; ai: number; mine: number; team: number; done: number };
  ticketsBadge: number;
  shopsAttention: number;
  unreadNotifications: number;
  /** 买家之声：最近整周确认的突增条数（只给组长与管理员；还没算出来时不带） */
  vocSpikes?: number;
};

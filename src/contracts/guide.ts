// 员工新手指南（DESIGN REQ-GUIDE-001、API-GUIDE-001、API-GUIDE-002）。只给员工角色。
import { z } from "zod";

/** 清单项，按显示顺序 */
export const GUIDE_TASKS = ["claim", "draft", "quick_reply", "orders", "learn", "quality"] as const;
export type GuideTaskId = (typeof GUIDE_TASKS)[number];

/** 和会话有关的项：员工没有负责店铺时显示「等组长给你分配店铺」，不可点 */
export const GUIDE_SHOP_TASKS: readonly GuideTaskId[] = ["claim", "draft", "quick_reply", "orders", "learn"];

/** 走完「带我去」即可记下的项：查看订单只靠看；我的质检没有待读结果时也只靠看 */
export const GUIDE_TOUR_TASKS = ["orders", "quality"] as const;

export type GuideView = "open" | "collapsed" | "closed";
/** blocked：没有负责店铺，暂时做不了，不算未完成 */
export type GuideTaskStatus = "todo" | "done" | "skipped" | "blocked";

export type GuideState = {
  view: GuideView;
  tasks: Array<{ id: GuideTaskId; status: GuideTaskStatus }>;
  /** 全部项都完成或跳过（且没有 blocked）的时间；完成后显示祝贺卡，点「好的」关闭 */
  completedAt: string | null;
};

/** 一次只改一件事：显示状态、跳过某项、记下某项的引导已走完 */
export const guideBody = z.union([
  z.object({ view: z.enum(["open", "collapsed", "closed"]) }).strict(),
  z.object({ skip: z.enum(GUIDE_TASKS) }).strict(),
  z.object({ toured: z.enum(GUIDE_TOUR_TASKS) }).strict(),
]);
export type GuideBody = z.infer<typeof guideBody>;

import type { Role } from "@/lib/permissions";

/** 今日看板入口是否开放（DESIGN PAGE-TODAY）：未开放时侧栏不显示「今日看板」、登录后都进工作台，/today 仍可按地址打开 */
export const TODAY_BOARD_OPEN = false;

/** 登录后与已登录访问 / 的默认落点（DESIGN §13）：今日看板开放后管理员、组长进今日看板，其余进工作台 */
export const homePath = (role: Role) => (TODAY_BOARD_OPEN && role !== "agent" ? "/today" : "/wb");

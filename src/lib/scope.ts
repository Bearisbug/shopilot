// 负责范围：按「国家 × 平台」的格子勾选，再单独加减某家店。实际负责哪些店以店铺清单为准，
// 单独加、单独去掉由清单和格子对照得出；新接的店符合格子时由服务端加进清单。
import type { Role } from "./permissions";

export type ScopePlatform = "shopee" | "tiktok";
/** 一个格子，如「MY:shopee」 */
export type Cell = `${string}:${ScopePlatform}`;
export type ScopeShop = { id: string; name: string; market: string; platform: ScopePlatform; status?: "connected" | "auth_expired" | "disconnected" };

export const MARKET_NAME: Record<string, string> = {
  MY: "马来西亚",
  TH: "泰国",
  VN: "越南",
  PH: "菲律宾",
  SG: "新加坡",
  ID: "印度尼西亚",
  TW: "中国台湾",
  BR: "巴西",
  OTHER: "其他站点",
};
export const PLATFORM_LABEL: Record<ScopePlatform, string> = { shopee: "Shopee", tiktok: "TikTok" };
export const SCOPE_PLATFORMS: ScopePlatform[] = ["shopee", "tiktok"];
export const marketName = (m: string) => MARKET_NAME[m] ?? m;

export const cellOf = (s: Pick<ScopeShop, "market" | "platform">): Cell => `${s.market}:${s.platform}`;
export function parseCell(c: Cell): { market: string; platform: ScopePlatform } {
  const i = c.lastIndexOf(":");
  return { market: c.slice(0, i), platform: c.slice(i + 1) as ScopePlatform };
}
export const cellName = (c: Cell) => {
  const { market, platform } = parseCell(c);
  return `${marketName(market)} ${PLATFORM_LABEL[platform]}`;
};

/** 已断开的店不算：格子里没有在用的店就不能勾 */
export const isLive = (s: ScopeShop) => s.status !== "disconnected";
/** 有店的国家，按常用顺序排 */
export function marketsOf(shops: ScopeShop[]): string[] {
  const order = Object.keys(MARKET_NAME);
  const rank = (m: string) => (order.includes(m) ? order.indexOf(m) : order.length);
  return [...new Set(shops.filter(isLive).map((s) => s.market))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** 勾选的格子，加单独加的店，去掉单独去掉的店，算出实际负责的店 */
export function shopIdsOf(scope: { cells: Cell[]; plus: string[]; minus: string[] }, shops: ScopeShop[]): string[] {
  return shops.filter((s) => (scope.cells.includes(cellOf(s)) ? !scope.minus.includes(s.id) : scope.plus.includes(s.id))).map((s) => s.id);
}

export type Scope = { cells: Cell[]; shopIds: string[] };
/** 格子之外单独加的店，和格子之内单独去掉的店 */
export function exceptions(scope: Scope, shops: ScopeShop[]): { plus: ScopeShop[]; minus: ScopeShop[] } {
  return {
    plus: shops.filter((s) => scope.shopIds.includes(s.id) && !scope.cells.includes(cellOf(s))),
    minus: shops.filter((s) => !scope.shopIds.includes(s.id) && scope.cells.includes(cellOf(s))),
  };
}

/** 负责范围摘要，如「泰国 · 两个平台」「越南 · 只有 Shopee；菲律宾 · 两个平台」 */
export function rangeText(role: Role, scope: Scope, shops: ScopeShop[]): string {
  if (role === "admin") return "全部店铺";
  const live = shops.filter(isLive);
  const markets = marketsOf(live);
  const groups = new Map<string, string[]>();
  for (const market of markets) {
    const here = SCOPE_PLATFORMS.filter((p) => live.some((s) => s.market === market && s.platform === p));
    const on = here.filter((p) => scope.cells.includes(`${market}:${p}`));
    if (on.length === 0) continue;
    const key = on.length === 2 ? "两个平台" : on.length === here.length ? PLATFORM_LABEL[on[0]] : `只有 ${PLATFORM_LABEL[on[0]]}`;
    groups.set(key, [...(groups.get(key) ?? []), market]);
  }
  const parts = [...groups].map(([key, list]) => `${markets.length > 1 && list.length === markets.length ? `全部 ${markets.length} 国` : list.map(marketName).join("、")} · ${key}`);
  const { plus, minus } = exceptions(scope, live);
  if (plus.length) parts.push(`另加 ${plus.map((s) => s.name).join("、")}`);
  if (minus.length) parts.push(`去掉 ${minus.map((s) => s.name).join("、")}`);
  return parts.join("；") || "未分配";
}

/** 能不能当这一格的主负责人：管理员，或负责这一格全部在用的店、且能管全部工单的人 */
export function canHead(m: { role: Role; shopIds: string[]; tickets: number }, cell: Cell, shops: ScopeShop[]): boolean {
  const here = shops.filter((s) => isLive(s) && cellOf(s) === cell);
  return here.length > 0 && (m.role === "admin" || (m.tickets === 2 && here.every((s) => m.shopIds.includes(s.id))));
}

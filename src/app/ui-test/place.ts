/* 地址和页面位置的对应，写在 # 后面，一段一层：模块/页签/打开的东西/里面的图
     #dashboard/data/categories     看板「数据」页签，开着「管理问题类别」
     #tickets/all/T-1183            工单「全部」，开着这一张
     #wb/mine/c2/h15                工作台「我处理中」，这个会话，开着这张图
     #usage/wb/mine/c2              在任何一页开着「用量与套餐」，前面加一段
     #reception/hours/wb/mine/c2    在任何一页开着「接待设置」的某一页，前面加两段
   少写几段也行，缺的用默认 */

export const SLUGS = {
  wb: { 待认领: "queue", 我处理中: "mine", 他人处理: "team" },
  tickets: { 和我相关: "mine", 全部: "all" },
  dashboard: { 全局: "overview", 数据: "data", "看板（旧）": "old" },
} as const satisfies Record<string, Record<string, string>>;
export type RouteTab = keyof typeof SLUGS;
/** 看板里能打开的窗口；categories 只在「数据」页签 */
export const CATEGORIES_PANEL = "categories";

/** 「用量与套餐」在哪一页都能开，写在最前面 */
const USAGE_PANEL = "usage";
/** 「接待设置」同样在哪一页都能开，后面跟着是哪一页 */
const RECEPTION_PANEL = "reception";
const RECEPTION_PAGES = ["modes", "hours", "prompts", "types"] as const;
export type ReceptionPage = (typeof RECEPTION_PAGES)[number];

export type Route = {
  /** 开着「用量与套餐」 */
  usage?: boolean;
  /** 开着「接待设置」的哪一页 */
  reception?: ReceptionPage;
  tab: RouteTab;
  /** 底栏分组的名字；地址里没写或不认识就没有 */
  group?: string;
  /** 会话号、工单号，或看板里窗口的名字 */
  item?: string;
  /** 会话里正在看的图片、视频 */
  photo?: string;
};

export function toHash({ usage, reception, tab, group, item, photo }: Route) {
  const slug = group && (SLUGS[tab] as Record<string, string>)[group];
  const parts = [usage && USAGE_PANEL, reception && RECEPTION_PANEL, reception, tab, slug, slug && item, slug && item && photo];
  return `#${parts.filter(Boolean).map((p) => encodeURIComponent(p as string)).join("/")}`;
}

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return "";
  }
};
/** 模块不认识时返回 null */
export function fromHash(hash: string): Route | null {
  const parts = hash.replace(/^#/, "").split("/").map(decode);
  const usage = parts[0] === USAGE_PANEL;
  if (usage) parts.shift();
  let reception: ReceptionPage | undefined;
  if (parts[0] === RECEPTION_PANEL) {
    parts.shift();
    reception = RECEPTION_PAGES.find((p) => p === parts[0]);
    if (reception) parts.shift();
    else reception = RECEPTION_PAGES[0];
  }
  const [tab = "dashboard", slug, item, photo] = parts;
  if (!Object.hasOwn(SLUGS, tab)) return null;
  const group = Object.entries(SLUGS[tab as RouteTab]).find(([, s]) => s === slug)?.[0];
  return { ...(usage && { usage }), ...(reception && { reception }), tab: tab as RouteTab, group, item: item || undefined, photo: photo || undefined };
}

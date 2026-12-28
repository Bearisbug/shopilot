// 悬浮助手回答里的站内链接对账（DESIGN §8「悬浮助手」）：模型抄长编号会抄错，指到别的或不存在的对象。
// 会话、订单、工单、问答这类指向具体对象的链接，必须是这次工具结果或当前页面里出现过的；对不上的按链接文字里的订单号、买家名等找回原链接，
// 找不到唯一一个就去掉链接、只留文字。链接文字是页面名（如「店铺与连接」）而地址指到别的页面时，改成文字说的那个页面。
export type KnownLink = { href: string; values: string[] };

/** 工具结果里每个带 link 的对象：链接，加上它其他字段的值（订单号、买家名…），用来按链接文字找回 */
export function linksIn(result: unknown, out: KnownLink[] = []): KnownLink[] {
  if (Array.isArray(result)) {
    for (const x of result) linksIn(x, out);
  } else if (result && typeof result === "object") {
    const o = result as Record<string, unknown>;
    if (typeof o.link === "string")
      out.push({
        href: o.link,
        values: Object.values(o)
          .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
          .map(String)
          .filter((v) => v !== o.link && [...v].length >= 3),
      });
    for (const v of Object.values(o)) if (v && typeof v === "object") linksIn(v, out);
  }
  return out;
}

const OBJECT_LINK = /^\/(wb\/|tickets\/|orders\?order=|knowledge\?)/;

/** 站内页面的名字（与底栏、标签页标题一致）和路径；后面的路径是同一页面的其他入口，链接指到它们下面也算对 */
const PAGE_NAMES: [name: string, path: string, ...also: string[]][] = [
  ["工作台", "/wb"],
  ["工单", "/tickets"],
  ["工单看板", "/tickets/board"],
  ["订单与开票", "/orders"],
  ["订单", "/orders"],
  ["发票记录", "/orders/invoices"],
  ["数据看板", "/dashboard"],
  ["看板", "/dashboard"],
  ["数据", "/dashboard"],
  ["知识库", "/knowledge", "/reception/knowledge"],
  ["质检", "/quality"],
  ["买家之声", "/voc"],
  ["接待设置", "/reception"],
  ["店铺模式", "/reception"],
  ["店铺与连接", "/shops"],
  ["团队与权限", "/team"],
  ["用量与套餐", "/billing"],
  ["商户设置", "/settings"],
];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** 链接文字就是某个页面的名字（可带引号、「页」「页面」），地址却不在那个页面下：改成那个页面的路径 */
function pageHref(label: string, href: string): string {
  const name = label
    .trim()
    .replace(/^[「『“"]|[」』”"]$/g, "")
    .replace(/页面?$/, "");
  const page = PAGE_NAMES.find(([n]) => n === name);
  if (!page) return href;
  const [, path, ...also] = page;
  const pathname = href.split(/[?#]/)[0];
  return [path, ...also].some((p) => under(pathname, p)) ? href : path;
}

/** 改正或去掉对不上的对象链接；链接文字是页面名而地址指到别的页面时改成那个页面；其他站内链接（筛选）不动 */
export function fixLinks(text: string, known: KnownLink[]): string {
  return text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (all, label: string, href: string) => {
    if (!OBJECT_LINK.test(href)) {
      const fixed = pageHref(label, href);
      return fixed === href ? all : `[${label}](${fixed})`;
    }
    if (known.some((k) => k.href === href)) return all;
    const hits = [...new Set(known.filter((k) => k.values.some((v) => label.includes(v))).map((k) => k.href))];
    return hits.length === 1 ? `[${label}](${hits[0]})` : label;
  });
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** 当前页面本身指向的对象：地址里的会话、工单、订单，位置行里带编号的会话（质检页被抽的会话） */
export function pageLinks(path: string, params: Record<string, string>, object: string | null | undefined): KnownLink[] {
  const pathname = path.split("?")[0];
  const out: string[] = [];
  const m = pathname.match(/^\/(wb|tickets)\/([0-9a-f-]{36})$/i);
  if (m) out.push(`/${m[1]}/${m[2]}`);
  if (params.order) out.push(`/orders?order=${params.order}`);
  for (const id of object?.match(UUID) ?? []) out.push(`/wb/${id}`);
  return out.map((href) => ({ href, values: [] }));
}

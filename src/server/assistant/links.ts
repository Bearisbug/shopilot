// 悬浮助手回答里的站内链接对账（DESIGN §8「悬浮助手」）：模型抄长编号会抄错，指到别的或不存在的对象。
// 会话、订单、工单、问答这类指向具体对象的链接，必须是这次工具结果或当前页面里出现过的；对不上的按链接文字里的订单号、买家名等找回原链接，
// 找不到唯一一个就去掉链接、只留文字。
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

/** 改正或去掉对不上的对象链接；其他站内链接（页面、筛选）不动 */
export function fixLinks(text: string, known: KnownLink[]): string {
  return text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (all, label: string, href: string) => {
    if (!OBJECT_LINK.test(href) || known.some((k) => k.href === href)) return all;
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

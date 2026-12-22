"use client";

// 产品库的主产品、配件两个视图（API-KB-055）：系列 → 产品 → 规格，每个规格一行，带编码、各店链接和近 90 天订单。
// 一款产品超过 VARIANTS_SHOWN 个规格时先收起；整个商户都没填系列时不分组。窄屏换成一款一块的列表
import { useQuery } from "@tanstack/react-query";
import { ChevronRightIcon, PencilIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import type { LibraryProductRow, ProductDetail, ProductKind, ProductVariant } from "@/contracts/products";
import { MoreMenu } from "@/components/common/more-menu";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, errorText } from "@/lib/api";
import { attrHead, itemName, linkSummary } from "@/lib/product-variants";
import { useUrlParams } from "./knowledge-ui";
import { LibrarySearch, LinkList, useLibrary, VariantLabel } from "./product-library-ui";
import { productDetailKey, variantLinks } from "./product-profile";

/** 一款产品先列几个规格 */
const VARIANTS_SHOWN = 6;
const num = (x: number) => x.toLocaleString("en-US");

export type ProductActions = { edit: (id: string) => void; remove: (p: { id: string; name: string }) => void };

/** 点开才取这一款的商品明细，留下这个规格的 */
function LinksButton({ product, v }: { product: LibraryProductRow; v: ProductVariant }) {
  const [open, setOpen] = useState(false);
  const detail = useQuery({ queryKey: productDetailKey(product.id), queryFn: () => api.get<ProductDetail>(`/api/v1/products/${product.id}`), enabled: open });
  const text = linkSummary(v.links);
  if (!text) return <span className="text-muted-foreground">没有单卖</span>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="focus-ring rounded-sm text-left text-(--semantic-color-text-link) tabular-nums underline-offset-4 hover:underline pointer-coarse:min-h-11">
          {text}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="scroll-y max-h-96 w-[min(26rem,calc(100vw-1.5rem))]">
        <p className="mb-1 font-medium [overflow-wrap:anywhere]">{itemName({ name: product.name, attrs: v.attrs })} 的商品链接</p>
        {detail.isError ? <p className="py-3 text-sm text-destructive">{errorText(detail.error)}</p> : !detail.data ? <LoadingRows rows={3} /> : <LinkList links={variantLinks(detail.data.listings, v.id)} />}
      </PopoverContent>
    </Popover>
  );
}

function Orders({ v }: { v: ProductVariant }) {
  return (
    <>
      {num(v.orders)}
      {v.bundled > 0 && <span className="block text-xs text-muted-foreground">套装 {num(v.bundled)}</span>}
    </>
  );
}

const Codes = ({ codes }: { codes: string[] }) =>
  codes.length ? (
    codes.map((c) => (
      <span key={c} className="block leading-5 [overflow-wrap:anywhere]">
        {c}
      </span>
    ))
  ) : (
    <span className="font-sans text-muted-foreground">只有旧编码</span>
  );

export function ProductsView({ kind, onOpen, actions, empty }: { kind: ProductKind; onOpen: (id: string) => void; actions?: ProductActions; empty: React.ReactNode }) {
  const { params, update } = useUrlParams();
  const q = (params.get("pq") ?? "").slice(0, 100);
  const list = useLibrary(kind, q);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const first = list.data?.pages[0];
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  if (list.isError) return <Panel><ErrorState error={list.error} onRetry={() => list.refetch()} /></Panel>;
  if (!first) return <Panel><LoadingRows rows={6} /></Panel>;
  if (!q && first.total === 0) return <Panel>{empty}</Panel>;

  const grouped = first.hasSeries;
  const head = attrHead(items.flatMap((p) => p.variants.map((v) => v.attrs)));
  const blank = head === "颜色" ? "单色" : "—";
  // 每款先列几行、有没有「展开」那一行，合并单元格要用
  const rows = items.map((p) => {
    const more = p.variants.length > VARIANTS_SHOWN && !open.has(p.id);
    const shown = more ? p.variants.slice(0, VARIANTS_SHOWN) : p.variants;
    return { p, shown, hidden: p.variants.length - shown.length, span: shown.length + Number(p.variants.length > VARIANTS_SHOWN) };
  });
  const groups: Array<{ series: string | null; rows: typeof rows }> = [];
  for (const r of rows) {
    const last = groups.at(-1);
    if (last && last.series === r.p.series) last.rows.push(r);
    else groups.push({ series: r.p.series, rows: [r] });
  }
  const toggle = (id: string) => setOpen((s) => new Set(s.has(id) ? [...s].filter((x) => x !== id) : [...s, id]));
  const expander = (r: (typeof rows)[number]) => (
    <Button type="button" variant="ghost" size="sm" className="-ml-2.5" aria-expanded={r.hidden === 0} onClick={() => toggle(r.p.id)}>
      {r.hidden ? `再看 ${r.hidden} 个规格` : "收起"}
    </Button>
  );
  const nameButton = (p: LibraryProductRow) => (
    <button type="button" onClick={() => onOpen(p.id)} className="focus-ring inline-flex items-center gap-1 rounded-sm text-left font-medium hover:text-(--semantic-color-text-link) pointer-coarse:min-h-11">
      <span className="min-w-0 [overflow-wrap:anywhere]">{p.name}</span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
  const menu = (p: LibraryProductRow) =>
    actions && (
      <MoreMenu
        label={`「${p.name}」更多操作`}
        className="pointer-coarse:size-11"
        actions={[
          { label: "修改", icon: PencilIcon, run: () => actions.edit(p.id) },
          { label: "删除", icon: Trash2Icon, destructive: true, run: () => actions.remove(p) },
        ]}
      />
    );

  return (
    <Panel className="@container flex min-w-0 flex-col gap-4">
      <LibrarySearch placeholder="搜系列、产品名、规格或编码" label="搜索产品" />
      {items.length === 0 ? (
        <EmptyState icon={SearchIcon} title="没有匹配的产品" description="换个系列、产品名、规格或编码再搜。" action={<Button variant="outline" onClick={() => update({ pq: null })}>清除搜索</Button>} />
      ) : (
        <>
          <div className="hidden @3xl:block">
            <Table className="table-fixed">
              <TableHeader>
                <TableRow>
                  {grouped && <TableHead className="w-[14%]">产品系列</TableHead>}
                  <TableHead>产品名</TableHead>
                  {head && <TableHead className="w-[14%]">{head}</TableHead>}
                  <TableHead className="w-[17%]">物料编码</TableHead>
                  <TableHead className="w-[19%]">产品链接</TableHead>
                  <TableHead numeric className="w-[12%]">
                    近 90 天订单
                  </TableHead>
                  {actions && (
                    <TableHead className="w-12">
                      <span className="sr-only">操作</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {groups.map((g) =>
                  g.rows.map((r, pi) => [
                    ...r.shown.map((v, vi) => (
                      <TableRow key={v.id} className="align-top">
                        {grouped && pi === 0 && vi === 0 && (
                          <TableCell rowSpan={g.rows.reduce((n, x) => n + x.span, 0)} className="py-3 align-top font-medium whitespace-normal [overflow-wrap:anywhere]">
                            {g.series ?? <span className="font-normal text-muted-foreground">未分系列</span>}
                          </TableCell>
                        )}
                        {vi === 0 && (
                          <TableCell rowSpan={r.span} className="py-3 align-top whitespace-normal">
                            {nameButton(r.p)}
                          </TableCell>
                        )}
                        {head && (
                          <TableCell className="py-3 align-top whitespace-normal">
                            <VariantLabel attrs={v.attrs} empty={blank} />
                          </TableCell>
                        )}
                        <TableCell className="py-3 align-top font-mono text-xs whitespace-normal">
                          <Codes codes={v.codes} />
                        </TableCell>
                        <TableCell className="py-3 align-top whitespace-normal">
                          <LinksButton product={r.p} v={v} />
                        </TableCell>
                        <TableCell numeric className="py-3 align-top">
                          <Orders v={v} />
                        </TableCell>
                        {actions && vi === 0 && (
                          <TableCell rowSpan={r.span} className="py-2 align-top">
                            <div className="flex justify-end">{menu(r.p)}</div>
                          </TableCell>
                        )}
                      </TableRow>
                    )),
                    r.span > r.shown.length && (
                      <TableRow key={`${r.p.id}-more`}>
                        <TableCell colSpan={head ? 4 : 3} className="py-1.5">
                          {expander(r)}
                        </TableCell>
                      </TableRow>
                    ),
                  ]),
                )}
              </TableBody>
            </Table>
          </div>
          <div className="grid gap-5 @3xl:hidden">
            {groups.map((g) => (
              <section key={g.rows[0].p.id} className="grid gap-1">
                {grouped && <h3 className="text-xs text-muted-foreground">{g.series ?? "未分系列"}</h3>}
                <ul className="grid">
                  {g.rows.map((r) => (
                    <li key={r.p.id} className="grid gap-2 border-b border-line py-3 last:border-0">
                      <div className="flex items-start justify-between gap-2">
                        {nameButton(r.p)}
                        {menu(r.p)}
                      </div>
                      <ul className="grid gap-2">
                        {r.shown.map((v) => (
                          <li key={v.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-sm">
                            <div className="min-w-0">
                              {v.attrs.length > 0 && <VariantLabel attrs={v.attrs} empty={blank} />}
                              <span className="block font-mono text-xs text-muted-foreground">
                                <Codes codes={v.codes} />
                              </span>
                              <LinksButton product={r.p} v={v} />
                            </div>
                            <div className="text-right tabular-nums">
                              <span className="sr-only">近 90 天订单 </span>
                              <Orders v={v} />
                            </div>
                          </li>
                        ))}
                      </ul>
                      {r.span > r.shown.length && <div>{expander(r)}</div>}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          {(list.hasNextPage || items.length > 50) && (
            <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span className="tabular-nums">
                已列 {items.length} / {first.total} 款
              </span>
              {list.hasNextPage && (
                <Button variant="outline" size="sm" aria-disabled={list.isFetchingNextPage || undefined} onClick={() => !list.isFetchingNextPage && list.fetchNextPage()}>
                  {list.isFetchingNextPage && <Spinner />}
                  再看 50 款
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

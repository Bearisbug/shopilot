"use client";

// 产品侧栏（REQ-KB-018，API-KB-054）：各规格的编码、订单、商品链接和包含它的套装，下面是产品资料（卖点、参数、不能说的话、常见问题）与全部商品明细。
// 全部成员可看，员工只列负责店铺的商品；管理员（products.manage）在这里改资料。地址带 ?product=<id> 打开
import { useQuery } from "@tanstack/react-query";
import { CircleCheckIcon, PencilIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { PRODUCT_LIBRARY_PAGE, type Product, type ProductDetail, type ProductListingView } from "@/contracts/products";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCan, useMe } from "@/hooks/use-me";
import { api } from "@/lib/api";
import { inTz, PLATFORM_LABEL } from "@/lib/format";
import { variantText } from "@/lib/product-variants";
import { useUrlParams } from "./knowledge-ui";
import { BundleState, ItemChip, LinkList, Swatch, type LinkRow } from "./product-library-ui";
import { ProfileEditor } from "./product-profile-edit";
import { productsKey } from "./qa-ui";

export const productDetailKey = (id: string) => [...productsKey, "detail", id] as const;

/** 产品侧栏：?product=<id> 打开；点常见问题换成问答详情（?qa=<id>，组长与员工的页面各自接住） */
export function ProductSheet({ onEdit }: { /** 管理员改名称、系列、类型 */ onEdit?: (p: Product) => void }) {
  const { params, update } = useUrlParams();
  const id = params.get("product");
  const detail = useQuery({ queryKey: productDetailKey(id ?? ""), queryFn: () => api.get<ProductDetail>(`/api/v1/products/${id}`), enabled: Boolean(id) });
  return (
    <Sheet open={Boolean(id)} onOpenChange={(o) => !o && update({ product: null })}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {detail.isError ? (
          <div className="p-6 pt-14">
            <SheetTitle className="sr-only">产品</SheetTitle>
            <SheetDescription className="sr-only">没有打开</SheetDescription>
            <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
          </div>
        ) : !detail.data ? (
          <div className="p-6 pt-14">
            <SheetTitle className="sr-only">产品</SheetTitle>
            <SheetDescription className="sr-only">正在打开</SheetDescription>
            <LoadingRows rows={6} />
          </div>
        ) : (
          <Profile key={detail.data.product.id} detail={detail.data} onEdit={onEdit} onOpenQa={(qa) => update({ product: null, qa }, "push")} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function Profile({ detail, onEdit, onOpenQa }: { detail: ProductDetail; onEdit?: (p: Product) => void; onOpenQa: (id: string) => void }) {
  const can = useCan();
  const admin = can("products.manage");
  const manager = can("knowledge.manage");
  const tz = useMe().data?.active.timezone ?? "Asia/Shanghai";
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const v = detail.variants.find((x) => x.id === picked) ?? detail.variants[0];
  const { product: p, qa, listings } = detail;
  const lastSync = listings.reduce<string | null>((a, l) => (!a || l.syncedAt > a ? l.syncedAt : a), null);
  return (
    <>
      <SheetHeader className="border-b border-line p-6 pr-14">
        <SheetTitle className="text-balance [overflow-wrap:anywhere]">{p.name}</SheetTitle>
        <SheetDescription className="flex flex-wrap gap-x-3">
          <span>{p.kind === "main" ? "主产品" : "配件"}</span>
          {p.series && <span>{p.series}</span>}
          {p.category && <span>{p.category}</span>}
        </SheetDescription>
        {onEdit && !editing && (
          <div className="pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onEdit(p)}>
              <PencilIcon />
              改名称、系列和类型
            </Button>
          </div>
        )}
      </SheetHeader>
      {editing ? (
        <div className="flex min-h-0 flex-1 flex-col p-6">
          <ProfileEditor product={p} onDone={() => setEditing(false)} />
        </div>
      ) : (
        <div className="scroll-y flex min-h-0 flex-1 flex-col gap-6 p-6">
          {detail.variants.length > 1 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="选规格">
              {detail.variants.map((x) => (
                <Button
                  key={x.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-pressed={x.id === v?.id}
                  onClick={() => setPicked(x.id)}
                  className={x.id === v?.id ? "border-(--semantic-color-text-link) text-(--semantic-color-text-link)" : undefined}
                >
                  <Swatch attrs={x.attrs} />
                  {variantText(x.attrs) || "没有规格"}
                </Button>
              ))}
            </div>
          )}
          {v && (
            <>
              <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-y-2 text-sm">
                <dt className="text-muted-foreground">物料编码</dt>
                <dd className="font-mono text-xs leading-5 [overflow-wrap:anywhere]">{v.codes.join("、") || "只有旧编码"}</dd>
                <dt className="text-muted-foreground">近 90 天订单</dt>
                <dd className="tabular-nums">
                  {v.orders.toLocaleString("en-US")} 单{v.bundled > 0 && `，其中套装 ${v.bundled.toLocaleString("en-US")} 单`}
                </dd>
              </dl>
              <VariantLinks key={v.id} listings={listings} variantId={v.id} />
            </>
          )}
          <Bundles bundles={v ? detail.bundles.filter((b) => b.items.some((i) => i.productId === v.id)) : []} full={detail.bundles.length >= PRODUCT_LIBRARY_PAGE} />
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-6">
            <div className="min-w-0">
              <h3 className="font-medium">产品资料</h3>
              <p className="text-xs text-muted-foreground">AI 起草时按这里的卖点和参数说，避开「不能说的话」。{admin ? "" : "由管理员维护。"}</p>
            </div>
            {admin && (
              <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
                <PencilIcon />
                改资料
              </Button>
            )}
          </div>
          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            <Block title="卖点" empty={p.points.length === 0}>
              <ul className="grid gap-2 text-sm">
                {p.points.map((x, i) => (
                  <li key={i} className="[overflow-wrap:anywhere]">
                    {x.text}
                    {x.src && <span className="block text-xs text-muted-foreground">出处：{x.src}</span>}
                  </li>
                ))}
              </ul>
            </Block>
            <Block title="参数" empty={p.params.length === 0}>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
                {p.params.map((x) => (
                  <div key={x.k} className="contents">
                    <dt className="text-muted-foreground [overflow-wrap:anywhere]">{x.k}</dt>
                    <dd className="[overflow-wrap:anywhere]">{x.v}</dd>
                  </div>
                ))}
              </dl>
            </Block>
            <Block title="不能说的话" empty={p.dontSay.length === 0}>
              <ul className="grid gap-2 text-sm">
                {p.dontSay.map((x, i) => (
                  <li key={i} className="flex gap-2">
                    <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="text-destructive">不说「{x.bad}」</span>
                      <span className="block text-muted-foreground">改说：{x.fix}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Block>
            <Block title="常见问题" empty={qa.length === 0} emptyText={manager ? "还没有关联这个产品的已发布问答，在问答里选上这个产品就会列在这里。" : "还没有关联这个产品的问答。"}>
              <ul className="grid gap-1.5 text-sm">
                {qa.map((x) => (
                  <li key={x.id} className="flex gap-2">
                    <CircleCheckIcon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-success)" aria-hidden />
                    <button type="button" onClick={() => onOpenQa(x.id)} className="focus-ring min-w-0 rounded-sm text-left text-(--semantic-color-text-link) [overflow-wrap:anywhere] hover:underline">
                      {x.question}
                    </button>
                  </li>
                ))}
              </ul>
            </Block>
          </div>
          <section className="@container grid gap-2" aria-labelledby="product-listings">
            <div>
              <h3 id="product-listings" className="text-sm font-semibold">
                商品明细 <span className="font-normal text-muted-foreground tabular-nums">{listings.length}</span>
              </h3>
              <p className="text-xs text-muted-foreground">
                价格和在售状态每天 08:30 从店铺同步{lastSync ? `，上次同步 ${inTz(lastSync, tz, "MM-dd HH:mm")}` : ""}。{manager ? "" : "只列你负责店铺的商品。"}
              </p>
            </div>
            {listings.length === 0 ? (
              <p className="text-sm text-muted-foreground">{manager ? "还没有平台商品按卖家 SKU 对应到这个产品。" : "你负责的店铺里还没有这个产品的商品。"}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="hidden w-20 @xl:table-cell">平台</TableHead>
                    <TableHead>店铺</TableHead>
                    <TableHead className="hidden w-14 @xl:table-cell">站点</TableHead>
                    <TableHead className="hidden @2xl:table-cell">卖家 SKU</TableHead>
                    <TableHead className="w-36 text-right">价格</TableHead>
                    <TableHead className="w-20">在售</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {listings.map((l) => (
                    <TableRow key={`${l.shopId}:${l.externalProductId}:${l.sku}`} className="align-top">
                      <TableCell className="hidden @xl:table-cell">{PLATFORM_LABEL[l.platform]}</TableCell>
                      <TableCell className="whitespace-normal">
                        <span className="[overflow-wrap:anywhere]">{l.shopName}</span>
                        {l.title && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{l.title}</span>}
                        {/* 窄屏不留平台、站点、卖家 SKU 三列，写在店铺下面 */}
                        <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground @2xl:hidden">
                          <span className="@xl:hidden">
                            {PLATFORM_LABEL[l.platform]} {l.market}
                          </span>
                          <span className="font-mono [overflow-wrap:anywhere]">{l.sku}</span>
                        </span>
                      </TableCell>
                      <TableCell className="hidden @xl:table-cell">{l.market}</TableCell>
                      <TableCell className="hidden font-mono text-xs whitespace-normal [overflow-wrap:anywhere] @2xl:table-cell">{l.sku}</TableCell>
                      <TableCell className="text-right whitespace-normal tabular-nums">{l.price ?? "—"}</TableCell>
                      <TableCell>{l.onSale ? <Badge tone="success">在售</Badge> : <Badge>不在售</Badge>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
        </div>
      )}
    </>
  );
}

/** 选中的规格单卖的平台商品，先列 5 个；同一家店的同一件商品只列一次 */
function VariantLinks({ listings, variantId }: { listings: ProductListingView[]; variantId: string }) {
  const [all, setAll] = useState(false);
  const links = variantLinks(listings, variantId);
  const shown = all ? links : links.slice(0, 5);
  return (
    <section className="grid gap-1">
      <h3 className="font-medium">
        产品链接 <span className="font-normal text-muted-foreground tabular-nums">{links.length}</span>
      </h3>
      {links.length ? <LinkList links={shown} /> : <p className="text-sm text-muted-foreground">各店没有单独上架这一款。</p>}
      {links.length > shown.length && (
        <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setAll(true)}>
          再看 {links.length - shown.length} 个
        </Button>
      )}
    </section>
  );
}

export function variantLinks(listings: ProductListingView[], variantId: string): LinkRow[] {
  const rows = listings.filter((l) => l.variantId === variantId).map((l) => ({ ...l, id: `${l.shopId}:${l.externalProductId}` }));
  return [...new Map(rows.map((l) => [l.id, l])).values()];
}

/** 包含它的套装，先列 5 个 */
function Bundles({ bundles, full }: { bundles: ProductDetail["bundles"]; full: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? bundles : bundles.slice(0, 5);
  return (
    <section className="grid gap-2">
      <h3 className="font-medium">
        包含它的套装{" "}
        <span className="font-normal text-muted-foreground tabular-nums">
          {bundles.length}
          {full && "+"}
        </span>
      </h3>
      {bundles.length === 0 && <p className="text-sm text-muted-foreground">没有套装装着它。</p>}
      {shown.map((b) => (
        <div key={b.sku} className="grid gap-1.5 rounded-(--semantic-radius-md) bg-muted/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{b.name}</span>
            <BundleState state={b.state} />
          </div>
          <div className="flex flex-wrap gap-1">
            {b.items.map((i) => (
              <ItemChip key={i.productId} item={i} />
            ))}
          </div>
          <span className="font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground">{b.sku}</span>
        </div>
      ))}
      {bundles.length > shown.length && (
        <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setAll(true)}>
          再看 {bundles.length - shown.length} 个
        </Button>
      )}
    </section>
  );
}

function Block({ title, empty, emptyText = "还没有填。", children }: { title: string; empty: boolean; emptyText?: string; children: React.ReactNode }) {
  return (
    <section className="grid content-start gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {empty ? <p className="text-sm text-muted-foreground">{emptyText}</p> : children}
    </section>
  );
}

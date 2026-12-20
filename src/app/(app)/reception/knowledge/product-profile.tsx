"use client";

// 产品档案（REQ-KB-018，API-KB-054）：卖点、参数、不能说的话、常见问题四栏，下面是它在各店铺的商品明细。
// 全部成员可看，员工只列负责店铺的商品；管理员（products.manage）在这里改档案。地址带 ?product=<id> 打开
import { useQuery } from "@tanstack/react-query";
import { CircleCheckIcon, PencilIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import type { ProductDetail } from "@/contracts/products";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCan, useMe } from "@/hooks/use-me";
import { api } from "@/lib/api";
import { inTz, PLATFORM_LABEL } from "@/lib/format";
import { useUrlParams } from "./knowledge-ui";
import { ProfileEditor } from "./product-profile-edit";
import { productsKey } from "./qa-ui";

export const productDetailKey = (id: string) => [...productsKey, "detail", id] as const;

/** 产品档案弹窗：?product=<id> 打开；点常见问题换成问答详情（?qa=<id>，组长与员工的页面各自接住） */
export function ProductProfileDialog() {
  const { params, update } = useUrlParams();
  const id = params.get("product");
  const detail = useQuery({ queryKey: productDetailKey(id ?? ""), queryFn: () => api.get<ProductDetail>(`/api/v1/products/${id}`), enabled: Boolean(id) });
  return (
    <Dialog open={Boolean(id)} onOpenChange={(o) => !o && update({ product: null })}>
      <DialogContent className="flex max-h-[min(90dvh,48rem)] flex-col overflow-clip sm:max-w-4xl">
        {detail.isError ? (
          <>
            <DialogTitle className="sr-only">产品档案</DialogTitle>
            <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
          </>
        ) : !detail.data ? (
          <>
            <DialogTitle className="sr-only">正在打开产品档案</DialogTitle>
            <LoadingRows rows={5} />
          </>
        ) : (
          <Profile key={detail.data.product.id} detail={detail.data} onOpenQa={(qa) => update({ product: null, qa }, "push")} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Profile({ detail, onOpenQa }: { detail: ProductDetail; onOpenQa: (id: string) => void }) {
  const can = useCan();
  const admin = can("products.manage");
  const manager = can("knowledge.manage");
  const tz = useMe().data?.active.timezone ?? "Asia/Shanghai";
  const [editing, setEditing] = useState(false);
  const { product: p, qa, listings } = detail;
  const lastSync = listings.reduce<string | null>((a, l) => (!a || l.syncedAt > a ? l.syncedAt : a), null);
  return (
    <>
      <DialogHeader className="pr-8">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-0">
            <DialogTitle className="text-balance [overflow-wrap:anywhere]">{p.name}</DialogTitle>
            <DialogDescription className="mt-1 flex flex-wrap gap-x-3">
              <span className="font-mono">{p.code}</span>
              {p.series && <span>{p.series}</span>}
              {p.category && <span>{p.category}</span>}
            </DialogDescription>
          </div>
          {admin && !editing && (
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
              <PencilIcon />
              改档案
            </Button>
          )}
        </div>
      </DialogHeader>
      {editing ? (
        <ProfileEditor product={p} onDone={() => setEditing(false)} />
      ) : (
        <div className="scroll-y -mx-6 flex min-h-0 flex-col gap-6 px-6 pb-1">
          <p className="text-xs text-muted-foreground">AI 起草时按这里的卖点和参数说，避开「不能说的话」。{admin ? "" : "档案由管理员维护。"}</p>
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

function Block({ title, empty, emptyText = "还没有填。", children }: { title: string; empty: boolean; emptyText?: string; children: React.ReactNode }) {
  return (
    <section className="grid content-start gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {empty ? <p className="text-sm text-muted-foreground">{emptyText}</p> : children}
    </section>
  );
}

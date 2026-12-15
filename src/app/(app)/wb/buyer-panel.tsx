"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HistoryIcon, UserRoundIcon, ClipboardListIcon, EllipsisIcon, EyeOffIcon, LayoutGridIcon, PackageIcon, ReceiptIcon, TriangleAlertIcon, TruckIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import type { BuyerOrder, ConversationDetail, Stage } from "@/contracts/conversations";
import { STATUS_GROUP_LABEL, type StatusGroup } from "@/contracts/orders";
import { OrderItems } from "@/components/orders/order-items";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { TabsContent } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMe } from "@/hooks/use-me";
import { api, errorText } from "@/lib/api";
import { inTz, money } from "@/lib/format";
import { platformStatusText } from "@/lib/ticket-text";
import { cn } from "@/lib/utils";
import { ProductsTab } from "./products-tab";
import { Avatar, latestEvent, remainText, STAGE_LABEL, Tag, useBuyer, useConversation, useSend, useWbParams } from "./wb-shared";

const TABS = [
  { value: "buyer", label: "买家与订单", icon: UserRoundIcon },
  { value: "products", label: "商品", icon: PackageIcon },
  { value: "history", label: "历史会话", icon: HistoryIcon },
] as const;
type Tab = (typeof TABS)[number]["value"];

const PRE_SHIP = new Set(["UNPAID", "READY_TO_SHIP", "PROCESSED", "INVOICE_PENDING", "ON_HOLD", "AWAITING_SHIPMENT", "AWAITING_COLLECTION", "PARTIALLY_SHIPPING"]);
const END_LABEL: Record<string, string> = { resolved: "已结束", idle: "72 小时无消息自动结束", backfill: "历史回补", shop_disconnected: "店铺断开" };

/**
 * 工作台容器（@container/wb）宽度 ≥ 60rem 时是第三栏，否则收成右侧抽屉（REQ-CONV-003，?panel=buyer）。
 */
export function BuyerColumn({ id }: { id: string }) {
  const { params, set } = useWbParams();
  const open = params.get("panel") === "buyer";
  // 抽屉渲染在容器外（portal），容器查询管不到它：右栏显示出来（宽度 > 0）时不开抽屉
  const asideRef = useRef<HTMLElement>(null);
  const [inline, setInline] = useState(false);
  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setInline(el.offsetWidth > 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <>
      <aside ref={asideRef} aria-label="买家与订单" className="hidden min-h-0 w-[clamp(17rem,30vw,30rem)] shrink-0 flex-col border-l border-border bg-card @min-[60rem]/wb:flex">
        <BuyerPanelBody id={id} />
      </aside>
      <Sheet open={open && !inline} onOpenChange={(o) => !o && set({ panel: null })}>
        <SheetContent side="right" className="flex flex-col gap-0 bg-card p-0 data-[side=right]:w-[min(24rem,92vw)]">
          {/* 页签条就是抽屉的头：标题只给读屏，页签条右侧让出关闭按钮的位置 */}
          <SheetTitle className="sr-only">买家与订单</SheetTitle>
          <SheetDescription className="sr-only">本段阶段、买家信息、工单与订单，本店商品</SheetDescription>
          <BuyerPanelBody id={id} inSheet />
        </SheetContent>
      </Sheet>
    </>
  );
}

function BuyerPanelBody({ id, inSheet = false }: { id: string; inSheet?: boolean }) {
  const { params, set } = useWbParams();
  const raw = params.get("side");
  const tab: Tab = TABS.some((t) => t.value === raw) ? (raw as Tab) : "buyer";
  const conv = useConversation(id);
  // 标签计数只算已结束的段；进行中的当前段在列表里显示为「进行中」，不算历史
  const ended = conv.data?.history.filter((h) => h.endedAt).length ?? 0;
  return (
    <TabsPrimitive.Root value={tab} onValueChange={(v) => set({ side: v === "buyer" ? null : v })} className="flex min-h-0 flex-1 flex-col">
      <TabsPrimitive.List aria-label="右栏" className={cn("@container/buyer flex shrink-0 items-center gap-1 border-b px-2", inSheet && "pr-12")}>
        {TABS.map((t) => (
          <TabsPrimitive.Trigger
            key={t.value}
            value={t.value}
            className="state-layer focus-ring -mb-px flex h-11 flex-1 items-center justify-center gap-1.5 border-b-2 border-transparent px-1.5 text-xs whitespace-nowrap text-foreground/65 data-[state=active]:border-foreground data-[state=active]:font-semibold data-[state=active]:text-foreground @sm/buyer:text-sm"
          >
            <t.icon className="hidden size-4 @sm/buyer:block" />
            {t.label}
            {t.value === "history" && ended ? <span className="text-xs font-normal tabular-nums">{ended}</span> : null}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {TABS.map((t) => (
        <TabsContent key={t.value} value={t.value} className="scroll-y min-h-0 min-w-0 flex-1 px-4 py-4">
          {conv.data ? t.value === "buyer" ? <BuyerTab d={conv.data} /> : t.value === "products" ? <ProductsTab d={conv.data} /> : <HistoryTab d={conv.data} /> : <LoadingRows rows={5} />}
        </TabsContent>
      ))}
    </TabsPrimitive.Root>
  );
}

function BuyerTab({ d }: { d: ConversationDetail }) {
  const c = d.conversation;
  const buyer = useBuyer(c.id);
  const me = useMe();
  const tz = me.data?.active.timezone ?? "Asia/Kuala_Lumpur";
  const qc = useQueryClient();
  const stage = useMutation({
    mutationFn: (s: Stage) => api.patch(`/api/v1/conversations/${c.id}/segment`, { stage: s }),
    onSuccess: (_, s) => toast.success(`本段阶段改为${STAGE_LABEL[s]}`, { description: "之后的出稿按新阶段取提示词，下一段重新自动判定。" }),
    onError: (e) => toast.error(errorText(e)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["conversation", c.id] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
  const { set } = useWbParams();
  const seg = d.segment;
  const detail = seg?.stageSource === "auto"
    ? seg.stageBasis?.replace(/^((?:订单|退货|取消) \S+ )([A-Z_]+)(?= |$)/, (_, prefix, code) => prefix + platformStatusText(c.shop.platform, code))
    : seg?.stageBasis;
  const basis = seg ? `${seg.stageSource === "manual" ? "手动" : seg.stageSource === "keyword" ? "关键词" : "开段时自动判定"}：${detail ?? "—"}` : "还没有会话段";
  // 没认领的会话（员工）不能改判：在下拉旁说明原因
  const stageLocked = !d.permissions.canChangeStage && !!seg && c.handlingState !== "closed";
  // 宽屏的右栏（隐藏时仍挂载）和窄屏抽屉各渲染一份本组件，元素 id 按实例生成，避免同页重复
  const uid = useId();
  const ids = { stage: `${uid}-stage`, locked: `${uid}-stage-locked`, tickets: `${uid}-tickets`, orders: `${uid}-orders` };

  return (
    <div className="flex flex-col gap-4">
      {/* 身份：头像、昵称、平台账号与买家 ID，下面紧跟打码说明与近 180 天成交 */}
      <section aria-label="买家" className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <Avatar name={c.buyerName} src={c.buyerAvatarUrl} className="size-10" />
          <div className="min-w-0">
            <p className="truncate leading-5 font-semibold">{c.buyerName}</p>
            <p className="mt-0.5 text-xs leading-5 break-all text-foreground/65">
              {c.shop.platform === "shopee" ? "Shopee 用户名" : "TikTok 昵称"} · 买家 ID {c.buyerExternalId}
            </p>
          </div>
        </div>
        {buyer.data?.piiMasked && (
          <p className="flex items-start gap-1.5 rounded-md bg-muted px-2.5 py-1.5 text-xs leading-5 text-foreground/70">
            <EyeOffIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            收件人姓名、电话、地址由平台打码返回，Shopilot 只显示打码后的值。
          </p>
        )}
        {buyer.data && (
          <p className="text-xs leading-5 font-medium tabular-nums">
            近 180 天 {buyer.data.totals.count180d} 单
            {buyer.data.totals.currency ? ` · ${money(buyer.data.totals.amount180d, buyer.data.totals.currency)}` : ""}
          </p>
        )}
      </section>

      {/* 阶段是一个可改的当前值（四选一），不是进度历史：按钮组直接改判 */}
      <section aria-labelledby={ids.stage}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 id={ids.stage} className="text-sm font-semibold">
            本段阶段
          </h2>
          {stageLocked && (
            <span id={ids.locked} className="text-xs text-foreground/65">
              认领后可改判
            </span>
          )}
        </div>
        <ToggleGroup
          type="single"
          variant="default"
          size="sm"
          spacing={1}
          value={seg?.stage ?? "unknown"}
          onValueChange={(v) => v && v !== (seg?.stage ?? "unknown") && stage.mutate(v as Stage)}
          disabled={!d.permissions.canChangeStage || stage.isPending}
          aria-label="本段阶段"
          aria-describedby={stageLocked ? ids.locked : undefined}
          className="mt-2 grid w-full grid-cols-4 rounded-md bg-muted p-0.5"
        >
          {(Object.keys(STAGE_LABEL) as Stage[]).map((s) => (
            <ToggleGroupItem key={s} value={s} className="min-w-0 rounded-sm px-1 text-foreground/65 data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-field">
              {STAGE_LABEL[s]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p title={seg?.stageBasis ?? undefined} className="mt-1.5 text-xs leading-5 text-foreground/65 [overflow-wrap:anywhere]">{basis}</p>
      </section>

      {/* 工单与订单用分隔线分区 */}
      <div className="flex flex-col gap-4 border-t pt-4">
        <section aria-labelledby={ids.tickets}>
          <div className="flex items-baseline justify-between">
            <h2 id={ids.tickets} className="text-sm font-semibold">
              工单
            </h2>
            <Link href="/tickets" className="focus-ring rounded-sm text-xs text-(--semantic-color-text-link) underline-offset-4 hover:underline">
              全部工单
            </Link>
          </div>
          {d.openTickets.length === 0 ? (
            <p className="mt-2 text-xs text-foreground/65">这个会话没有未结工单。</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {d.openTickets.map((t) => (
                <li key={t.id}>
                  <Link href={`/tickets/${t.id}`} className="state-layer focus-ring flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium tabular-nums">
                      <ClipboardListIcon className="size-4 shrink-0 text-(--semantic-color-dashboard-orange-text)" aria-hidden="true" />
                      <span className="truncate">{t.number}</span>
                    </span>
                    {t.dueAt && (
                      <span className={cn("inline-flex shrink-0 items-center gap-1 text-xs tabular-nums", t.overdue ? "font-medium text-destructive" : "text-foreground/65")}>
                        {t.overdue && <TriangleAlertIcon className="size-3.5" aria-hidden="true" />}
                        {remainText(t.dueAt, buyer.dataUpdatedAt || 0)}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Separator />

        <section aria-labelledby={ids.orders}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={ids.orders} className="text-sm font-semibold">
              订单
            </h2>
            <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={() => set({ dialog: "invoice", order: buyer.data?.orders[0]?.id ?? null }, "push")}>
              <ReceiptIcon />
              开 Invoice / Receipt
            </Button>
          </div>
          {buyer.data?.syncedAt && <p className="mt-1 text-xs text-muted-foreground tabular-nums">镜像 · {inTz(buyer.data.syncedAt, tz, "MM-dd HH:mm")} 同步</p>}
          {buyer.isPending ? (
            <LoadingRows rows={3} />
          ) : buyer.isError ? (
            <ErrorState error={buyer.error} onRetry={() => buyer.refetch()} />
          ) : buyer.data.orders.length === 0 ? (
            <EmptyState icon={PackageIcon} title="近 180 天没有订单" description="订单镜像按推送与每小时同步更新。" />
          ) : (
            <ul className="mt-1 flex flex-col divide-y divide-border">
              {buyer.data.orders.map((o) => (
                <li key={o.id} className="py-3 last:pb-0">
                  <OrderItem o={o} d={d} tz={tz} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function OrderItem({ o, d, tz }: { o: BuyerOrder; d: ConversationDetail; tz: string }) {
  const c = d.conversation;
  const send = useSend(d);
  const { set } = useWbParams();
  const sendable = d.permissions.canSend && c.canReply && c.shop.platform === "tiktok";
  const tracking = o.tracking;
  const latest = tracking ? latestEvent(tracking.events) : null;
  const openSales = o.afterSales.filter((a) => a.open);
  const cancellable = PRE_SHIP.has(o.status);
  const status = platformStatusText(c.shop.platform, o.status);
  const group = STATUS_GROUP_LABEL[o.statusGroup as StatusGroup];
  const open = (dialog: string, extra: Record<string, string>) => set({ dialog, ...extra }, "push");
  return (
    <div className="text-sm">
      <p className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => set({ orderDetail: o.id }, "push")}
          className="focus-ring min-w-0 truncate rounded-sm text-left font-medium text-(--semantic-color-text-link) tabular-nums underline-offset-4 hover:underline"
        >
          {o.externalOrderId}
          <span className="sr-only">，查看订单详情</span>
        </button>
        <Tag title={o.status}>{group ?? status}</Tag>
      </p>
      <OrderItems items={o.items} currency={o.currency} className="mt-2" />
      {/* 金额、下单时间、最晚发货各自整段不拆，只在「·」处换行；状态文字可能较长，照常换行 */}
      <p className="mt-2 text-xs leading-5 text-balance text-foreground/65">
        <span className="whitespace-nowrap">合计 <span className="font-semibold text-foreground tabular-nums">{money(o.total, o.currency)}</span></span>{status && group && status !== group && ` · ${status}`} · <span className="whitespace-nowrap">{inTz(o.createdAt, tz, "MM-dd HH:mm")} 下单</span>{o.shipByAt ? <> · <span className="whitespace-nowrap">最晚 {inTz(o.shipByAt, tz, "MM-dd")} 发货</span></> : ""}
      </p>
      {(tracking?.carrier || tracking?.trackingNo) && (
        <p className="mt-1 text-xs leading-5 text-foreground/65 [overflow-wrap:anywhere]">
          {[tracking.carrier, tracking.trackingNo].filter(Boolean).join(" · ")}
        </p>
      )}
      {latest && (
        <p className="mt-0.5 flex items-start gap-1 text-xs leading-5 text-foreground/65">
          <TruckIcon className="mt-[3px] size-3.5 shrink-0 text-(--semantic-color-dashboard-blue-text)" aria-hidden="true" />
          {latest.text} · {inTz(latest.at, tz, "MM-dd HH:mm")}
        </p>
      )}
      {openSales.map((a) => (
        <div key={a.id} className="mt-1 flex items-start justify-between gap-2">
          <p className="flex items-start gap-1 text-xs text-(--console-text-warning)">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span title={a.platformStatus}>{platformStatusText(c.shop.platform, a.platformStatus)}</span>
            {a.sellerDueAt ? ` · 卖家截止 ${inTz(a.sellerDueAt, tz, "MM-dd HH:mm")}` : ""}
          </p>
          <Button size="xs" variant="outline" className="shrink-0" onClick={() => open(a.kind === "return" ? "return-review" : "cancel-request", { afterSale: a.id })}>
            处理
          </Button>
        </div>
      ))}
      {/* 发卡、建工单常用，直接露出；开票与取消订单收进「更多」，取消仍要在对话框里确认 */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {sendable && (
          <Button size="xs" variant="outline" disabled={send.isPending} onClick={() => send.mutate({ type: "order_card", orderId: o.externalOrderId }, { onSuccess: () => toast.success("已发订单卡") })}>
            <LayoutGridIcon />
            发订单卡
          </Button>
        )}
        {sendable && (tracking || !PRE_SHIP.has(o.status)) && o.statusGroup !== "cancelled" && (
          <Button
            size="xs"
            variant="outline"
            disabled={send.isPending}
            onClick={() => send.mutate({ type: "logistics_card", orderId: o.externalOrderId, ...(tracking?.packageId ? { packageId: tracking.packageId } : {}) }, { onSuccess: () => toast.success("已发物流卡") })}
          >
            <TruckIcon />
            发物流卡
          </Button>
        )}
        <Button size="xs" variant="outline" onClick={() => open("ticket", { order: o.id })}>
          <ClipboardListIcon />
          建工单
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label={`订单 ${o.externalOrderId} 的更多操作`}>
              <EllipsisIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuItem onSelect={() => open("invoice", { order: o.id })}>
              <ReceiptIcon />
              开票
            </DropdownMenuItem>
            {o.statusGroup !== "cancelled" && o.statusGroup !== "completed" && (
              <DropdownMenuItem variant="destructive" disabled={!cancellable} onSelect={() => open("cancel", { order: o.id })} className="items-start">
                <XIcon className="mt-0.5" />
                <span className="flex flex-col">
                  取消订单（买家要求）
                  <span className="text-xs text-muted-foreground">{cancellable ? "仅发货前可取消，原因记为买家要求" : "订单已发货，平台不允许卖家取消"}</span>
                </span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

function HistoryTab({ d }: { d: ConversationDetail }) {
  const me = useMe();
  const tz = me.data?.active.timezone ?? "Asia/Kuala_Lumpur";
  if (d.history.length === 0) return <EmptyState icon={HistoryIcon} title="没有历史会话段" />;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {d.history.map((h) => (
        <li key={h.id} className="py-3 text-sm first:pt-0 last:pb-0">
          <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
            <span className="flex items-center gap-2 font-medium">
              {STAGE_LABEL[h.stage]}
              {!h.endedAt && <Tag tone="blue">进行中</Tag>}
            </span>
            <span className="text-xs text-foreground/65 tabular-nums">
              {inTz(h.startedAt, tz, "MM-dd HH:mm")}
              {h.endedAt ? ` – ${inTz(h.endedAt, tz, "MM-dd HH:mm")}` : " 起"}
            </span>
          </p>
          <p className="mt-1 text-xs leading-5 text-foreground/65">
            {h.endedAt ? `${END_LABEL[h.endReason ?? ""] ?? "已结束"} · ` : ""}
            {h.messages} 条消息{h.claimedBy ? ` · ${h.claimedBy} 接待` : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}

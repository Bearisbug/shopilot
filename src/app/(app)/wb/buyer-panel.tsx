"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HistoryIcon, UserRoundIcon, ChevronRightIcon, CircleHelpIcon, ClipboardListIcon, EllipsisIcon, EyeOffIcon, LayoutGridIcon, type LucideIcon, PackageIcon, ReceiptIcon, ShoppingBagIcon, TriangleAlertIcon, TruckIcon, WrenchIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { Tabs as TabsPrimitive } from "radix-ui";
import { type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import type { BuyerOrder, ConversationDetail, Stage } from "@/contracts/conversations";
import { STATUS_GROUP_LABEL, type StatusGroup } from "@/contracts/orders";
import { PersonAvatar } from "@/components/common/person-avatar";
import { OrderItems } from "@/components/orders/order-items";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useMarkerSlide } from "@/components/ui/marker-slide";
import { TabsContent } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useCan, useMe } from "@/hooks/use-me";
import { api, errorText } from "@/lib/api";
import { inTz, money } from "@/lib/format";
import { platformStatusText } from "@/lib/ticket-text";
import { cn } from "@/lib/utils";
import { MetaItem, MetaRow, PANEL_CARD, PANEL_TITLE, ProductsTab, ROW_SPLIT, RULE_TOP, TOUCH_ICON, TOUCH_Y } from "./products-tab";
import { latestEvent, prefetchShopProducts, remainText, STAGE_LABEL, Tag, useBuyer, useConversation, useSend, useWbParams } from "./wb-shared";

const TABS = [
  { value: "buyer", label: "买家与订单", icon: UserRoundIcon },
  { value: "products", label: "商品", icon: PackageIcon },
  { value: "history", label: "历史会话", icon: HistoryIcon },
] as const;
type Tab = (typeof TABS)[number]["value"];

const PRE_SHIP = new Set(["UNPAID", "READY_TO_SHIP", "PROCESSED", "INVOICE_PENDING", "ON_HOLD", "AWAITING_SHIPMENT", "AWAITING_COLLECTION", "PARTIALLY_SHIPPING"]);
const END_LABEL: Record<string, string> = { resolved: "已结束", idle: "72 小时无消息自动结束", backfill: "历史回补", shop_disconnected: "店铺断开" };

/** 阶段的图标与浅彩，和知识库卡片夹同一套：售前蓝、售中琥珀、售后绿，未确认中性。tile 用在历史条目的图标块，on 用在阶段选择器选中的那一格 */
const STAGE_LOOK: Record<Stage, { icon: LucideIcon; tile: string; on: string }> = {
  presale: { icon: ShoppingBagIcon, tile: "bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)", on: "data-[state=on]:bg-(--semantic-color-dashboard-blue-soft)" },
  insale: { icon: TruckIcon, tile: "bg-(--semantic-color-dashboard-amber-soft) text-(--semantic-color-dashboard-amber-text)", on: "data-[state=on]:bg-(--semantic-color-dashboard-amber-soft)" },
  aftersale: { icon: WrenchIcon, tile: "bg-(--semantic-color-dashboard-green-soft) text-(--semantic-color-dashboard-green-text)", on: "data-[state=on]:bg-(--semantic-color-dashboard-green-soft)" },
  unknown: { icon: CircleHelpIcon, tile: "bg-muted text-muted-foreground", on: "data-[state=on]:bg-card" },
};

/** 订单状态标签的颜色语义跟订单模块一致（components/orders/order-ui 的 StatusGroupText）：退货与取消申请用警示色，送达与完成用成功色，待发货与运输中用信息色，其余中性 */
const ORDER_TONE: Partial<Record<string, string>> = {
  returning: "text-(--console-text-warning)",
  in_cancel: "text-(--console-text-warning)",
  delivered: "text-(--console-text-success)",
  completed: "text-(--console-text-success)",
  to_ship: "text-(--console-text-info)",
  shipped: "text-(--console-text-info)",
};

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
        <BuyerPanelBody id={id} shown={inline} />
      </aside>
      <Sheet open={open && !inline} onOpenChange={(o) => !o && set({ panel: null })}>
        <SheetContent side="right" className="flex flex-col gap-0 bg-card p-0 data-[side=right]:w-[min(24rem,92vw)] [&>[data-slot=sheet-close]]:top-[calc(0.375rem+env(safe-area-inset-top))]">
          {/* 页签条就是抽屉的头：标题只给读屏，页签条右侧让出关闭按钮的位置；关闭按钮上移 6px，和页签片在同一条中线上 */}
          <SheetTitle className="sr-only">买家与订单</SheetTitle>
          <SheetDescription className="sr-only">本段阶段、买家信息、工单与订单，本店商品</SheetDescription>
          <BuyerPanelBody id={id} shown inSheet />
        </SheetContent>
      </Sheet>
    </>
  );
}

/** shown：这一份面板看得见（宽屏右栏露出，或抽屉打开）；看不见的那份不读商品目录 */
function BuyerPanelBody({ id, shown, inSheet = false }: { id: string; shown: boolean; inSheet?: boolean }) {
  const { params, set } = useWbParams();
  const raw = params.get("side");
  const tab: Tab = TABS.some((t) => t.value === raw) ? (raw as Tab) : "buyer";
  const conv = useConversation(id);
  // 标签计数只算已结束的段；进行中的当前段在列表里显示为「进行中」，不算历史
  const ended = conv.data?.history.filter((h) => h.endedAt).length ?? 0;
  // 准备点「商品」时先取本店目录：鼠标停满 80 毫秒、手指或触控笔按下才取，划过不取。
  // 鼠标按下、键盘聚焦当即选中页签，由页签自己按正常优先级读取，不在前面插一次低优先级的
  const qc = useQueryClient();
  const me = useMe();
  const userId = me.data?.user.id;
  const active = me.data?.active;
  const shopId = conv.data?.conversation.shop.id;
  const canList = conv.data?.capabilities.productCard.enabled;
  const dwell = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // 等着的那一次只对排它时的会话、店铺、商品权限、账号与成员身份、页签和可见状态有效：哪一样变了，或面板卸载，就作废
  useEffect(() => () => clearTimeout(dwell.current), [id, shopId, canList, userId, active, tab, shown]);
  const warm = () => {
    if (shown && conv.data && tab !== "products") prefetchShopProducts(qc, conv.data);
  };
  const dwellStart = (e: PointerEvent) => {
    clearTimeout(dwell.current);
    if (e.pointerType === "mouse") dwell.current = setTimeout(warm, 80);
  };
  const dwellStop = () => clearTimeout(dwell.current);
  // 选中底色滑到新页签，面板淡入（motion.css）
  const slide = useMarkerSlide<HTMLDivElement>('[role="tab"][data-state="active"]');
  const pressWarm = (e: PointerEvent) => {
    clearTimeout(dwell.current);
    if (e.pointerType !== "mouse") warm();
  };
  return (
    <TabsPrimitive.Root value={tab} onValueChange={(v) => set({ side: v === "buyer" ? null : v })} className="flex min-h-0 flex-1 flex-col">
      {/* 页签条：白底、高 52px（和左栏标题、会话头同高）、底边一条线，两侧和下面的面板对齐。选中的那一枚是浅蓝底的片，字加重、图标变蓝；片本身高 32px，点按范围上下撑满整条。
          页签条内容宽不到 18rem 时不出图标，不到 20rem 时用 12px 字（320 宽的抽屉里三枚仍排得下） */}
      <TabsPrimitive.List ref={slide} aria-label="右栏" className={cn("@container/buyer flex h-13 shrink-0 items-center gap-1 border-b px-3", inSheet && "pr-12")}>
        {TABS.map((t) => (
          <TabsPrimitive.Trigger
            key={t.value}
            value={t.value}
            onPointerEnter={t.value === "products" ? dwellStart : undefined}
            onPointerLeave={t.value === "products" ? dwellStop : undefined}
            onPointerDown={t.value === "products" ? pressWarm : undefined}
            className="state-layer focus-ring group/tab flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md px-1.5 text-xs font-medium whitespace-nowrap text-muted-foreground before:absolute before:inset-x-0 before:-inset-y-2.5 motion-safe:transition-transform motion-safe:active:scale-[0.98] data-[state=active]:bg-(--semantic-color-dashboard-blue-soft) data-[state=active]:font-semibold data-[state=active]:text-foreground forced-colors:data-[state=active]:not-focus-visible:outline-2 forced-colors:data-[state=active]:not-focus-visible:-outline-offset-2 forced-colors:data-[state=active]:not-focus-visible:outline-[Highlight] @xs/buyer:text-sm"
          >
            <t.icon className="hidden size-4 shrink-0 group-data-[state=active]/tab:text-(--semantic-color-dashboard-blue-text) @min-[18rem]/buyer:block" />
            {t.label}
            {t.value === "history" && ended ? (
              <span className="grid h-4.5 min-w-4.5 place-items-center rounded-sm bg-accent px-1 text-xs leading-none font-medium text-muted-foreground tabular-nums group-data-[state=active]/tab:bg-card group-data-[state=active]/tab:text-foreground group-data-[state=active]/tab:shadow-field">
                {ended}
              </span>
            ) : null}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {/* 内容区是浅灰底，上面排白色面板 */}
      {TABS.map((t) => (
        <TabsContent key={t.value} value={t.value} className="scroll-y scroll-even min-h-0 min-w-0 flex-1 bg-background p-3">
          {conv.data ? (
            t.value === "buyer" ? (
              <BuyerTab d={conv.data} />
            ) : t.value === "products" ? (
              <ProductsTab d={conv.data} shown={shown} />
            ) : (
              <HistoryTab d={conv.data} />
            )
          ) : (
            <div className={cn(PANEL_CARD, "p-4")}>
              <LoadingRows rows={5} />
            </div>
          )}
        </TabsContent>
      ))}
    </TabsPrimitive.Root>
  );
}

function BuyerTab({ d }: { d: ConversationDetail }) {
  const c = d.conversation;
  const buyer = useBuyer(c.id);
  const canHandle = useCan()("orders.use");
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
    <div className="flex flex-col gap-3">
      {/* 身份：头像、昵称、平台账号与买家 ID；下面一格是近 180 天成交，面板脚是打码说明 */}
      <section aria-label="买家" className={PANEL_CARD}>
        <div className="flex items-start gap-3 p-4">
          <PersonAvatar name={c.buyerName} src={c.buyerAvatarUrl} className="size-10" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-base leading-6 font-semibold">{c.buyerName}</p>
            <MetaRow className="mt-0.5">
              <MetaItem>{c.shop.platform === "shopee" ? "Shopee 用户名" : "TikTok 昵称"}</MetaItem>
              <MetaItem className="[overflow-wrap:anywhere]">买家 ID {c.buyerExternalId}</MetaItem>
            </MetaRow>
          </div>
        </div>
        {buyer.data && (
          <p className={cn("flex flex-wrap items-baseline gap-x-4 px-4 py-3 tabular-nums", RULE_TOP)}>
            <span className="w-full text-xs leading-5 text-muted-foreground">近 180 天</span>{" "}
            <span className="text-base leading-6 font-semibold">
              {buyer.data.totals.count180d} <span className="text-xs font-normal text-muted-foreground">单</span>
            </span>{" "}
            {buyer.data.totals.currency ? <span className="text-base leading-6 font-semibold">{money(buyer.data.totals.amount180d, buyer.data.totals.currency)}</span> : null}
          </p>
        )}
        {buyer.data?.piiMasked && (
          <p className={cn("flex items-start gap-2 px-4 py-2.5 text-xs leading-5 text-muted-foreground", RULE_TOP)}>
            <EyeOffIcon className="mt-[3px] size-3.5 shrink-0" aria-hidden="true" />
            收件人姓名、电话、地址由平台打码返回，Shopilot 只显示打码后的值。
          </p>
        )}
      </section>

      {/* 阶段是一个可改的当前值（四选一），不是进度历史：按钮组直接改判。选中的一格带该阶段的浅彩、字加重；不能改判时其余三格变淡，选中的一格保持原样，当前阶段仍读得清 */}
      <section aria-labelledby={ids.stage} className={cn(PANEL_CARD, "p-4")}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 id={ids.stage} className={PANEL_TITLE}>
            本段阶段
          </h2>
          {stageLocked && (
            <span id={ids.locked} className="text-xs text-muted-foreground">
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
          className="mt-3 grid w-full grid-cols-4 rounded-md bg-muted p-0.5"
        >
          {(Object.keys(STAGE_LABEL) as Stage[]).map((s) => (
            <ToggleGroupItem
              key={s}
              value={s}
              className={cn(
                "min-w-0 rounded-sm px-1 text-muted-foreground data-[state=on]:font-semibold data-[state=on]:text-foreground data-[state=on]:shadow-field data-[state=on]:disabled:opacity-100 pointer-coarse:min-h-11 motion-safe:transition-transform motion-safe:active:scale-[0.98] forced-colors:data-[state=on]:not-focus-visible:outline-2 forced-colors:data-[state=on]:not-focus-visible:-outline-offset-2 forced-colors:data-[state=on]:not-focus-visible:outline-[Highlight]",
                STAGE_LOOK[s].on,
              )}
            >
              {STAGE_LABEL[s]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p title={seg?.stageBasis ?? undefined} className="mt-2 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{basis}</p>
      </section>

      {/* 工单：每条一行，整行可点；行两侧比标题多出 8px，悬停底色不贴着文字。时限和单号放不下一行时，时限折到单号下面，单号不截断 */}
      <section aria-labelledby={ids.tickets} className={cn(PANEL_CARD, "p-4")}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 id={ids.tickets} className={PANEL_TITLE}>
            工单
          </h2>
          <Link href="/tickets" className="focus-ring relative rounded-sm text-xs text-(--semantic-color-text-link) underline-offset-4 hover:underline pointer-coarse:before:absolute pointer-coarse:before:-inset-x-2 pointer-coarse:before:-inset-y-2.5">
            全部工单
          </Link>
        </div>
        {d.openTickets.length === 0 ? (
          <p className="mt-2 text-xs leading-5 text-muted-foreground">这个会话没有未结工单。</p>
        ) : (
          <ul className="-mx-2 mt-2 -mb-1.5 flex flex-col gap-0.5">
            {d.openTickets.map((t) => (
              <li key={t.id}>
                <Link href={`/tickets/${t.id}`} className="state-layer focus-ring flex min-h-11 items-center gap-2.5 rounded-md px-2 py-1.5 text-sm">
                  <span className="grid size-7 shrink-0 place-items-center rounded-md bg-(--semantic-color-dashboard-orange-soft) text-(--semantic-color-dashboard-orange-text)">
                    <ClipboardListIcon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2">
                    <span className="font-medium tabular-nums [overflow-wrap:anywhere]">{t.number}</span>
                    {t.dueAt && (
                      <span className={cn("inline-flex items-center gap-1 text-xs leading-5 whitespace-nowrap tabular-nums", t.overdue ? "font-medium text-destructive" : "text-muted-foreground")}>
                        {t.overdue && <TriangleAlertIcon className="size-3.5" aria-hidden="true" />}
                        {remainText(t.dueAt, buyer.dataUpdatedAt || 0)}
                      </span>
                    )}
                  </span>
                  <ChevronRightIcon className="size-4 shrink-0 text-(--semantic-color-text-secondary)" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 订单和上面几块一样是一张面板：标题和开票入口同一行，镜像同步时间另起一行；每单一段，段与段之间一条线 */}
      <section aria-labelledby={ids.orders} data-tour="wb-orders" className={PANEL_CARD}>
        <div className="px-4 pt-4 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={ids.orders} className={PANEL_TITLE}>
              订单
            </h2>
            {canHandle && (
              <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={() => set({ dialog: "invoice", order: buyer.data?.orders[0]?.id ?? null }, "push")}>
                <ReceiptIcon />
                开 Invoice / Receipt
              </Button>
            )}
          </div>
          {buyer.data?.syncedAt && (
            <MetaRow className="mt-1 tabular-nums">
              <MetaItem>镜像</MetaItem>
              <MetaItem>{inTz(buyer.data.syncedAt, tz, "MM-dd HH:mm")} 同步</MetaItem>
            </MetaRow>
          )}
        </div>
        {buyer.isPending ? (
          <div className={cn("p-4", RULE_TOP)}>
            <LoadingRows rows={3} />
          </div>
        ) : buyer.isError ? (
          <div className={cn("px-4", RULE_TOP)}>
            <ErrorState error={buyer.error} onRetry={() => buyer.refetch()} />
          </div>
        ) : buyer.data.orders.length === 0 ? (
          <div className={cn("px-4", RULE_TOP)}>
            <EmptyState icon={PackageIcon} title="近 180 天没有订单" description="订单镜像按推送与每小时同步更新。" />
          </div>
        ) : (
          <ul className="flex flex-col">
            {buyer.data.orders.map((o) => (
              <li key={o.id} className={cn("text-sm", RULE_TOP)}>
                <OrderItem o={o} d={d} tz={tz} />
              </li>
            ))}
          </ul>
        )}
      </section>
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
  const canHandle = useCan()("orders.use");
  const status = platformStatusText(c.shop.platform, o.status);
  const group = STATUS_GROUP_LABEL[o.statusGroup as StatusGroup];
  const open = (dialog: string, extra: Record<string, string>) => set({ dialog, ...extra }, "push");
  // 外层的 li 是订单面板里的一段：这里给它内容和底部的一排动作，两者之间不再画线
  return (
    <>
      <div className="p-4 pt-3.5 pb-3">
        {/* 单号和状态放不下一行时，状态折到下一行，单号保持完整（比整行还长时才截断）；触屏上单号的点按范围上下各放大 12px */}
        <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => set({ orderDetail: o.id }, "push")}
            className="focus-ring min-w-0 truncate rounded-sm text-left font-medium text-(--semantic-color-text-link) tabular-nums underline-offset-4 hover:underline pointer-coarse:-my-3 pointer-coarse:py-3"
          >
            {o.externalOrderId}
            <span className="sr-only">，查看订单详情</span>
          </button>
          <Tag title={o.status} className={cn("bg-transparent px-0", ORDER_TONE[o.statusGroup] ?? "text-muted-foreground")}>
            <span className="truncate">{group ?? status}</span>
          </Tag>
        </p>
        {/* 下单时间、最晚发货各自整段不拆；状态文字可能较长，照常换行 */}
        <MetaRow className="mt-1 tabular-nums">
          {status && group && status !== group ? <MetaItem className="[overflow-wrap:anywhere]">{status}</MetaItem> : null}
          <MetaItem className="whitespace-nowrap">{inTz(o.createdAt, tz, "MM-dd HH:mm")} 下单</MetaItem>
          {o.shipByAt ? <MetaItem className="whitespace-nowrap">最晚 {inTz(o.shipByAt, tz, "MM-dd")} 发货</MetaItem> : null}
        </MetaRow>
        <OrderItems items={o.items} currency={o.currency} className="mt-3" />
        <p className="mt-3 flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
          合计{" "}
          <span className="text-sm font-semibold whitespace-nowrap text-foreground tabular-nums">{money(o.total, o.currency)}</span>
        </p>
        {/* 物流：承运商与运单号一行，最新一条轨迹和它的时间一行 */}
        {(tracking?.carrier || tracking?.trackingNo || latest) && (
          <div className="mt-3 flex gap-2 text-xs leading-5 text-muted-foreground">
            <TruckIcon className="mt-[3px] size-3.5 shrink-0 text-(--semantic-color-dashboard-blue-text)" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              {(tracking?.carrier || tracking?.trackingNo) && (
                <MetaRow>
                  {tracking.carrier ? <MetaItem>{tracking.carrier}</MetaItem> : null}
                  {tracking.trackingNo ? <MetaItem className="tabular-nums [overflow-wrap:anywhere]">{tracking.trackingNo}</MetaItem> : null}
                </MetaRow>
              )}
              {latest && (
                <p className="[overflow-wrap:anywhere]">
                  <span className="text-foreground">{latest.text}</span> <span className="whitespace-nowrap tabular-nums">{inTz(latest.at, tz, "MM-dd HH:mm")}</span>
                </p>
              )}
            </div>
          </div>
        )}
        {/* 未结的售后单要人处理：警示色浅底，只有图标带警示色，文字用墨色；「处理」是这一块唯一的按钮 */}
        {openSales.length > 0 && (
          <div className="mt-3 flex flex-col gap-1.5">
            {openSales.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2 rounded-md bg-(--semantic-color-feedback-warning-soft) py-1.5 ps-2.5 pe-1.5">
                <p className="flex min-w-0 items-start gap-1.5 text-xs leading-5">
                  <TriangleAlertIcon className="mt-[3px] size-3.5 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden="true" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span title={a.platformStatus} className="font-medium">
                      {platformStatusText(c.shop.platform, a.platformStatus)}
                    </span>
                    {a.sellerDueAt ? <span className="block tabular-nums">卖家截止 {inTz(a.sellerDueAt, tz, "MM-dd HH:mm")}</span> : null}
                  </span>
                </p>
                <Button size="xs" variant="secondary" className={cn("shrink-0", TOUCH_Y)} onClick={() => open(a.kind === "return" ? "return-review" : "cancel-request", { afterSale: a.id })}>
                  处理
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      {/* 发卡、建工单常用，直接露出；开票与取消订单收进「更多」，取消仍要在对话框里确认。一张订单里只有排第一的动作有底色，其余只有图标和字 */}
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3 pointer-coarse:gap-y-4">
        {sendable && (
          <Button size="xs" variant="secondary" className={TOUCH_Y} disabled={send.isPending} onClick={() => send.mutate({ type: "order_card", orderId: o.externalOrderId }, { onSuccess: () => toast.success("已发订单卡") })}>
            <LayoutGridIcon />
            发订单卡
          </Button>
        )}
        {sendable && (tracking || !PRE_SHIP.has(o.status)) && o.statusGroup !== "cancelled" && (
          <Button
            size="xs"
            variant="ghost"
            className={TOUCH_Y}
            disabled={send.isPending}
            onClick={() => send.mutate({ type: "logistics_card", orderId: o.externalOrderId, ...(tracking?.packageId ? { packageId: tracking.packageId } : {}) }, { onSuccess: () => toast.success("已发物流卡") })}
          >
            <TruckIcon />
            发物流卡
          </Button>
        )}
        <Button size="xs" variant={sendable ? "ghost" : "secondary"} className={TOUCH_Y} onClick={() => open("ticket", { order: o.id })}>
          <ClipboardListIcon />
          建工单
        </Button>
        {canHandle && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-xs" variant="ghost" className={cn("ms-auto -me-1.5", TOUCH_ICON)} aria-label={`订单 ${o.externalOrderId} 的更多操作`}>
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
        )}
      </div>
    </>
  );
}

function HistoryTab({ d }: { d: ConversationDetail }) {
  const me = useMe();
  const tz = me.data?.active.timezone ?? "Asia/Kuala_Lumpur";
  if (d.history.length === 0)
    return (
      <div className={cn(PANEL_CARD, "px-4")}>
        <EmptyState icon={HistoryIcon} title="没有历史会话段" />
      </div>
    );
  return (
    <ul className={cn(PANEL_CARD, "px-4")}>
      {d.history.map((h) => {
        const look = STAGE_LOOK[h.stage];
        return (
          <li key={h.id} className={cn("flex gap-3 py-3 text-sm", ROW_SPLIT)}>
            <span className={cn("grid size-8 shrink-0 place-items-center rounded-md", look.tile)}>
              <look.icon className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                <span className="flex items-center gap-2 leading-5 font-medium">
                  {STAGE_LABEL[h.stage]}
                  {!h.endedAt && <Tag tone="blue">进行中</Tag>}
                </span>
                <span className="text-xs leading-5 text-muted-foreground tabular-nums">
                  {inTz(h.startedAt, tz, "MM-dd HH:mm")}
                  {h.endedAt ? ` – ${inTz(h.endedAt, tz, "MM-dd HH:mm")}` : " 起"}
                </span>
              </p>
              <MetaRow className="mt-1">
                {h.endedAt ? <MetaItem>{END_LABEL[h.endReason ?? ""] ?? "已结束"}</MetaItem> : null}
                <MetaItem className="tabular-nums">{h.messages} 条消息</MetaItem>
                {h.claimedBy ? <MetaItem className="[overflow-wrap:anywhere]">{h.claimedBy} 接待</MetaItem> : null}
              </MetaRow>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

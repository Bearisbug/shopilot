"use client";

import { useRef, useState } from "react";
import { ActionButton, ButtonGroup, FilterField, IconButton, SideTabsList, SideTabsTrigger, TextLink } from "@/components/ds/controls";
import { Bone, Card, Notice, PersonAvatar, ProductImage, StepTrack, VDivider } from "@/components/ds/display";
import { Ms } from "@/components/ds/icons";
import { takeOff } from "@/components/ds/magic-move";
import { Menu, MenuContent, MenuItem, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "@/components/ds/menu";
import { SlideButton } from "@/components/ds/slide-button";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { type Conv, PRODUCTS } from "./demo-data";
import { ORDER_ACTIONS, type Order, type Ticket, TICKET_TYPES } from "./mock";
import { sceneView } from "./scenes";
import { cancelOrder, createTicket, invoice, navigate, type Scene, send, showTicket } from "./store";

const canSend = (c: Conv) => (c.state === "queue" || c.state === "mine") && !c.blocked;

function OrderDetail({ order, onInvoice }: { order: Order; onInvoice: () => void }) {
  return (
    <>
      <ActionButton size="l" icon="receipt_long" className="mt-4 w-full" onClick={onInvoice}>
        开 Invoice / Receipt
      </ActionButton>

      <Separator className="my-4" />

      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-xl font-medium tabular-nums max-xl:text-lg">{order.number}</span>
        <span className="text-base">{order.invoice}</span>
      </div>
      <div className="mt-3 flex gap-3">
        <ProductImage src={order.item.image} className="size-18" />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-4 text-xs">
            {order.item.title}
          </p>
          <p className="t-body mt-1 truncate font-semibold">
            <span>{order.item.variant}</span> · ×{order.item.qty} · <span className="tabular-nums">{order.item.price}</span>
          </p>
        </div>
      </div>
      <p className="mt-4 text-sm">
        合计 <span className="text-(--ui-success) tabular-nums">{order.total}</span> · {order.status} · {order.placed} · {order.shipBy}
        <br />
        {order.carrier} · <span className="tabular-nums">{order.tracking}</span>
      </p>
      <p className="mt-4 flex gap-1.5 text-xs">
        <Ms name="delivery_truck_speed" className="size-4" />
        <span>
          <span lang="en">{order.latest}</span> · <span className="tabular-nums">{order.latestAt}</span>
        </span>
      </p>
    </>
  );
}

function BuyerAndOrder({ conv, tickets }: { conv: Conv; tickets: Ticket[] }) {
  const buyer = conv.profile;
  const { order, stage } = buyer;
  const act = (label: (typeof ORDER_ACTIONS)[number], o: Order) => {
    if (label === "开票") invoice(conv.id);
    else send(conv.id, [{ kind: "card", image: o.item.image, ...(label === "发订单卡" ? { title: `订单 ${o.number}`, note: `${o.total} · ${o.status}` } : { title: `物流 ${o.number}`, note: `${o.carrier} · ${o.tracking}` }) }]);
  };
  return (
    <div className="flex flex-col pb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PersonAvatar name={conv.buyer} size="xl" />
        <ButtonGroup size="m">
          <Menu>
            <MenuTrigger asChild>
              <IconButton variant="outline" icon="pending" label="更多操作" />
            </MenuTrigger>
            <MenuContent>
              {ORDER_ACTIONS.map((label) =>
                label === "建工单" ? (
                  <MenuSub key={label}>
                    <MenuSubTrigger>{label}</MenuSubTrigger>
                    <MenuSubContent>
                      {TICKET_TYPES.map((type) => (
                        <MenuItem key={type} onSelect={() => createTicket(conv.id, type)}>
                          {type}
                        </MenuItem>
                      ))}
                    </MenuSubContent>
                  </MenuSub>
                ) : (
                  <MenuItem key={label} disabled={!order || (label !== "开票" && !canSend(conv))} onSelect={() => order && act(label, order)}>
                    {label}
                  </MenuItem>
                ),
              )}
            </MenuContent>
          </Menu>
          {order && (
            <>
              <VDivider />
              <ActionButton tone="destructive" icon="close" onClick={() => cancelOrder(conv.id)}>
                取消订单（买家要求）
              </ActionButton>
            </>
          )}
        </ButtonGroup>
      </div>

      <h2 className="mt-4 text-sm font-medium wrap-anywhere">{conv.buyer}</h2>
      <p className="mt-0.5 text-xs">
        {buyer.nicknameSource} · 买家 ID <span className="tabular-nums">{buyer.buyerId}</span>
      </p>
      <Notice className="mt-3">{buyer.maskNote}</Notice>
      <p className="mt-3 text-xs">{buyer.history}</p>

      <div className="mt-6 flex items-baseline justify-between gap-3">
        <h2 className="t-heading shrink-0">本段阶段</h2>
        <span className="text-right text-sm">{stage.override}</span>
      </div>
      <div className="mt-4">
        <StepTrack steps={stage.steps} current={stage.current} />
      </div>
      <p className="mt-3 text-xs">{stage.auto}</p>

      <Card className="mt-5">
        <section aria-labelledby="ui-test-tickets">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="ui-test-tickets" className="t-heading shrink-0">
              工单
            </h2>
            <TextLink size="l" onClick={() => navigate("tickets")}>
              全部工单
            </TextLink>
          </div>
          {tickets.length === 0 && <p className="mt-2 text-xs">这个会话没有未结工单。</p>}
          {tickets.map((t) => (
            <p key={t.id} className="mt-2 flex items-baseline justify-between gap-3 text-xs">
              <TextLink size="s" onClick={() => showTicket(t.id)}>
                {t.id} · {t.type}
              </TextLink>
              <span>
                {t.state} · {t.deadline[0]}
              </span>
            </p>
          ))}
        </section>

        <Separator className="my-4" />

        <section aria-labelledby="ui-test-order">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="ui-test-order" className="t-heading shrink-0">
              订单
            </h2>
            {order && <span className="text-right text-base tabular-nums">{order.synced}</span>}
          </div>
          {order ? <OrderDetail order={order} onInvoice={() => invoice(conv.id)} /> : <p className="mt-2 text-xs">近 180 天没有订单。</p>}
        </section>
      </Card>
    </div>
  );
}

/** 演示商品没有真的链接，去平台上搜这个名字 */
const onPlatform = (c: Conv, title: string) => (c.platform === "shopee" ? "https://shopee.com.my/search?keyword=" : "https://www.tiktok.com/search?q=") + encodeURIComponent(title);

/** 店铺商品：滑动胶囊把商品卡发给买家，商品图飞进会话里 */
function Products({ conv }: { conv: Conv }) {
  const [query, setQuery] = useState("");
  const images = useRef<Record<string, HTMLElement | null>>({});
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = PRODUCTS.filter((p) => words.every((w) => `${p.title} ${p.sku}`.toLowerCase().includes(w)));
  const sendCard = (p: (typeof PRODUCTS)[number]) => {
    const [id] = send(conv.id, [{ kind: "card", image: p.image, title: p.title, note: p.price }]);
    takeOff(id, images.current[p.id]);
  };
  return (
    <>
      <FilterField label="搜索本店商品" placeholder="搜索商品名称、SKU" value={query} onChange={(e) => setQuery(e.target.value)} />
      {found.length === 0 && <EmptyState className="mt-5" icon={<Ms name="storefront" className="size-6" />} title={`没有匹配「${query.trim()}」的商品`} text="可以按商品名称或 SKU 搜索，多个词用空格分开。" />}
      <ul className="mt-5 pb-4">
        {found.map((p) => (
          <li key={p.id} className="border-b py-5 first:pt-0 last:border-0">
            <div className="flex gap-2">
              <ProductImage ref={(el) => void (images.current[p.id] = el)} src={p.image} className="size-18" />
              <div className="t-body min-w-0 flex-1 self-center font-medium">
                <div className="flex items-center gap-3">
                  <p className="min-w-0 flex-1 truncate">{p.title}</p>
                  <a href={onPlatform(conv, p.title)} target="_blank" rel="noreferrer" aria-label={`在平台查看 ${p.title}`} className="state-layer focus-ring -m-1 rounded-md p-1">
                    <Ms name="open_in_new" className="size-6" />
                  </a>
                </div>
                <p className="truncate tabular-nums">
                  {p.price} · {p.stock ? `库存 ${p.stock}` : "缺货"}
                </p>
                <p className="mt-0.5 truncate tabular-nums">SKU {p.sku}</p>
              </div>
            </div>
            <SlideButton key={conv.id} className="mt-3.5" done="已发送" disabled={!p.stock || !canSend(conv)} onComplete={() => sendCard(p)}>
              {!canSend(conv) ? "这个会话现在不能发送" : p.stock ? `滑动以发送商品卡给 ${conv.buyer}` : "缺货，不能发送"}
            </SlideButton>
          </li>
        ))}
      </ul>
    </>
  );
}

const HISTORY_SHOWN = 12;
const HANDLERS = ["Jc", "lsh", "AI"];
/** 演示的历史段：从 12-07 往前排，每段隔一到四天 */
function segments(count: number, open: boolean) {
  const stamp = (t: number) => new Date(t).toISOString().slice(5, 16).replace("T", " ");
  let start = Date.UTC(2026, 11, 7, 15, 18);
  return Array.from({ length: count }, (_, i) => {
    const from = start;
    start -= ((1 + (i % 4)) * 24 * 60 + ((i * 97) % 380) - 190) * 60_000;
    const live = open && i === 0;
    return { live, messages: 4 + ((i * 7 + 14) % 23), by: HANDLERS[i % HANDLERS.length], span: live ? `${stamp(from)} 起` : `${stamp(from)} → ${stamp(from + (40 + ((i * 53) % 260)) * 60_000)}` };
  });
}

function History({ conv }: { conv: Conv }) {
  const { historyCount: total, stage } = conv.profile;
  if (!total) return <EmptyState icon={<Ms name="history" className="size-6" />} title="没有历史会话" text="这是买家第一次联系店铺。" />;
  return (
    <>
      <ul>
        {segments(Math.min(total, HISTORY_SHOWN), conv.state !== "done").map((s, i) => (
          <li key={i} className="border-b py-5 first:pt-0 last:border-0">
            <h2 className="text-xl/7 font-medium">{i === 0 ? stage.steps[stage.current] : stage.steps[3 - (i % 3)]}</h2>
            <p className="mt-1.5 text-sm font-medium tabular-nums">
              {s.live ? "进行中" : "已结束"} · {s.messages} 条消息 · {s.by} 接待
            </p>
            <p className="mt-0.5 text-xs tabular-nums">{s.span}</p>
          </li>
        ))}
      </ul>
      {total > HISTORY_SHOWN && <p className="border-t py-3 text-center text-xs text-muted-foreground">共 {total} 段，这里列最近 {HISTORY_SHOWN} 段</p>}
    </>
  );
}

const LOADING = (
  <div className="flex flex-col gap-4 p-4">
    <Bone className="size-18 rounded-lg" />
    <Bone className="h-4 w-32" />
    <Bone className="h-6" />
    <Bone className="h-10" />
    <Bone className="h-96 rounded-3xl" />
  </div>
);

export function BuyerPanel({ conv, tickets, scene }: { conv: Conv | null; tickets: Ticket[]; scene: Scene }) {
  const view = sceneView(conv || scene !== "normal" ? scene : "empty", { icon: "receipt_long", empty: "没有买家信息", text: "打开一个会话后，这里显示买家和订单。", loading: LOADING });
  if (view || !conv) return <section aria-label="买家信息" className="min-h-0 max-xl:hidden">{view}</section>;
  return (
    <Tabs defaultValue="buyer" orientation="vertical" className="min-h-0 gap-0 max-xl:hidden">
      <SideTabsList aria-label="右栏内容">
        {(
          [
            ["buyer", "买家与订单"],
            ["products", "商品"],
            ["history", `历史会话 (${conv.profile.historyCount})`],
          ] as const
        ).map(([value, label]) => (
          <SideTabsTrigger key={value} value={value}>
            {label}
          </SideTabsTrigger>
        ))}
      </SideTabsList>
      {/* 左边让出 16，阶段条第一个点的光圈、商品图的投影不被裁掉 */}
      <TabsContent value="buyer" className="scroll-y -ml-4 min-h-0 p-4">
        <BuyerAndOrder conv={conv} tickets={tickets} />
      </TabsContent>
      <TabsContent value="products" className="scroll-y -ml-4 min-h-0 p-4">
        <Products conv={conv} />
      </TabsContent>
      <TabsContent value="history" className="scroll-y -ml-4 min-h-0 p-4">
        <History conv={conv} />
      </TabsContent>
    </Tabs>
  );
}

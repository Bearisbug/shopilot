"use client";

/* eslint-disable @next/next/no-img-element -- 占位图是内联 SVG，不走图片优化 */
import { Avatar, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { Ms } from "./icons";
import type { BuyerProfile } from "./mock";

/** 阶段条：圆点之间等分，已过的段实线、未到的段点线；文字对准各自的圆点，两端贴边 */
function StageTrack({ steps, current }: { steps: string[]; current: number }) {
  const last = steps.length - 1;
  return (
    <div className="[--dot:0.75rem]">
      <div aria-hidden="true" className="flex items-center">
        {steps.map((s, i) => (
          <span key={s} className={cn("flex items-center", i > 0 && "flex-1")}>
            {i > 0 && <span className={cn("flex-1 border-t-2 border-foreground", i > current && "border-dotted")} />}
            <span className={cn("size-(--dot) shrink-0 rounded-full border-2 border-foreground", i <= current ? "bg-foreground" : "bg-background")} />
          </span>
        ))}
      </div>
      <ol className="relative mt-2 h-4 text-xs font-semibold">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            style={{ left: `calc(var(--dot) / 2 + ${i} * (100% - var(--dot)) / ${last})` }}
            className={cn("absolute top-0 -translate-x-1/2 whitespace-nowrap", i === 0 && "translate-x-[calc(var(--dot)/-2)]", i === last && "-translate-x-[calc(100%-var(--dot)/2)]")}
          >
            {s}
          </li>
        ))}
      </ol>
    </div>
  );
}

function BuyerAndOrder({ buyer }: { buyer: BuyerProfile }) {
  const { order, stage } = buyer;
  return (
    <div className="flex flex-col pb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Avatar className="size-18 rounded-2xl after:rounded-2xl">
          <AvatarImage src={buyer.avatar} alt="" className="rounded-2xl" />
        </Avatar>
        <div className="flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="更多操作" className="rounded-full border border-foreground">
                <Ms name="pending" className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>更多操作</TooltipContent>
          </Tooltip>
          <Separator orientation="vertical" className="data-[orientation=vertical]:h-3.5 data-[orientation=vertical]:self-center" />
          <Button className="h-9 rounded-lg bg-destructive px-3 text-white">
            <Ms name="close" className="size-4.5" />
            取消订单（买家要求）
          </Button>
        </div>
      </div>

      <h2 className="mt-4 text-sm font-medium">{buyer.name}</h2>
      <p className="mt-0.5 text-xs">
        {buyer.nicknameSource} · 买家 ID <span className="tabular-nums">{buyer.buyerId}</span>
      </p>
      <p className="mt-3 rounded-md border border-(--ui-notice-border) bg-(--ui-notice) px-2 py-1.5 text-xs">{buyer.maskNote}</p>
      <p className="mt-3 text-xs">{buyer.history}</p>

      <div className="mt-6 flex items-baseline justify-between gap-3">
        <h2 className="t-heading shrink-0">本段阶段</h2>
        <span className="text-right text-sm">{stage.override}</span>
      </div>
      <div className="mt-4">
        <StageTrack steps={stage.steps} current={stage.current} />
      </div>
      <p className="mt-3 text-xs">{stage.auto}</p>

      <div className="mt-5 rounded-3xl bg-card p-6">
        <section aria-labelledby="ui-test-tickets">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="ui-test-tickets" className="t-heading shrink-0">
              工单
            </h2>
            <Button variant="link" className="-mr-2 px-2! py-0.5 text-base font-medium hover:no-underline">
              全部工单
            </Button>
          </div>
          <p className="mt-2 text-xs">{buyer.openTickets === 0 ? "这个会话没有未结工单。" : `${buyer.openTickets} 张未结工单`}</p>
        </section>

        <Separator className="my-4" />

        <section aria-labelledby="ui-test-order">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="ui-test-order" className="t-heading shrink-0">
              订单
            </h2>
            <span className="text-right text-base tabular-nums">{order.synced}</span>
          </div>
          <Button size="lg" className="mt-4 h-11 w-full rounded-xl text-base">
            <Ms name="receipt_long" />
            开 Invoice / Receipt
          </Button>

          <Separator className="my-4" />

          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="text-xl font-medium tabular-nums max-xl:text-lg">{order.number}</span>
            <span className="text-base">{order.invoice}</span>
          </div>
          <div className="mt-3 flex gap-3">
            <img src={order.item.image} alt="" className="size-18 shrink-0 rounded-xl object-cover" />
            <div className="min-w-0 flex-1">
              <p lang="th" className="line-clamp-4 text-xs">
                {order.item.title}
              </p>
              <p className="t-body mt-1 truncate font-semibold">
                <span lang="th">{order.item.variant}</span> · ×{order.item.qty} · <span className="tabular-nums">{order.item.price}</span>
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
        </section>
      </div>
    </div>
  );
}

export function BuyerPanel({ buyer }: { buyer: BuyerProfile }) {
  return (
    <Tabs defaultValue="buyer" orientation="vertical" className="min-h-0 gap-0 max-lg:hidden">
      <TabsList variant="line" aria-label="右栏内容" className="h-full! w-14 shrink-0 justify-end gap-4 rounded-none p-0 pb-4">
        {(
          [
            ["buyer", "买家与订单"],
            ["products", "商品"],
            ["history", `历史会话（${buyer.historyCount}）`],
          ] as const
        ).map(([value, label]) => (
          <TabsTrigger key={value} value={value} className="h-auto! flex-none justify-center! border-0 px-0 py-1.5 text-xs font-normal [writing-mode:vertical-rl] before:hidden data-[state=active]:font-medium">
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="buyer" className="scroll-y min-h-0 py-4 pr-4">
        <BuyerAndOrder buyer={buyer} />
      </TabsContent>
      <TabsContent value="products" className="scroll-y min-h-0 py-4 pr-4">
        <EmptyState icon={<Ms name="inventory_2" className="size-6" />} title="还没有推荐商品" text="买家问到商品时，这里列出店铺里相关的商品，点一下就能发卡片。" />
      </TabsContent>
      <TabsContent value="history" className="scroll-y min-h-0 py-4 pr-4">
        <EmptyState icon={<Ms name="history" className="size-6" />} title={`这位买家有 ${buyer.historyCount} 段历史会话`} text="测试站只做了当前会话，历史会话没有接数据。" />
      </TabsContent>
    </Tabs>
  );
}

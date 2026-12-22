"use client";

/* eslint-disable @next/next/no-img-element -- 占位图是内联 SVG，不走图片优化 */
import { ActionButton, ButtonGroup, IconButton, SideTabsList, SideTabsTrigger, TextLink } from "@/components/ds/controls";
import { Card, Notice, PersonAvatar, StepTrack, VDivider } from "@/components/ds/display";
import { Ms } from "@/components/ds/icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ds/menu";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { ORDER_ACTIONS, type BuyerProfile } from "./mock";

function BuyerAndOrder({ buyer }: { buyer: BuyerProfile }) {
  const { order, stage } = buyer;
  return (
    <div className="flex flex-col pb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PersonAvatar name={buyer.name} src={buyer.avatar} size="xl" />
        <ButtonGroup size="m">
          <Menu>
            <MenuTrigger asChild>
              <IconButton variant="outline" icon="pending" label="更多操作" />
            </MenuTrigger>
            <MenuContent>
              {ORDER_ACTIONS.map((label) => (
                <MenuItem key={label}>{label}</MenuItem>
              ))}
            </MenuContent>
          </Menu>
          <VDivider />
          <ActionButton tone="destructive" icon="close">
            取消订单（买家要求）
          </ActionButton>
        </ButtonGroup>
      </div>

      <h2 className="mt-4 text-sm font-medium">{buyer.name}</h2>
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
            <TextLink size="l">全部工单</TextLink>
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
          <ActionButton size="l" icon="receipt_long" className="mt-4 w-full">
            开 Invoice / Receipt
          </ActionButton>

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
      </Card>
    </div>
  );
}

export function BuyerPanel({ buyer }: { buyer: BuyerProfile }) {
  return (
    <Tabs defaultValue="buyer" orientation="vertical" className="min-h-0 gap-0 max-lg:hidden">
      <SideTabsList aria-label="右栏内容">
        {(
          [
            ["buyer", "买家与订单"],
            ["products", "商品"],
            ["history", `历史会话（${buyer.historyCount}）`],
          ] as const
        ).map(([value, label]) => (
          <SideTabsTrigger key={value} value={value}>
            {label}
          </SideTabsTrigger>
        ))}
      </SideTabsList>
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

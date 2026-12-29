"use client";

import { useState } from "react";
import { ActionButton, LineTabsTrigger, TextLink } from "@/components/ds/controls";
import { BarList, BlockTitle, CellPair, DataTable, ProgressBar, StatCell, TableCard, TableList } from "@/components/ds/data";
import { Notice, Tag } from "@/components/ds/display";
import { BrandIcon, type BrandMark } from "@/components/ds/icons";
import { Tabs, TabsContent, TabsList } from "@/components/ui/tabs";
import { AI, HANDOFF, KPI_COLUMNS, LEADS, QUALITY, SHOPEE_KPIS, SHOPS, SYNC_NOTE, TIKTOK_COLUMNS, TIKTOK_KPIS, TODOS, USAGE, VOC_ITEMS, VOC_MOVES } from "./dashboard-global-data";
import type { Platform } from "./mock";

export const GLOBAL_NOTE = "12 月 7 日 星期一 · 管理员 · 全部 11 家店 · 15:07 更新";

const num = (n: number) => n.toLocaleString("en-US");
/** 名字长，窄屏放不下时折行 */
const Wrap = ({ children }: { children: string }) => <span className="block py-2 pr-4 whitespace-normal">{children}</span>;
const muted = (text: string) => <span className="text-muted-foreground">{text}</span>;

/** 一组数据格，两列，中间和各行之间 1px 线；左边第一列和标题对齐 */
function Stats({ items }: { items: readonly { label: string; value: string; note: string }[] }) {
  return (
    <div className="grid grid-cols-2 border-t">
      {items.map((s) => (
        <StatCell key={s.label} {...s} className="border-b odd:border-r odd:pl-8" />
      ))}
    </div>
  );
}

/** 「全局」：待办、AI 成效、组长考核、店铺接待、店铺表现、质检和买家之声，从上往下一段一段排 */
export function GlobalBoard({ brands }: { brands: Record<Platform, BrandMark> }) {
  return (
    <>
      <section aria-label="待办" className="border-b">
        <BlockTitle title="待办" className="px-8 py-4" />
        <div className="grid grid-cols-2 border-t xl:grid-cols-4">
          {TODOS.map((t) => (
            <StatCell key={t.label} {...t} className="border-border max-xl:odd:pl-8 max-xl:odd:border-r max-xl:nth-[-n+2]:border-b xl:first:pl-8 xl:not-last:border-r" />
          ))}
        </div>
      </section>

      <div className="grid border-b *:min-w-0 xl:grid-cols-2">
        <section aria-label="AI 成效" className="flex flex-col max-xl:border-b xl:border-r">
          <BlockTitle title="AI 成效" note="本月 1 日到现在" className="px-8 py-4" />
          <Stats items={AI} />
          <div className="mt-auto pt-4 pr-4 pb-4 pl-8 max-xl:pr-8">
            <BlockTitle title="AI 用量" note={`已用 ${num(USAGE.used)} / ${num(USAGE.total)} 次，还剩 ${num(USAGE.total - USAGE.used)} 次`} action={<TextLink size="s">用量与套餐</TextLink>} />
            <ProgressBar used={USAGE.used / USAGE.total} tone="active" className="mt-3" />
            <p className="mt-3 text-xs/4.5">
              近 7 天平均每天 {USAGE.perDay} 次，照这样还能用约 {Math.floor((USAGE.total - USAGE.used) / USAGE.perDay)} 天；本期到 {USAGE.end}，还有 {USAGE.left} 天。AI 每写一次回复算 1 次，自动发送、辅助草稿、影子回复都算；总数是套餐额度加加购。
            </p>
          </div>
        </section>
        <section aria-label="AI 为什么转人工" className="grid py-4 pr-8 pl-4 max-xl:pl-8">
          <div className="flex flex-col rounded-[2rem] bg-card p-6">
            <BlockTitle title="AI 为什么转人工" note="本月转人工最多的五个原因" />
            <BarList unit="段" items={HANDOFF.map((h) => ({ ...h, action: h.action && <TextLink size="s">{h.action}</TextLink> }))} className="mt-6 flex-1" />
          </div>
        </section>
      </div>

      <TableList
        title="组长考核"
        note="本月各组长负责店铺的 AI 独立解决率"
        aside={
          <ActionButton round size="s">
            考核目标线
          </ActionButton>
        }
        columns={[{ name: "组长", width: "34%" }, { name: "本月实际", width: "24%" }, { name: "目标线", width: "24%" }, { name: "结果", end: true }]}
        rows={LEADS.map((l) => [<CellPair key="name" value={l.name} note={l.platform} />, <CellPair key="actual" value={l.actual} note={`样本 ${l.sample}`} />, "未设目标", "未设目标"])}
        notes={["负责店铺里已结束的 AI 接待会话中，全程没有人工参与就结束的占比，两个平台分开算，样本满 10 才判定。目标线由管理员设。"]}
        className="border-b"
      />

      <div className="flex flex-col gap-4 border-b px-8 py-4">
        <TableCard
          title="店铺接待"
          note="今天 0 点到现在，全部 11 家店"
          aside="更新于：12-07 15:07"
          notice={<Notice>{SYNC_NOTE}</Notice>}
          columns={[{ name: "店铺", width: "28%" }, { name: "会话段" }, { name: "等待回复" }, { name: "AI 独立解决" }, { name: "转人工" }, { name: "人工首响平均", width: "12%" }, { name: "12 小时回复率", width: "12%" }, { name: "平台回复率", end: true }]}
          rows={SHOPS.map((s) => [
            <div key="shop" className="flex items-center gap-2 pr-4">
              <BrandIcon mark={brands[s.platform]} duotone className="size-8" />
              <div className="min-w-0">
                <CellPair
                  value={
                    <span className="flex items-center gap-1.5">
                      <span className="truncate">{s.name}</span>
                      {s.failed && (
                        <Tag tone="overdue" size="s">
                          同步失败
                        </Tag>
                      )}
                    </span>
                  }
                  note={s.market}
                />
              </div>
            </div>,
            s.segments,
            0,
            0,
            s.handed,
            s.reply ?? "/",
            <CellPair key="12h" value={s.segments < 10 ? muted("数据不足") : "100%"} note={`样本 ${s.segments}`} />,
            <CellPair key="rate" value={s.rate ?? "/"} note={s.goal} />,
          ])}
          notes={["人工首响平均写斜杠，表示今天还没有人工首响；12 小时回复率的样本满 10 才计算，不满时写「数据不足」。", "平台回复率由平台计算：Shopee 是当期值，TikTok 是近 7 天。"]}
        />
        <ShopPerformance />
      </div>

      <div className="grid flex-1 *:min-w-0 lg:grid-cols-2">
        <section aria-label="质检" className="max-lg:border-b lg:border-r">
          <BlockTitle
            title="质检"
            note="11-30 至 12-06 抽的样本"
            action={
              <ActionButton round size="s">
                去质检
              </ActionButton>
            }
            className="py-4 pr-4 pl-8 max-lg:pr-8"
          />
          <Stats items={QUALITY} />
          <BlockTitle title="答错的该谁改" note="这一周还没有确认答错的。" className="px-8 pt-4" />
          <p className="px-8 pt-3 pb-4 text-xs/4.5">答对率取近 4 周随机抽样，重点抽查的不算；样本不足 10 时写答对数和总数。</p>
        </section>
        <section aria-label="买家之声这周的变化">
          <BlockTitle
            title="买家之声这周的变化"
            note="11-30 至 12-06 这周，每周一判定上一周 · 待认领 2 件 · 未关闭 2 件"
            action={
              <ActionButton round size="s">
                去买家之声
              </ActionButton>
            }
            className="py-4 pr-8 pl-4 max-lg:pl-8"
          />
          <div className="border-t">
            <DataTable
              label="最该处理的事"
              edge={VOC_EDGE}
              columns={[{ name: "最该处理的事", width: "46%" }, { name: "交给", width: "14%" }, { name: "状态" }, { name: "去跟进", end: true, width: "22%", head: <TextLink size="s">去跟进</TextLink> }]}
              rows={VOC_ITEMS.map((v) => [
                <Wrap key="title">{v.title}</Wrap>,
                v.team,
                <Tag key="state" size="s">
                  {v.state}
                </Tag>,
                <TextLink key="go" size="s" aria-label={`去看 ${v.title}`}>
                  去看
                </TextLink>,
              ])}
            />
          </div>
          <div className="border-t">
            <DataTable label="问题结构变化最大的两类" edge={VOC_EDGE} columns={[{ name: "问题结构变化最大的两类", width: "46%" }, { name: "前 4 周平均" }, { name: "这周", end: true }]} rows={VOC_MOVES.map(([title, before, now]) => [<Wrap key="title">{title}</Wrap>, before, now])} />
          </div>
          <StatCell label="「其他」占比" value="17%" note="前 4 周平均 22%" className="border-t max-lg:pl-8" />
        </section>
      </div>
    </>
  );
}

const VOC_EDGE = "first:pl-4 last:pr-8 max-lg:first:pl-8";

/** 店铺表现：两个平台的指标不一样，用页签切 */
function ShopPerformance() {
  const [platform, setPlatform] = useState("shopee");
  const shopee = platform === "shopee";
  const columns = shopee ? KPI_COLUMNS : TIKTOK_COLUMNS;
  return (
    <Tabs value={platform} onValueChange={setPlatform}>
      <TabsContent value={platform} tabIndex={-1}>
        <TableCard
          title="店铺表现"
          note={shopee ? "没有低于平台目标的项" : "近 7 天，每小时刷新"}
          aside={
            <TabsList variant="line" aria-label="平台" className="gap-4 px-0">
              <LineTabsTrigger value="shopee">Shopee</LineTabsTrigger>
              <LineTabsTrigger value="tiktok">TikTok Shop</LineTabsTrigger>
            </TabsList>
          }
          columns={[{ name: "店铺", width: "28%" }, ...columns.map((name, i) => ({ name, end: i === columns.length - 1 }))]}
          rows={shopee ? SHOPEE_KPIS.map(([shop, ...cells]) => [shop, ...cells.map(([value, goal], i) => <CellPair key={i} value={value} note={goal && `目标 ${goal}`} />)]) : TIKTOK_KPIS}
          notes={
            shopee
              ? ["取自 Shopee 账户健康的当期值，与平台回复率同一次同步；目标由平台按店给出。严重违规商品是禁售、仿冒侵权、垃圾商品的件数。"]
              : ["回复率是 24 小时内首次响应的会话占比。转化率是平台算的潜在买家里成交的占比；客服成交是买家在客服回复后 7 天内下单的成交额。"]
          }
        />
      </TabsContent>
    </Tabs>
  );
}

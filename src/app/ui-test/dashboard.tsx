"use client";

import { useState } from "react";
import { Donut, SeriesChart } from "@/components/ds/chart";
import { SearchField } from "@/components/ds/controls";
import type { BrandMark } from "@/components/ds/icons";
import { BlockTitle, DataTable, Footnotes, ModulePage, StatCell, TableCard } from "@/components/ds/data";
import { DAILY, DAYS, DRAFTS, SEGMENTS, SHOPEE, STATS, TIKTOK, TOPIC_DAILY, TOPIC_DAYS, TOPIC_TOTAL, TOPICS } from "./dashboard-data";
import { GLOBAL_NOTE, GlobalBoard } from "./dashboard-global";
import { DATA_SCOPE, DataBar, DataBoard, dataNote } from "./dashboard-tab";
import { cn } from "@/lib/utils";
import type { Platform } from "./mock";
import { Bone, sceneView } from "./scenes";
import { useDemo } from "./store";

const LOADING = (
  <div className="grid gap-4 px-8 py-4 lg:grid-cols-2">
    <Bone className="h-124 rounded-[2rem]" />
    <Bone className="h-124 rounded-[2rem]" />
    <Bone className="h-100 rounded-[2rem]" />
    <Bone className="h-100 rounded-[2rem]" />
  </div>
);

const UPDATED = "更新于：12-07 15:07";

/** 看板：三个页签在底栏里切。左右对半分，格子之间只用 1px 线隔开；表格放白卡片里，图直接画在页面底上。整页一起滚 */
export function DashboardPage({ brands, view: tab, onSearch }: { brands: Record<Platform, BrandMark>; view: string; onSearch: (q: string) => void }) {
  const { scene } = useDemo();
  const [scope, setScope] = useState(DATA_SCOPE);
  const view = sceneView(scene, { icon: "insert_chart", empty: "还没有数据", text: "有会话之后，这里按天统计。", loading: LOADING });
  const filtered = tab === "数据" && !view;
  return (
    <ModulePage
      title="看板"
      note={tab === "全局" ? GLOBAL_NOTE : tab === "数据" ? dataNote(scope) : "11-01 至 12-07 · 全部 12 家店 · 平台口径与 Shopilot 口径分开显示"}
      tools={<SearchField label="搜索工单" placeholder="搜索买家、订单号、工单号、会话，回车查看结果" onSearch={(q) => q && onSearch(q)} className="w-full max-w-112 max-md:pb-4" />}
      bar={filtered && <DataBar scope={scope} onScopeChange={setScope} />}
    >
      <main key={tab} data-enter="page" className={cn("scroll-y flex min-h-0 flex-col", filtered && "pt-11")}>
        {view ? (
          <div className="flex-1">{view}</div>
        ) : tab === "全局" ? (
          <GlobalBoard brands={brands} />
        ) : tab === "数据" ? (
          <DataBoard brands={brands} scope={scope} onScopeChange={setScope} />
        ) : (
          <>
            <div className="grid border-b *:min-w-0 xl:grid-cols-2">
              <section aria-label="每日会话段去向" className="flex flex-col pt-4 pb-4 pl-8 max-xl:border-b xl:border-r">
                <BlockTitle title="每日会话段去向" note="按会话段开始的日期；依次按 AI 独立解决、转人工、Shopilot 回复、平台后台回复判定" />
                <p className="mt-4 text-4xl tabular-nums">{SEGMENTS.toLocaleString("en-US")}</p>
                <p className="t-body font-medium">会话段 · 日均 {Math.round(SEGMENTS / DAYS.length)}</p>
                <div className="mt-auto pt-11.5">
                  <SeriesChart type="bar" labels={DAYS} series={DAILY} unit=" 段" legend={false} label="每日会话段按去向堆叠" height={325} />
                </div>
              </section>
              <div className="grid *:min-w-0 md:grid-cols-[38.4%_1fr]">
                <section aria-label="关键指标" className="grid grid-cols-2 md:grid-cols-1 md:border-r">
                  {STATS.map((s) => (
                    <StatCell key={s.label} {...s} className="border-b max-xl:odd:pl-8 md:max-xl:pl-8 max-md:odd:border-r md:last:border-b-0" />
                  ))}
                </section>
                <section aria-label="辅助草稿处置" className="grid py-4 pr-8 pl-4 max-md:pl-8">
                  <div className="flex flex-col rounded-[2rem] bg-card p-6">
                    <BlockTitle title="辅助草稿处置" note={`${DRAFTS.total} 张辅助草稿，按生成日期统计`} />
                    <Donut items={DRAFTS.items} unit=" 张" legend="top" label="辅助草稿按处置结果的占比" className="mt-3" />
                    <Footnotes className="mt-auto pt-7">{DRAFTS.notes}</Footnotes>
                  </div>
                </section>
              </div>
            </div>

            <div className="grid border-b *:min-w-0 lg:grid-cols-2">
              <div className="py-4 pr-4 pl-8 max-lg:pr-8 max-lg:pb-0 lg:border-r">
                <TableCard
                  title="Shopee · 平台口径"
                  note="账户健康当期值，不随周期变化；目标由平台按店给出"
                  aside={UPDATED}
                  columns={[{ name: "店铺", width: "58.7%" }, { name: "回复率", width: "16.8%" }, { name: "目标", width: "11.5%" }, { name: "状态", end: true }]}
                  rows={SHOPEE.map(({ shop, rate, goal }) => [
                    shop,
                    rate === undefined ? "/" : `${rate}%`,
                    `≥ ${goal}%`,
                    rate === undefined ? "无数据" : <Status key="s" ok={rate >= goal} />,
                  ])}
                />
              </div>
              <div className="py-4 pr-8 pl-4 max-lg:pl-8">
                <TableCard
                  title="TikTok Shop · 平台口径"
                  note="回复率 = 12-01 至 12-07 内 24 小时首次响应的会话占比"
                  aside={UPDATED}
                  columns={[{ name: "店铺", width: "41.9%" }, { name: "回复率", width: "16.8%" }, { name: "响应", width: "16.8%" }, { name: "满意" }, { name: "会话", end: true }]}
                  rows={TIKTOK}
                />
              </div>
            </div>

            <div className="grid flex-1 *:min-w-0 lg:grid-cols-2">
              <section aria-label="问题与转人工原因" className="pt-4 lg:border-r">
                <BlockTitle title="问题与转人工原因" note={`近 7 天 ${TOPIC_TOTAL} 段转人工的 AI 接待段 · 按问题类别与转人工原因`} className="pr-4 pl-8" />
                <DataTable
                  label="问题与转人工原因"
                  edge="first:pl-8 last:pr-4 max-lg:last:pr-8"
                  columns={[{ name: "类别", width: "37.6%" }, { name: "会话段" }, { name: "占比", end: true }]}
                  rows={TOPICS.map((t) => [t.label, t.count, `${Math.round((t.count / TOPIC_TOTAL) * 100)}%`])}
                />
              </section>
              {/* 图的第一条横线和左边表头的线对齐 */}
              <section aria-label="每日转人工的问题类别" className="pt-29 pb-2 max-lg:border-t max-lg:pt-6">
                <SeriesChart type="bar" labels={TOPIC_DAYS} series={TOPIC_DAILY} unit=" 段" legend={false} label="近 7 天转人工的会话段按问题类别堆叠" height={330} />
              </section>
            </div>
          </>
        )}
      </main>
    </ModulePage>
  );
}

function Status({ ok }: { ok: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span aria-hidden="true" className={ok ? "size-1.5 rounded-full bg-(--ui-ok)" : "size-1.5 rounded-full bg-(--ui-overdue)"} />
      {ok ? "达标" : "未达标"}
    </span>
  );
}

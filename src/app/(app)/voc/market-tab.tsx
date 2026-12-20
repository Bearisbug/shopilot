"use client";

// 市场页签（PAGE-VOC，FLOW-VOC、REQ-OPS-002）：页首是样本说明，先看四个数（提到使用场景、售前段、满 7 天下单率、涨得快的场景），
// 再看类目 × 场景、售前顾虑、活动与咨询的突增，最后是按国家的比较。场景与顾虑来自概览里的 insights，没算出来时说明，不画成 0。
// 点市场名等于在顶上选这个市场；点场景或需求打开场景抽屉，点顾虑、突增进原文抽屉。
import { GlobeIcon, MapPinnedIcon, ShoppingBagIcon, TimerIcon, TrendingUpIcon } from "lucide-react";
import { useState } from "react";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_SCENES, VOC_SCENE_MIN, type VocInsightEvidence, type VocInsights, type VocSceneGroup, type VocSceneRow } from "@/contracts/voc-insights";
import { VOC_PRESALE_ORDER_DAYS, type VocMarketRow, type VocOverview, type VocQuery } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { ConcernPanel } from "./market-presale";
import { NeedsPanel } from "./market-needs";
import { ScenePanel, groupKey, groupName, pct, periodDates } from "./market-scenes";
import { ActivitySpikes } from "./market-spikes";
import { SceneSheet, type ScenePick } from "./scene-sheet";
import { CellLabel, Change, Clip, FigureStrip, NameButton, PanelHead, STACK, TopTags, VocEmpty, VocPanel } from "./voc-parts";
import { topCategories, type Evidence, type VocNames } from "./voc-lib";

type Props = {
  d: VocOverview;
  names: VocNames;
  query: VocQuery;
  onMarket: (code: string) => void;
  onEvidence: (e: Evidence & VocInsightEvidence) => void;
};

export function MarketTab({ d, names, query, onMarket, onEvidence }: Props) {
  const ins = d.insights;
  const single = ins?.groups.length === 1 && ins.totals.sceneSegments > 0;
  const [scene, setScene] = useState<ScenePick | null>(null);
  const onScene = (g: VocSceneGroup, r: VocSceneRow) => setScene({ group: groupKey(g), scene: r.scene });
  return (
    <div className="@container flex flex-col gap-4">
      <SampleNote d={d} />
      {ins ? (
        <>
          <Figures ins={ins} />
          <div className={cn("grid min-w-0 grid-cols-1 items-start gap-4", single && "@7xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]")}>
            <ScenePanel insights={ins} weeks={d.weeks} onScene={onScene} />
            {single && <NeedsPanel insights={ins} names={names} onScene={onScene} />}
          </div>
          <div className="grid grid-cols-1 items-start gap-4 @7xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <ConcernPanel insights={ins} onEvidence={onEvidence} />
            <div className="flex min-w-0 flex-col gap-4">
              {!single && <NeedsPanel insights={ins} names={names} onScene={onScene} />}
              <ActivitySpikes d={d} names={names} onEvidence={onEvidence} />
            </div>
          </div>
          <SceneSheet pick={scene} insights={ins} names={names} onClose={() => setScene(null)} onEvidence={onEvidence} />
        </>
      ) : (
        <>
          <VocPanel>
            <VocEmpty icon={MapPinnedIcon} title="使用场景和售前顾虑这次没有算出来" description="按国家的比较照常显示在下面。刷新页面再试一次。" />
          </VocPanel>
          <ActivitySpikes d={d} names={names} onEvidence={onEvidence} />
        </>
      )}
      <MarketTable d={d} names={names} query={query} onMarket={onMarket} />
    </div>
  );
}

/** 页首样本说明：统计时段对比前期、去重会话数，以及样本偏向哪些买家 */
function SampleNote({ d }: { d: VocOverview }) {
  const range = d.weeks.length > 0 ? periodDates(d.weeks) : null;
  return (
    <div className="grid gap-1 rounded-(--semantic-radius-lg) bg-(--semantic-color-surface-sunken) px-4 py-3 text-sm">
      <p className="font-medium tabular-nums [overflow-wrap:anywhere]">
        {range ? `本期（${range.current}）对比前期（${range.prior}），` : ""}去重会话 {num(d.totals.segments)} 段
      </p>
      <p className="text-pretty text-muted-foreground">样本是来问客服的买家，售前犹豫的、用出问题的多。场景只在买家自己说出来时才记，没说的不猜。</p>
    </div>
  );
}

function Figures({ ins }: { ins: VocInsights }) {
  const t = ins.totals;
  const rising = ins.groups.flatMap((g) => g.rows.filter((r) => r.rising).map((r) => `${groupName(g)} · ${VOC_SCENES[r.scene]}`));
  const rate = t.eligible > 0 ? t.converted / t.eligible : null;
  const prevRate = t.prevEligible ? (t.prevConverted ?? 0) / t.prevEligible : null;
  // 没有一个类目两期都够样本时，涨得快无从比较，写「—」而不是 0
  const comparable = ins.groups.some((g) => g.kind === "category" && g.total >= VOC_SCENE_MIN && g.prevState === "ok");
  return (
    <FigureStrip
      label="市场概览"
      compact
      items={[
        {
          label: "提到使用场景",
          value: `${num(t.sceneSegments)} 段`,
          note: t.segments ? `占全部 ${pct(t.sceneSegments / t.segments)}${t.prevSceneSegments ? ` · 上期 ${num(t.prevSceneSegments)} 段` : ""}` : "没有会话段",
          icon: MapPinnedIcon,
          hue: "pink",
        },
        {
          label: "售前咨询",
          value: `${num(t.presale)} 段`,
          note: !t.presale ? "没有售前咨询" : t.observing ? `${num(t.observing)} 段观察中` : `均已满 ${VOC_PRESALE_ORDER_DAYS} 天`,
          icon: ShoppingBagIcon,
          hue: "teal",
        },
        {
          label: `满 ${VOC_PRESALE_ORDER_DAYS} 天下单率`,
          value: rate === null ? "—" : pct(rate),
          note: rate === null
            ? t.presale ? "还在观察中" : "没有售前咨询"
            : `${num(t.converted)} / ${num(t.eligible)} 段${prevRate === null ? "" : ` · 上期 ${pct(prevRate)}`}`,
          icon: TimerIcon,
          hue: "purple",
        },
        {
          label: "涨得快的场景",
          value: comparable ? num(t.risingScenes) : "—",
          note: !comparable
            ? "缺少可比样本"
            : rising.length
              ? rising.slice(0, 3).join("、") + (rising.length > 3 ? ` 等 ${rising.length} 个` : "")
              : "暂无明显增长",
          icon: TrendingUpIcon,
          hue: "orange",
        },
      ]}
    />
  );
}

/** 市场行可能带上满 168 小时的口径（eligible、converted）；没带时下单率写「—」 */
function MarketRate({ m }: { m: VocMarketRow }) {
  if (m.presale === 0) return <span className="text-muted-foreground">—</span>;
  if (m.eligible === undefined || m.converted === undefined) return <span className="text-muted-foreground">—</span>;
  const observing = m.presale - m.eligible;
  return (
    <>
      {m.eligible === 0 ? <span className="text-muted-foreground">—</span> : pct(m.converted / m.eligible)}
      <span className="block text-xs text-muted-foreground">
        {m.eligible > 0 && `${num(m.converted)} / ${num(m.eligible)} 段`}
        {m.eligible > 0 && observing > 0 && "，"}
        {observing > 0 && `${num(observing)} 段观察中`}
      </span>
    </>
  );
}

function MarketTable({ d, names, query, onMarket }: Omit<Props, "onEvidence">) {
  const rows = d.markets.filter((m) => m.total > 0 || (m.prevTotal ?? 0) > 0).sort((a, b) => b.total - a.total);
  return (
    <VocPanel className="@container">
      <PanelHead
        icon={GlobeIcon}
        title="按国家比较"
        description={`下单率按已满 ${VOC_PRESALE_ORDER_DAYS} 天的售前咨询计算。点击市场名称可筛选。`}
      />
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
      ) : (
        <Table className={STACK.table}>
          <TableCaption className="sr-only">按国家比较的段数、环比、售前段与满 {VOC_PRESALE_ORDER_DAYS} 天下单比例</TableCaption>
          <TableHeader className={STACK.head}>
            <TableRow>
              <TableHead className="w-[24%] pl-0">市场</TableHead>
              <TableHead className="text-right">段数</TableHead>
              <TableHead className="text-right">环比</TableHead>
              <TableHead className="text-right">售前段</TableHead>
              <TableHead className="text-right">满 {VOC_PRESALE_ORDER_DAYS} 天下单</TableHead>
              <TableHead className="w-[36%] pr-0 pl-6">最多的三类问题</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className={STACK.body}>
            {rows.map((m) => {
              const top = topCategories(m.byCategory).map(([id, count]) => ({ name: names.category(id), count }));
              return (
                <TableRow key={m.market} className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-4")}>
                  <TableCell className="col-span-full pl-0 whitespace-normal @3xl:min-w-28">
                    {query.market === m.market ? <Clip text={m.label} className="font-medium" /> : <NameButton text={m.label} label={`只看「${m.label}」`} onClick={() => onMarket(m.market)} />}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    <CellLabel>段数</CellLabel>
                    {num(m.total)}
                  </TableCell>
                  <TableCell className="text-right">
                    <CellLabel>环比</CellLabel>
                    <Change total={m.total} prev={m.prevTotal} />
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums">
                    <CellLabel>售前段</CellLabel>
                    {num(m.presale)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <CellLabel>满 {VOC_PRESALE_ORDER_DAYS} 天下单</CellLabel>
                    <MarketRate m={m} />
                  </TableCell>
                  <TableCell className="col-span-full pr-0 whitespace-normal @3xl:min-w-48 @3xl:pl-6">
                    <CellLabel>最多的三类问题</CellLabel>
                    <div className="@max-3xl:mt-1">
                      <TopTags items={top} />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </VocPanel>
  );
}

"use client";

// 产品页签（PAGE-VOC，FLOW-VOC）：给产品团队看。样本说明 → 四张统计卡 → 产品问题预警（交给产品的突增，列表与详情三页共用）
// → 功能口碑、未满足的需求、竞品（API-VOC-020 的 AI 抽取数据，挂在预警后面）→ 按产品表：每个产品的问题段数、环比、有效订单、每千单与最多的三类问题；
// 认不出产品的段单列一行，表格下面按原因拆开（API-VOC-001）。顶上只看一个产品时，按产品表前先显示它的类别构成与逐周趋势。点产品名等于在顶上选这个产品。
// 管理员多一个「关联店铺 SKU」入口，去知识库产品页签把卖家 SKU 对应到产品（FLOW-PRODUCT-DICT S7）；是不是管理员由父级传进来。
import { BoxesIcon, LayersIcon, LightbulbIcon, PackageIcon, PackageSearchIcon, ScaleIcon, SirenIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { VOC_MIN_ORDERS, VOC_NO_PRODUCT, VOC_ORDER_LOOKBACK_DAYS, type VocOverview, type VocProductRow, type VocQuery } from "@/contracts/voc";
import { cn } from "@/lib/utils";
import { num } from "../dashboard/dashboard-lib";
import { SpikePanel, spikeRule } from "./spike-panel";
import { CellLabel, Change, Clip, FigureStrip, NameButton, PanelHead, STACK, ShareBar, TopTags, VocPanel, WeeklyChart, type Figure } from "./voc-parts";
import { NO_PRODUCT_LABEL, periodLabel, topCategories, type Evidence, type VocNames } from "./voc-lib";
import { compareRange, dateText, spanText, weekEnd } from "./voc-range";

/** 单个产品的周趋势里单列的类别数，其余合成「其余类别」 */
const TREND_TOP = 5;
const SKU_BINDINGS_HREF = "/knowledge?tab=products&bindings=1";

type Reasons = NonNullable<VocOverview["totals"]["unmatchedReasons"]>;

/** 未识别原因：每段只归一类，四类合计等于本期未识别的段数 */
const REASONS: ReadonlyArray<{ key: keyof Reasons; label: string; note: string }> = [
  { key: "unlinked", label: "商品未关联", note: "商品或订单没能对应到唯一的产品" },
  { key: "noOrder", label: "未查到订单", note: `订单卡未查到对应订单，或售中、售后段开始前 ${VOC_ORDER_LOOKBACK_DAYS} 天无同店订单` },
  { key: "insufficient", label: "线索不足", note: "其余认不出的段，如售前咨询里没有商品卡、订单卡" },
  { key: "manual", label: "人工指定", note: `纠错时选了「${NO_PRODUCT_LABEL}」` },
];
/** 没有原因分布时的说明：只讲认产品的办法，不替某一段下结论 */
const REASONS_UNKNOWN = `认产品先看会话里的商品卡、订单卡，售中、售后段再看开始前 ${VOC_ORDER_LOOKBACK_DAYS} 天内买家在本店的最近一单；都认不出，或纠错时选了「${NO_PRODUCT_LABEL}」的段归在这里。`;

/**
 * 产品页后三张统计卡的数字，取自 API-VOC-020（功能口碑、未满足的需求、竞品抽取）；没给的卡显示「—」和「还没有统计」。
 * needs：买家要、产品没有的功能（几项、共几段、几项在涨）；features：提到具体功能的次数；competitors：拿来和竞品比的段数与竞品个数
 */
export type ProductInsightFigures = {
  needs?: { items: number; segments: number; rising: number };
  features?: { mentions: number };
  competitors?: { segments: number; brands: number };
};

type Props = {
  d: VocOverview;
  names: VocNames;
  query: VocQuery;
  onProduct: (id: string) => void;
  onEvidence: (e: Evidence) => void;
  /** 当前成员有 products.manage（管理员）时传 true，显示「关联店铺 SKU」入口；不传不显示 */
  canManageProducts?: boolean;
  /** 管理员：突增详情里能改类别交给哪个团队 */
  canManage?: boolean;
  /** 后三张统计卡的数字（API-VOC-020） */
  insights?: ProductInsightFigures;
  /** 功能口碑、未满足的需求、竞品三块面板（product-facets.tsx），放在产品问题预警后面 */
  insightPanels?: React.ReactNode;
};

const NOT_YET = "还没有统计";

export function ProductTab({ d, names, query, onProduct, onEvidence, canManageProducts, canManage, insights, insightPanels }: Props) {
  const rows = d.products.filter((p) => p.total > 0 || (p.prevTotal ?? 0) > 0);
  const known = rows.filter((p) => p.productId !== null).sort((a, b) => b.total - a.total);
  const unmatched = rows.find((p) => p.productId === null);
  const mine = d.spikes.filter((s) => s.team === "product");
  const confirmed = mine.filter((s) => s.state === "confirm").length;
  const observing = mine.length - confirmed;
  const figures: Figure[] = [
    {
      label: "产品问题预警",
      value: confirmed,
      note: `确认的推给产品；${observing ? `另有 ${observing} 项观察中` : "没有观察中的"}`,
      icon: SirenIcon,
      hue: "pink",
      tone: confirmed ? "error" : undefined,
    },
    {
      label: "买家要、产品没有的功能",
      value: insights?.needs ? `${num(insights.needs.items)} 项` : "—",
      note: insights?.needs ? `共 ${num(insights.needs.segments)} 段，${insights.needs.rising} 项在涨` : NOT_YET,
      icon: LightbulbIcon,
      hue: "orange",
    },
    {
      label: "提到具体功能",
      value: insights?.features ? `${num(insights.features.mentions)} 次` : "—",
      note: insights?.features ? "问有没有、夸、抱怨都算，只算客服会话" : NOT_YET,
      icon: BoxesIcon,
      hue: "teal",
    },
    {
      label: "拿来和竞品比",
      value: insights?.competitors ? `${num(insights.competitors.segments)} 段` : "—",
      note: insights?.competitors ? `${insights.competitors.brands} 个竞品，只算买家说出竞品名的` : NOT_YET,
      icon: ScaleIcon,
      hue: "purple",
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      <SampleNote d={d} productName={query.productId ? names.product(query.productId) : null} />
      <FigureStrip label="产品概览" items={figures} />
      <SpikePanel
        d={d}
        names={names}
        onEvidence={onEvidence}
        team="product"
        canManage={canManage}
        icon={SirenIcon}
        title="产品问题预警"
        description={`交给产品的问题类别（默认是故障、使用、质量、保修）的突增，判法和售后页一样。${spikeRule(d)}「确认」的推给产品，同时抄送组长。`}
      />
      {/* 功能口碑、未满足的需求、竞品对比挂在这里（insightPanels），顺序同原型：功能口碑 → 买家要、产品没有的功能 → 竞品 */}
      {insightPanels}
      {query.productId && <SingleProduct d={d} names={names} productId={query.productId} onEvidence={onEvidence} />}
      <VocPanel className="@container">
        <PanelHead
          icon={PackageIcon}
          title="按产品"
          description={`${num(d.totals.segments)} 段，其中 ${num(d.totals.unmatchedProduct)} 段认不出产品。每千单 = 段数 ÷ 时段内含这个产品的有效订单 × 1000，有效订单不足 ${VOC_MIN_ORDERS} 单时不算。点产品名只看这个产品。`}
        >
          {canManageProducts && (
            <Button asChild variant="outline" size="sm" className="pointer-coarse:min-h-11">
              <Link href={SKU_BINDINGS_HREF}>
                <PackageSearchIcon />
                关联店铺 SKU
              </Link>
            </Button>
          )}
        </PanelHead>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">这段时间没有计入统计的问题。</p>
        ) : (
          <>
            <Table className={STACK.table}>
              <TableHeader className={STACK.head}>
                <TableRow>
                  <TableHead className="w-[36%] pl-0">产品</TableHead>
                  <TableHead className="text-right">段数</TableHead>
                  <TableHead className="text-right">环比</TableHead>
                  <TableHead className="text-right">有效订单</TableHead>
                  <TableHead className="text-right">每千单</TableHead>
                  <TableHead className="w-[30%] pr-0 pl-6">最多的三类问题</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className={STACK.body}>
                {known.map((p) => (
                  <ProductRow key={p.productId} p={p} names={names} current={query.productId === p.productId} onProduct={onProduct} />
                ))}
                {unmatched && <ProductRow p={unmatched} names={names} current={query.productId === VOC_NO_PRODUCT} onProduct={onProduct} />}
              </TableBody>
            </Table>
            {unmatched && <UnmatchedReasons reasons={d.totals.unmatchedReasons} />}
          </>
        )}
      </VocPanel>
    </div>
  );
}

/**
 * 未识别原因：四类各多少段，窄容器里每类一行（名称和说明在左、段数在右），宽了并排。
 * 响应里没有分布（旧响应），或本期没有未识别的段、这一行只因前一段有才列出时，只写认产品的办法
 */
function UnmatchedReasons({ reasons }: { reasons: Reasons | undefined }) {
  return (
    <div className="mt-2 pt-4 shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)]">
      <h3 className="text-sm font-semibold">未识别原因</h3>
      {reasons && REASONS.some((r) => reasons[r.key] > 0) ? (
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-4 @xl:grid-cols-2 @4xl:grid-cols-4">
          {REASONS.map((r) => (
            <div key={r.key} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 @xl:block">
              <dt className="text-sm font-medium">{r.label}</dt>
              <dd className={cn("col-start-2 row-span-2 row-start-1 text-base font-semibold tabular-nums @xl:mt-0.5", reasons[r.key] === 0 && "text-muted-foreground")}>
                {num(reasons[r.key])}
                <span className="ms-1 text-xs font-normal text-muted-foreground">段</span>
              </dd>
              <dd className="text-xs leading-5 text-pretty text-muted-foreground @xl:mt-0.5">{r.note}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1.5 max-w-[84ch] text-xs leading-5 text-pretty text-muted-foreground">{REASONS_UNKNOWN}</p>
      )}
    </div>
  );
}

function ProductRow({ p, names, current, onProduct }: { p: VocProductRow; names: VocNames; current: boolean; onProduct: (id: string) => void }) {
  const name = names.product(p.productId);
  const top = topCategories(p.byCategory).map(([id, count]) => ({ name: names.category(id), count }));
  return (
    <TableRow className={cn(STACK.row, "@max-3xl:grid-cols-2 @sm:@max-3xl:grid-cols-4")}>
      <TableCell className="col-span-full pl-0 whitespace-normal @3xl:min-w-40">
        {current ? <Clip text={name} className="font-medium" /> : <NameButton text={name} label={`只看「${name}」`} onClick={() => onProduct(p.productId ?? VOC_NO_PRODUCT)} />}
      </TableCell>
      <TableCell className="text-right font-medium tabular-nums">
        <CellLabel>段数</CellLabel>
        {num(p.total)}
      </TableCell>
      <TableCell className="text-right">
        <CellLabel>环比</CellLabel>
        <Change total={p.total} prev={p.prevTotal} />
      </TableCell>
      <TableCell className="text-right text-muted-foreground tabular-nums">
        <CellLabel>有效订单</CellLabel>
        {p.productId === null ? <span className="text-muted-foreground">—</span> : num(p.orders)}
      </TableCell>
      <TableCell className="text-right tabular-nums">
        <CellLabel>每千单</CellLabel>
        {p.perThousand === null ? <span className="text-muted-foreground">—</span> : `${p.perThousand}‰`}
      </TableCell>
      <TableCell className="col-span-full pr-0 whitespace-normal @3xl:min-w-48 @3xl:pl-6">
        <CellLabel>最多的三类问题</CellLabel>
        <div className="@max-3xl:mt-1">
          <TopTags items={top} />
        </div>
      </TableCell>
    </TableRow>
  );
}

/** 只看一个产品：类别构成（点类别看原文）与逐周趋势 */
function SingleProduct({ d, names, productId, onEvidence }: { d: VocOverview; names: VocNames; productId: string; onEvidence: (e: Evidence) => void }) {
  const cats = d.categories.filter((r) => r.total > 0).sort((a, b) => b.total - a.total);
  const total = cats.reduce((s, r) => s + r.total, 0);
  const max = Math.max(1, ...cats.map((r) => r.total));
  const top = cats.slice(0, TREND_TOP);
  const rest = cats.slice(TREND_TOP);
  const series = [
    ...top.map((r) => ({ label: names.category(r.categoryId), data: r.weekly })),
    ...(rest.length ? [{ label: "其余类别", data: d.weeks.map((_, i) => rest.reduce((s, r) => s + (r.weekly[i] ?? 0), 0)) }] : []),
  ];
  const name = productId === VOC_NO_PRODUCT ? NO_PRODUCT_LABEL : names.product(productId);
  return (
    <VocPanel>
      <PanelHead icon={LayersIcon} title={`${name}：问题构成与趋势`} description={`${num(total)} 段，按问题类别拆开；点类别名看原文。`} />
      {cats.length === 0 ? (
        <p className="text-sm text-muted-foreground">这段时间这个产品没有计入统计的问题。</p>
      ) : (
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="min-w-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-0">类别</TableHead>
                  <TableHead className="w-2/5 max-sm:hidden">
                    <span className="sr-only">占比条</span>
                  </TableHead>
                  <TableHead className="text-right">段数</TableHead>
                  <TableHead className="pr-0 text-right">占比</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cats.map((r) => (
                  <TableRow key={r.categoryId}>
                    <TableCell className="max-w-48 pl-0 whitespace-normal">
                      <NameButton text={names.category(r.categoryId)} label={`查看「${name}」的「${names.category(r.categoryId)}」原文`} onClick={() => onEvidence({ categoryId: r.categoryId })} />
                    </TableCell>
                    <TableCell aria-hidden="true" className="max-sm:hidden">
                      <ShareBar value={r.total} max={max} />
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{num(r.total)}</TableCell>
                    <TableCell className="pr-0 text-right text-muted-foreground tabular-nums">{Math.round((r.total / total) * 100)}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="min-w-0 lg:border-s lg:border-border lg:ps-6">
            <h3 className="flex min-h-9 items-center text-sm font-semibold">逐周段数</h3>
            <WeeklyChart weeks={d.weeks} series={series} label={`${name}逐周问题段数`} />
          </div>
        </div>
      )}
    </VocPanel>
  );
}

/** 页首样本说明：时段对比前一段、去重会话数；来问客服的买家不代表全部买家 */
function SampleNote({ d, productName }: { d: VocOverview; productName: string | null }) {
  const first = d.weeks[0];
  const last = d.weeks[d.weeks.length - 1];
  const prev = first && last ? dateText(compareRange({ from: first.start, to: weekEnd(last) })) : null;
  return (
    <div className="grid gap-1.5 rounded-(--semantic-radius-lg) bg-(--semantic-color-surface-sunken) px-4 py-3 text-sm">
      <p className="font-medium text-pretty tabular-nums">
        {productName ? `${productName}，` : ""}
        {spanText(d.weeks)}（{periodLabel(d.weeks)}）{prev ? `对比前 ${spanText(d.weeks)}（${prev}）` : ""}，去重会话 {num(d.totals.segments)} 段
      </p>
      <p className="max-w-[84ch] text-pretty text-(--semantic-color-text-secondary)">
        样本是来问客服的买家：售前犹豫的、用出问题的多，用得满意的很少来聊。所以「提得多」不等于「用得多」，抱怨多不多还要看售后页按发货量算的问题率。
      </p>
    </div>
  );
}

"use client";

// 今日看板的店铺面板、AI 与知识库几块：只接 API-DASH-008 的响应渲染。
import { CircleAlertIcon, StoreIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PlatformBadge } from "@/components/common/platform-badge";
import { HintIcon } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MIN_SAMPLE, type Ratio } from "@/contracts/dashboard";
import { KNOWLEDGE_VALID_MIN_RATE, KNOWLEDGE_VALID_MIN_USES, SAVED_MINUTES_PER_SEGMENT, type TodayAiAction, type TodayAiHelp, type TodayAiSummary, type TodayKnowledge, type TodayKnowledgeCredit, type TodayMetricKey, type TodayResponse, type TodayShop, type TodayUsage } from "@/contracts/today";
import type { VocMoney } from "@/contracts/voc-v2";
import { inTz, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BLOCK_FRAME, Block, Insufficient, STACK_BELOW_LG, SectionHeading, UnitValue, Vacant, stackLabels } from "../dashboard/board-parts";
import { num, pct, replyTime } from "../dashboard/dashboard-lib";
import { platformBlock, shopeeKpiBlock } from "../dashboard/dashboard-panels";

/** 比率；样本不足时写「数据不足」，不写 0% 或 100% */
export function RatioValue({ r }: { r: Ratio }) {
  const p = pct(r);
  return p === null ? <Insufficient /> : <>{p}%</>;
}

export const cny = (v: number) => `¥${num(v)}`;

/** 各币种原值，放在口径说明里 */
export function originals(m: VocMoney) {
  const list = Object.entries(m.byCurrency).map(([c, v]) => money(v, c));
  return `${list.length ? `原币：${list.join("、")}。` : ""}${m.unconverted.length ? `${m.unconverted.join("、")} 没有参考汇率，没折进来。` : ""}`;
}

export const sampleNote = (den: number, sufficient: boolean) => (sufficient ? `样本 ${num(den)}` : `样本 ${num(den)}，满 ${MIN_SAMPLE} 才计算`);

/** 标签 + 数值 + 一行说明；放在 <dl> 里。同一排的几项各自三行，标签都是一行时数字落在同一条线上。指标的定义、算法放 hint（标签旁的「i」），说明行只留数据 */
export function Figure({ label, value, note, hint, size = "lg" }: { label: string; value: React.ReactNode; note?: React.ReactNode; hint?: React.ReactNode; size?: "lg" | "xl" }) {
  return (
    <div className="min-w-0">
      <dt className={cn("flex items-center gap-1.5 leading-5 text-muted-foreground", size === "xl" ? "text-[13px] font-medium" : "text-xs")}>
        {label}
        {hint && <HintIcon label={`${label}的口径`}>{hint}</HintIcon>}
      </dt>
      <dd className={cn("font-semibold tracking-tight tabular-nums", size === "xl" ? "mt-1 text-2xl leading-8" : "mt-0.5 text-lg leading-7")}>{typeof value === "string" ? <UnitValue text={value} /> : value}</dd>
      {note && <dd className="mt-0.5 text-xs leading-5 text-balance text-muted-foreground tabular-nums">{note}</dd>}
    </div>
  );
}

// ---------- 店铺面板 ----------

function ShopStatus({ s }: { s: TodayShop }) {
  if (s.status === "ok") return null;
  const expiring = s.status === "expiring";
  const Icon = expiring ? TriangleAlertIcon : CircleAlertIcon;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 text-xs font-medium whitespace-nowrap", expiring ? "text-(--console-text-warning)" : "text-destructive")}>
      <Icon className={cn("size-3.5", expiring && "text-(--semantic-color-feedback-warning)")} aria-hidden />
      {expiring ? "授权快过期" : "同步失败"}
    </span>
  );
}

const SHOP_COLS = ["会话段", "等待回复", "AI 独立解决", "转人工", "人工首响平均", "12 小时回复率", "平台回复率"] as const;
// 店名一列、七项指标一列；表头行和每家店用同一组列宽，上下对在一条线上
const SHOP_GRID = "grid grid-cols-1 gap-x-6 gap-y-3 @4xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]";

/** 店铺行里的一项指标：面板够宽时项名只在表头出现一次，这里的项名留给读屏，数值靠右对着表头；变窄时每项带自己的项名、靠左 */
function ShopFigure({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="min-w-0 @4xl:text-end">
      <dt className="text-xs leading-5 text-muted-foreground @4xl:sr-only">{label}</dt>
      <dd className="mt-0.5 text-lg leading-7 font-semibold tracking-tight tabular-nums @4xl:mt-0 @4xl:text-base @4xl:leading-6">{typeof value === "string" ? <UnitValue text={value} /> : value}</dd>
      {note && <dd className="mt-0.5 text-xs leading-5 text-balance text-muted-foreground tabular-nums">{note}</dd>}
    </div>
  );
}

function PlatformRate({ r }: { r: TodayShop["platformRate"] }) {
  if (!r) return <>—</>;
  return <span className={cn(r.below && "text-(--console-text-warning)")}>{r.value}%</span>;
}

/**
 * 一家店一行，所有店排在同一张面板里，行间一条细线。够宽时店名在左、七项指标在右排成一行，上下几家店的同一项对在一列上；
 * 变窄时店名在上，指标三列或两列。没达标的店铺表现项只在下面没有「店铺表现」表时（员工）写在店名下。
 */
function ShopRow({ s, showKpis }: { s: TodayShop; showKpis: boolean }) {
  return (
    <div className={SHOP_GRID}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0 leading-6 font-semibold [overflow-wrap:anywhere]">{s.name}</p>
          <ShopStatus s={s} />
        </div>
        <PlatformBadge platform={s.platform} market={s.market} className="mt-1" />
        {showKpis && s.kpisBelow.length > 0 && (
          <p className="mt-1.5 flex items-start gap-1 text-xs leading-5 text-(--console-text-warning)">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
            没达到平台目标：{s.kpisBelow.join("、")}
          </p>
        )}
        {s.status !== "ok" && s.statusDetail && <p className="mt-1.5 text-xs leading-5 text-pretty text-muted-foreground [overflow-wrap:anywhere]">{s.statusDetail}</p>}
      </div>
      <dl className="grid grid-cols-3 gap-x-4 gap-y-3 @4xl:grid-cols-7">
        <ShopFigure label={SHOP_COLS[0]} value={num(s.segments)} />
        <ShopFigure label={SHOP_COLS[1]} value={num(s.waiting)} />
        <ShopFigure label={SHOP_COLS[2]} value={num(s.aiResolved)} />
        <ShopFigure label={SHOP_COLS[3]} value={num(s.handedOff)} />
        <ShopFigure label={SHOP_COLS[4]} value={replyTime(s.firstReplyAvgSec)} />
        <ShopFigure label={SHOP_COLS[5]} value={<RatioValue r={s.replied12h} />} note={`样本 ${num(s.replied12h.den)}`} />
        <ShopFigure label={SHOP_COLS[6]} value={<PlatformRate r={s.platformRate} />} note={s.platformRate?.target != null && `目标 ${s.platformRate.target}%`} />
      </dl>
    </div>
  );
}

export function ShopsSection({ d, canConnect }: { d: TodayResponse; canConnect: boolean }) {
  return (
    <section aria-labelledby="today-shops" data-tour="board-shops" className="flex flex-col gap-3">
      <SectionHeading
        id="today-shops"
        title={d.role === "agent" ? "店铺" : "店铺接待"}
        description={`今天 0 点到现在，${d.scopeLabel}`}
        hint={`人工首响平均写「—」表示今天还没有人工首响；12 小时回复率的样本满 ${MIN_SAMPLE} 才计算，不满时写「数据不足」。平台回复率由平台计算：Shopee 是当期值，TikTok 是近 7 天。`}
      />
      <div className={cn(BLOCK_FRAME, "@container")}>
        {d.shops.length === 0 ? (
          <Vacant
            className="bg-transparent p-0"
            icon={StoreIcon}
            title={canConnect ? "还没有接入店铺" : "还没有你负责的店铺"}
            description={canConnect ? "接入 Shopee 或 TikTok Shop 店铺后，每家店今天的会话进展会显示在这里。" : "管理员给你分配负责店铺后，这里显示每家店今天的会话进展。"}
            action={
              canConnect && (
                <Button asChild>
                  <Link href="/shops/connect">去接入店铺</Link>
                </Button>
              )
            }
          />
        ) : (
          // 表头下和各行之间的细线是这一层的底色从缝里露出来，线宽取 brand 的 hairline
          <div className="grid grid-cols-[minmax(0,1fr)] gap-(--semantic-layout-hairline) bg-border">
            <div aria-hidden className={cn(SHOP_GRID, "hidden bg-(--aui-surface) pb-2 text-xs leading-5 text-muted-foreground @4xl:grid")}>
              <span>店铺</span>
              <div className="grid grid-cols-7 gap-x-4 text-end">
                {SHOP_COLS.map((c) => (
                  <span key={c}>{c}</span>
                ))}
              </div>
            </div>
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-(--semantic-layout-hairline)">
              {d.shops.map((s) => (
                <li key={s.shopId} className="bg-(--aui-surface) py-4 last:pb-0 @max-4xl:first:pt-0 @4xl:py-3">
                  <ShopRow s={s} showKpis={d.role === "agent"} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

/** 组长、管理员的「店铺表现」：两个平台放一栏，用按钮切；只有一个平台时不出按钮 */
export function ShopPerformancePanel({ d, tz }: { d: TodayResponse; tz: string }) {
  const platforms = (["shopee", "tiktok"] as const).filter((p) => d.platformMetrics.some((m) => m.platform === p));
  const [picked, setPicked] = useState<"shopee" | "tiktok">("shopee");
  const platform = platforms.includes(picked) ? picked : platforms[0];
  if (!platform) return null;
  return (
    <Block
      id="shop-performance"
      title="店铺表现"
      actions={
        platforms.length > 1 && (
          <ToggleGroup type="single" variant="segment" size="sm" value={platform} onValueChange={(v) => v && setPicked(v as "shopee" | "tiktok")} aria-label="平台">
            <ToggleGroupItem value="shopee">Shopee</ToggleGroupItem>
            <ToggleGroupItem value="tiktok">TikTok Shop</ToggleGroupItem>
          </ToggleGroup>
        )
      }
      {...(platform === "shopee" ? shopeeKpiBlock(d) : platformBlock(d, "tiktok", tz))}
    />
  );
}

// ---------- AI 做了什么 ----------

const ACTION_LABEL: Record<TodayAiAction["kind"], string> = { sent: "AI 回复", handoff: "转人工", draft: "辅助草稿", ticket: "建工单", agent: "Agent" };

function savedTime(min: number) {
  if (min < 60) return `${num(min)} 分钟`;
  const rest = min % 60;
  return `${num(Math.floor(min / 60))} 小时${rest ? ` ${rest} 分钟` : ""}`;
}

/** 一组同口径的数按大小比：一行名称、数，下面一条横条；action 是这一项能做的下一步 */
export function Bars({ items, unit }: { items: Array<{ key: string; label: string; count: number; action?: { label: string; href: string } }>; unit: string }) {
  const max = Math.max(1, ...items.map((x) => x.count));
  return (
    <ol className="mt-2 flex flex-col gap-3">
      {items.map((x) => (
        <li key={x.key}>
          <div className="flex items-baseline gap-3 text-sm leading-6">
            <span className="min-w-0 [overflow-wrap:anywhere]">{x.label}</span>
            {x.action && (
              <Link href={x.action.href} className="focus-ring shrink-0 rounded-sm text-(--semantic-color-text-link)">
                {x.action.label}
              </Link>
            )}
            <span className="ms-auto shrink-0 font-medium tabular-nums">
              {num(x.count)} {unit}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-(--semantic-color-dashboard-orange-solid)" style={{ width: `${(x.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** 转人工原因能做的下一步；接待设置只有管理员进得去 */
function handoffAction(reason: string, admin: boolean) {
  if (reason === "low_confidence") return { label: "去补知识", href: "/knowledge?tab=review" };
  if (!admin) return undefined;
  if (reason === "non_text") return { label: "开「AI 读图片和卡片」", href: "/reception" };
  if (reason === "keyword") return { label: "看转人工关键词", href: "/reception/hours" };
  return undefined;
}

function HandoffTop({ items, title, empty, admin, className }: { items: TodayAiSummary["handoffTop"]; title: string; empty: string; admin: boolean; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <h3 className="text-sm leading-6 font-semibold">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{empty}</p>
      ) : (
        <Bars unit="段" items={items.map((h) => ({ key: h.reason, label: h.label, count: h.count, action: handoffAction(h.reason, admin) }))} />
      )}
    </div>
  );
}

/** 最近 AI 动作先露几条，其余点开看 */
const RECENT_SHOWN = 6;

// 动作文字在窄面板的栅格里放第二行、从行首排起，宽度随文字；面板够宽时它的父层是普通块，栅格定位不起作用，文字留在行内
const ACTION_TEXT = "col-span-full row-start-2 justify-self-start text-balance";

/**
 * 最近 AI 动作：面板够宽时一行一条（时间、动作、对象），店铺名放不下时连同前面的间隔号整体换行；再宽分两栏，从上到下、先左后右读。
 * 窄面板里一条排两行：时间、动作类型、店铺在上，动作文字在下、可用整行的宽度，长买家名折行时两行字数均衡
 */
function RecentActions({ items, tz, className }: { items: TodayAiAction[]; tz: string; className?: string }) {
  const [all, setAll] = useState(false);
  return (
    <div className={cn("min-w-0", className)}>
      <h3 className="text-sm leading-6 font-semibold">最近 AI 动作</h3>
      {items.length === 0 ? (
        <p className="mt-1 text-sm leading-6 text-muted-foreground">今天 AI 还没有接待或起草。</p>
      ) : (
        <ol className="mt-1 @4xl:columns-2 @4xl:gap-x-10">
          {(all ? items : items.slice(0, RECENT_SHOWN)).map((r, i) => (
            <li key={`${r.at}-${i}`} className="grid grid-cols-[auto_auto_minmax(0,1fr)] break-inside-avoid items-baseline gap-x-3 border-b border-border py-2 text-sm leading-6 @lg:flex">
              <time dateTime={r.at} className="w-10 shrink-0 text-xs text-muted-foreground tabular-nums">
                {inTz(r.at, tz, "HH:mm")}
              </time>
              <span
                className={cn(
                  "inline-flex h-5 w-16 shrink-0 items-center justify-center rounded-sm text-xs whitespace-nowrap",
                  r.kind === "handoff" ? "bg-(--semantic-color-dashboard-orange-tint) font-medium text-(--semantic-color-dashboard-orange-text)" : "bg-muted text-muted-foreground",
                )}
              >
                {ACTION_LABEL[r.kind]}
              </span>
              <span className="contents [overflow-wrap:anywhere] @lg:block @lg:min-w-0 @lg:flex-1">
                {r.href ? (
                  <Link href={r.href} className={cn(ACTION_TEXT, "focus-ring rounded-sm text-(--semantic-color-text-link)")}>
                    {r.label}
                  </Link>
                ) : (
                  <span className={ACTION_TEXT}>{r.label}</span>
                )}
                {/* 间隔号前的空格留在店铺块外面：宽面板里它隔开动作文字和店铺，店铺整体换行时落在上一行行尾；窄面板里各项靠列间距隔开 */}
                {r.shopName && (
                  <>
                    {" "}
                    <span className="min-w-0 text-balance text-muted-foreground @lg:inline-block">· {r.shopName}</span>
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      {items.length > RECENT_SHOWN && (
        <Button variant="ghost" size="sm" className="mt-2" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "收起" : `看全部 ${items.length} 条`}
        </Button>
      )}
    </div>
  );
}

/** 管理员：本期 AI 用量，按近 7 天的速度估还能用几天，不够用到期末时标警示色 */
function Usage({ u, at, tz }: { u: TodayUsage; at: string; tz: string }) {
  const days = u.perDay > 0 ? Math.floor(u.remaining / u.perDay) : null;
  const left = Math.ceil((new Date(u.periodEnd).getTime() - new Date(at).getTime()) / 86_400_000);
  const short = u.remaining === 0 || (days !== null && days < left);
  return (
    <div className="mt-6 border-t border-border pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="flex items-center gap-1.5 text-sm leading-6 font-semibold">
          AI 用量
          <HintIcon label="AI 用量的口径">AI 每写一次回复算 1 次，自动发送、辅助草稿、影子回复都算。总数是套餐额度加加购。</HintIcon>
        </h3>
        <Link href="/billing" className="focus-ring rounded-sm text-sm font-medium text-(--semantic-color-text-link)">
          用量与套餐
        </Link>
      </div>
      <p className="mt-1 text-sm leading-6 tabular-nums">
        已用 <strong className="font-semibold">{num(u.used)}</strong> / {num(u.total)} 次，还剩 <strong className={cn("font-semibold", short && "text-(--console-text-warning)")}>{num(u.remaining)}</strong> 次
      </p>
      <div className="mt-1.5 h-1.5 rounded-full bg-muted" aria-hidden>
        <div className={cn("h-full rounded-full", short ? "bg-(--semantic-color-feedback-warning)" : "bg-(--semantic-color-dashboard-orange-solid)")} style={{ width: `${Math.min(100, (u.used / Math.max(1, u.total)) * 100)}%` }} />
      </div>
      <p className="mt-1.5 text-xs leading-5 text-muted-foreground tabular-nums">
        {days === null ? "近 7 天没有用过" : `近 7 天平均每天 ${num(u.perDay)} 次，照这样还能用约 ${num(days)} 天`}；本期到 {inTz(u.periodEnd, tz, "MM-dd")}，还有 {num(left)} 天
      </p>
    </div>
  );
}

/** 员工「AI 帮我」：三件事各一个数，起草那项带怎么发出去的 */
export function AiHelpPanel({ a }: { a: TodayAiHelp }) {
  return (
    <Block title="AI 帮我" description="本月 AI 替你做的事" className="@container">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5 @3xl:grid-cols-3">
        <Figure size="xl" label="替你起草" value={`${num(a.draftsSent + a.draftsEditedSent)} 条`} note={`原样发出 ${num(a.draftsSent)} · 改后发出 ${num(a.draftsEditedSent)}`} hint="你发出去的 AI 草稿，没用的不算。" />
        <Figure size="xl" label="先替你接待" value={`${num(a.aiFirst)} 段`} hint="你认领的会话里，AI 已经先回复过买家的。" />
        <Figure size="xl" label="回答你的提问" value={`${num(a.asked)} 次`} hint="你向悬浮助手提问的次数。" />
      </dl>
    </Block>
  );
}

const CREDIT_COLS = ["本月提交", "本月审核", "被 AI 用到", "原样发出率", "有效贡献"] as const;
export const CREDIT_STANDARD = `一条知识本月被 AI 用过至少 ${KNOWLEDGE_VALID_MIN_USES} 次，且原样发出率不低于 ${KNOWLEDGE_VALID_MIN_RATE * 100}%，算 1 条有效贡献。`;

/** 员工「我的知识贡献」：问答、经验卡各一行，从提交到有没有用 */
export function KnowledgeCreditPanel({ k }: { k: TodayKnowledgeCredit }) {
  const rows = [
    { key: "qa", name: "问答", unit: "条", r: k.qa },
    { key: "card", name: "经验卡", unit: "张", r: k.card },
  ];
  return (
    <Block
      title="我的知识贡献"
      description="你给 AI 的问答和经验卡，本月用得怎么样，不计入考核"
      hint={`${CREDIT_STANDARD}被 AI 用到按你写的、提交的、审核过的全部知识算，不限哪个月发布。原样发出率是用到它们的回复里没改就发出、质检也没判错的占比，样本满 ${MIN_SAMPLE} 才计算。`}
      actions={
        <Button asChild variant="outline" size="sm">
          <Link href="/reception/knowledge">去知识库</Link>
        </Button>
      }
    >
      <div className="@container -mx-2">
        <Table className={STACK_BELOW_LG} style={stackLabels(CREDIT_COLS)}>
          <TableCaption className="sr-only">我的知识贡献：问答与经验卡的提交、审核和使用</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">知识</TableHead>
              {CREDIT_COLS.map((c) => (
                <TableHead key={c} scope="col" numeric>
                  {c}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ key, name, unit, r }) => (
              <TableRow key={key}>
                <TableCell>{name}</TableCell>
                <TableCell numeric>{`${num(r.submitted)} ${unit}`}</TableCell>
                <TableCell numeric>{`${num(r.reviewed)} ${unit}`}</TableCell>
                <TableCell numeric>{num(r.used)} 次</TableCell>
                <TableCell numeric>
                  <RatioValue r={r.asIs} />
                </TableCell>
                <TableCell numeric>
                  <span className="font-medium">{num(r.valid)}</span> / {num(r.owned)} {unit}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Block>
  );
}

/** 组长「知识库」：有多少、新增多少、还差什么 */
export function KnowledgePanel({ k }: { k: TodayKnowledge }) {
  return (
    <Block
      title="知识库"
      description="问答与经验卡全商户共用"
      actions={
        <Button asChild variant="outline" size="sm">
          <Link href="/reception/knowledge?tab=review">去审核</Link>
        </Button>
      }
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-5">
        <Figure size="xl" label="已发布问答" value={`${num(k.qaPublished)} 条`} />
        <Figure size="xl" label="已发布经验卡" value={`${num(k.cardsPublished)} 张`} />
        <Figure size="xl" label="近 7 天新增" value={`${num(k.added)} 条`} />
        <Figure size="xl" label="待审核" value={`${num(k.pending)} 条`} />
      </dl>
      <h3 className="mt-5 text-sm leading-6 font-semibold">AI 还答不上来的</h3>
      <p className="text-xs leading-5 text-pretty text-muted-foreground">近 7 天 AI 没把握、转给人工的 {num(k.gaps.segments)} 段，按买家问题归类</p>
      {k.gaps.items.length > 0 && <Bars unit="段" items={k.gaps.items} />}
    </Block>
  );
}

export function AiPanel({ d, tz }: { d: TodayResponse; tz: string }) {
  const a = d.aiSummary;
  const v = a.monthValue;
  if (v) {
    return (
      <Block title="AI 成效" description="本月 1 日到现在" className="@container">
        <div className="grid grid-cols-1 gap-x-8 gap-y-6 @2xl:grid-cols-2">
          <dl className="grid grid-cols-2 content-start gap-x-6 gap-y-5">
            <Figure size="xl" label="AI 接待" value={`${num(v.aiSegments)} 段`} note={v.aiShare.rate === null ? sampleNote(v.aiShare.den, false) : `占全部 ${num(v.aiShare.den)} 段的 ${pct(v.aiShare)}%`} />
            <Figure size="xl" label="AI 独立解决" value={`${num(v.aiResolved)} 段`} hint="未经人工即结束的 AI 接待段。" />
            <Figure size="xl" label="节省人工时长" value={savedTime(v.savedMinutes)} hint={`AI 独立解决段 × 每段 ${SAVED_MINUTES_PER_SEGMENT} 分钟。`} />
            <Figure size="xl" label="今天 Agent 完成任务" value={`${num(a.agentRuns)} 个`} />
          </dl>
          <HandoffTop admin title="AI 为什么转人工" empty="本月还没有转人工的会话段。" items={v.handoffTop} className="@2xl:border-s @2xl:border-border @2xl:ps-8" />
        </div>
        {d.usage && <Usage u={d.usage} at={d.generatedAt} tz={tz} />}
      </Block>
    );
  }
  /** 近 7 天的同一比率，放在今天的数下面作对照 */
  const week = (key: TodayMetricKey, name = "") => {
    const m = d.metrics.find((x) => x.key === key);
    return m?.value == null ? "近 7 天数据不足" : `近 7 天${name} ${Math.round(m.value * 100)}%`;
  };
  return (
    <Block title="AI 情况" description="今天 0 点到现在，对照近 7 天" className="@container">
      <div className="grid grid-cols-1 gap-x-8 gap-y-6 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <dl className="grid grid-cols-2 content-start gap-x-6 gap-y-4 @2xl:grid-cols-4">
          <Figure
            size="xl"
            label="AI 接待占比"
            value={<RatioValue r={a.aiShare} />}
            note={
              <>
                {a.aiShare.rate === null ? sampleNote(a.aiShare.den, false) : `${num(a.aiShare.num)} / ${num(a.aiShare.den)} 段`}
                <br />
                {week("ai_share")}
              </>
            }
          />
          <Figure size="xl" label="AI 独立解决" value={`${num(a.aiResolved)} 段`} note={week("ai_resolution_rate", "解决率")} />
          <Figure size="xl" label="转人工" value={`${num(a.handedOff)} 段`} note={week("handoff_rate", "转人工率")} />
          <Figure size="xl" label="Agent 完成任务" value={`${num(a.agentRuns)} 个`} />
        </dl>
        <HandoffTop admin={false} title="转人工原因前三" empty="今天还没有转人工的会话段。" items={a.handoffTop} className="@4xl:border-s @4xl:border-border @4xl:ps-8" />
      </div>
      <RecentActions items={a.recent} tz={tz} className="mt-6 border-t border-border pt-4" />
    </Block>
  );
}

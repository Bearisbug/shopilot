"use client";

// 经验卡卡包（PAGE-RECEPTION-KB 经验卡页签，API-KB-029）：按售前、售中、售后、全部阶段分组，列数跟着容器宽度走。
// 一个阶段的卡在分到的列里一行摆得下就摊开；摆不下就像手机钱包那样叠成摞，只露卡头，悬停或键盘聚焦一张，同一摞里压在它上面的卡
// 往下让开；每摞默认最多叠 6 张。卡面：浅色卡头（阶段图标、标题、AI 改过、产品、成功率环）→ 调用条件 →
// 流程缩略（步骤圆点与分支去向）→ 底部三项（步骤数、问答数、30 天调用）。
// 组长、管理员（ExperienceCard）与员工只读视图（LibraryCard，没有效果数据与状态）共用：没有 stats 时不画成功率环与 30 天调用
import { ChevronsDownUpIcon, ChevronsUpDownIcon, CircleStopIcon, HeadsetIcon, LayersIcon, ShoppingBagIcon, SparklesIcon, TicketIcon, TruckIcon, Undo2Icon, WrenchIcon } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CARD_SUCCESS_MIN_SAMPLE, cardSuccessRate, type CardStats, type CardStatus, type ExperienceCard } from "@/contracts/cards";
import type { QaStage } from "@/contracts/knowledge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** 卡包要的字段：管理视图的卡带状态与效果，只读视图的卡只有内容 */
export type WalletItem = Pick<ExperienceCard, "id" | "title" | "stage" | "conditions" | "conditionMode" | "steps"> & {
  products: Array<{ id: string; name: string }>;
  status?: CardStatus;
  agentUnseen?: boolean;
  confirmedByName?: string | null;
  sampled?: boolean;
  sampleSeenAt?: string | null;
  stats?: CardStats;
};

const productsText = (products: WalletItem["products"]) => (products.length === 0 ? "通用" : products.map((p) => p.name).join("、"));

/** 卡的状态标签：已下架；客服确认发布、被抽查抽中、组长还没看过；其余生效中 */
export type CardState = "live" | "unseen" | "archived";
export const CARD_STATE_LABEL: Record<CardState, string> = { live: "生效中", unseen: "组长还没看过", archived: "已下架" };
export function cardStateOf(c: Pick<WalletItem, "status" | "confirmedByName" | "sampled" | "sampleSeenAt">): CardState {
  if (c.status === "archived") return "archived";
  return c.confirmedByName && c.sampled && !c.sampleSeenAt ? "unseen" : "live";
}
export function StateTag({ state, className }: { state: CardState; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-(--semantic-radius-sm) px-1.5 py-px text-xs font-semibold whitespace-nowrap",
        state === "live" && "bg-(--semantic-color-dashboard-green-soft) text-(--semantic-color-dashboard-green-text)",
        state === "unseen" && "bg-(--semantic-color-dashboard-amber-soft) text-(--semantic-color-dashboard-amber-text)",
        state === "archived" && "bg-(--semantic-color-surface-sunken) text-muted-foreground",
        className,
      )}
    >
      {CARD_STATE_LABEL[state]}
    </span>
  );
}

export const STAGE_ORDER: QaStage[] = ["presale", "insale", "aftersale", "any"];
export const STAGE_NAME: Record<QaStage, string> = { presale: "售前", insale: "售中", aftersale: "售后", any: "全部阶段" };
/** 每个阶段一种色相（后台色板）：图标与文字用这一档；「全部阶段」不属于哪个阶段，用中性色 */
export const STAGE_TONE: Record<QaStage, string> = {
  presale: "var(--semantic-color-dashboard-blue-text)",
  insale: "var(--semantic-color-dashboard-amber-text)",
  aftersale: "var(--semantic-color-dashboard-green-text)",
  any: "var(--semantic-color-text-secondary)",
};
/** 阶段的浅色底：卡头、详情卡头共用 */
export const STAGE_SOFT: Record<QaStage, string> = {
  presale: "var(--semantic-color-dashboard-blue-soft)",
  insale: "var(--semantic-color-dashboard-amber-soft)",
  aftersale: "var(--semantic-color-dashboard-green-soft)",
  any: "var(--semantic-color-surface-sunken)",
};
/** 阶段图标的衬底，比卡头深一档 */
const STAGE_STRONG: Record<QaStage, string> = {
  presale: "var(--semantic-color-dashboard-blue-strong)",
  insale: "var(--semantic-color-dashboard-amber-strong)",
  aftersale: "var(--semantic-color-dashboard-green-strong)",
  any: "var(--semantic-color-surface-raised)",
};
export const STAGE_ICON: Record<QaStage, React.ComponentType<{ className?: string; style?: React.CSSProperties }>> = {
  presale: ShoppingBagIcon,
  insale: TruckIcon,
  aftersale: WrenchIcon,
  any: LayersIcon,
};
/** 一摞最多先叠几张，其余点「全部展开」再看 */
const STACK_PEEK = 6;
/** 一列最窄多宽、列间距（与 gap-x-6 一致）、最多几列 */
const COL_MIN_REM = 18;
const COL_GAP_REM = 1.5;
const MAX_COLS = 4;
/** 叠着时按摞区分悬停与聚焦：只有同一摞里排在后面的卡让开（下标 = 第几摞，最多 MAX_COLS 摞） */
const STACK_PEER = [
  "peer/s0 motion-safe:peer-hover/s0:translate-y-24 peer-has-[:focus-visible]/s0:translate-y-24",
  "peer/s1 motion-safe:peer-hover/s1:translate-y-24 peer-has-[:focus-visible]/s1:translate-y-24",
  "peer/s2 motion-safe:peer-hover/s2:translate-y-24 peer-has-[:focus-visible]/s2:translate-y-24",
  "peer/s3 motion-safe:peer-hover/s3:translate-y-24 peer-has-[:focus-visible]/s3:translate-y-24",
];

/** 容器里摆得下几列；挂上时当场量一次，首帧就是对的列数 */
function useDeckColumns() {
  const [cols, setCols] = useState(1);
  const ref = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const measure = (width: number) => setCols(Math.max(1, Math.min(MAX_COLS, Math.floor((width + COL_GAP_REM * rem) / ((COL_MIN_REM + COL_GAP_REM) * rem)))));
    measure(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [cols, ref] as const;
}

/** 把一行的列分给各阶段：每个阶段先占一列，这一行余下的列逐个给每列压得最多的阶段，直到它一列一张 */
function allotColumns(counts: number[], cols: number) {
  const spans = counts.map(() => 1);
  for (let start = 0; start < counts.length; start += cols) {
    const row = counts.slice(start, start + cols).map((_, k) => start + k);
    for (let free = cols - row.length; free > 0; free--) {
      const i = row.reduce((a, b) => (counts[b] / spans[b] > counts[a] / spans[a] ? b : a));
      if (counts[i] <= spans[i]) break;
      spans[i]++;
    }
  }
  return spans;
}

/** 展开、叠起时让浏览器补间各张卡的位置（只在这一叠的范围里做视图过渡，MOTION-072）；不支持时直接切换 */
type ScopedTransition = { ready: Promise<void> };
type Scoped = Element & { startViewTransition?: (update: () => void) => ScopedTransition };
function withViewTransition(scope: Element | null, update: () => void, after?: () => void) {
  const run = () => {
    flushSync(update);
    after?.();
  };
  const el = scope as Scoped | null;
  if (!el || typeof el.startViewTransition !== "function") return run();
  el.startViewTransition(run).ready.catch(() => {});
}
/** 点的按钮展开后就不在了，焦点交给新露出来的第一张（A11Y-013） */
const focusCard = (id: string | undefined) => () => {
  if (id) document.getElementById(`card-btn-${id}`)?.focus();
};

/** 调用成功率（RULE-KB-008）：百分数，有结果的调用不到 30 次写「样本不足」；提示写原始数 */
export function successOf(s: CardStats) {
  const rate = cardSuccessRate(s);
  const pct = rate === null ? null : Math.round(rate * 100);
  return {
    rate,
    text: pct === null ? "样本不足" : `${pct}%`,
    hint:
      pct === null
        ? `近 30 天有结果的调用 ${s.resolvedCount} 次、成功 ${s.successCount} 次，满 ${CARD_SUCCESS_MIN_SAMPLE} 次才算成功率`
        : `近 30 天调用成功率 ${pct}%（成功 ${s.successCount} 次 / 有结果 ${s.resolvedCount} 次）`,
  };
}

export const qaCount = (c: Pick<WalletItem, "steps">) => new Set(c.steps.flatMap((s) => s.qaIds)).size;

export function AiBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-(--semantic-radius-sm) bg-(--semantic-color-dashboard-purple-soft) px-1.5 py-px text-xs font-semibold whitespace-nowrap text-(--semantic-color-dashboard-purple-text)">
      <SparklesIcon className="size-3" aria-hidden />
      AI 改过
    </span>
  );
}

/** 成功率环：环内写百分数，外圈按同比例画满；样本不足时只写字。悬停看原始数（读屏从卡的描述里读到同一句） */
function SuccessRing({ stats }: { stats: CardStats }) {
  const s = successOf(stats);
  const r = 15;
  const len = 2 * Math.PI * r;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {s.rate === null ? (
          <span className="shrink-0 text-xs text-muted-foreground">样本不足</span>
        ) : (
          <span className="relative grid size-10 shrink-0 place-items-center">
            <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden>
              <circle cx="18" cy="18" r={r} fill="none" stroke="var(--semantic-color-border-subtle)" strokeWidth="3" />
              <circle cx="18" cy="18" r={r} fill="none" stroke="var(--semantic-color-text-link)" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${len * s.rate} ${len}`} />
            </svg>
            <span className="text-[0.6875rem] font-semibold tabular-nums">
              <span className="sr-only">成功率 </span>
              {s.text}
            </span>
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{s.hint}</TooltipContent>
    </Tooltip>
  );
}

const OUTCOMES = [
  { key: "handoff", label: "转人工", icon: HeadsetIcon },
  { key: "ticket", label: "建工单", icon: TicketIcon },
  { key: "goto", label: "跳步", icon: Undo2Icon },
  { key: "end", label: "结束", icon: CircleStopIcon },
] as const;

/** 流程缩略：开始点 → 每一步一个编号圆点（有分支的描强调色边）→ 结束圈；下面列出分支会走到哪 */
function MiniFlow({ card }: { card: WalletItem }) {
  const actions = new Set(card.steps.flatMap((s) => s.branches.map((b) => b.action)));
  return (
    <span className="grid gap-1.5">
      <span className="flex items-center" aria-hidden>
        <span className="size-2 shrink-0 rounded-full bg-(--semantic-color-text-primary)" />
        {card.steps.map((st, i) => (
          <span key={i} className="flex min-w-0 flex-1 items-center">
            <span className="h-px min-w-1.5 flex-1 bg-(--semantic-color-border-control)" />
            <span
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular-nums",
                st.branches.length ? "border-(--semantic-color-text-link) text-(--semantic-color-text-link)" : "border-(--semantic-color-border-control)",
              )}
            >
              {i + 1}
            </span>
          </span>
        ))}
        <span className="h-px min-w-1.5 flex-1 bg-(--semantic-color-border-control)" />
        <span className="grid size-3 shrink-0 place-items-center rounded-full border border-(--semantic-color-text-primary)">
          <span className="size-1.5 rounded-full bg-(--semantic-color-text-primary)" />
        </span>
      </span>
      {actions.size > 0 && (
        <span className="flex flex-wrap gap-1.5">
          {OUTCOMES.filter((o) => actions.has(o.key)).map((o) => (
            <span key={o.key} className="inline-flex items-center gap-1 rounded-(--semantic-radius-pill) bg-(--semantic-color-surface-sunken) px-2 py-px text-xs text-muted-foreground">
              <o.icon className="size-3" aria-hidden />
              {o.label}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/** 卡券式字段：小字标签在上、数值在下 */
function PassFields({ fields, className }: { fields: Array<[string, string]>; className?: string }) {
  return (
    <span className={cn("grid gap-x-4 gap-y-2", className)} role="list">
      {fields.map(([k, v]) => (
        <span key={k} className="grid min-w-0 gap-0.5" role="listitem">
          <span className="text-xs text-muted-foreground">{k}</span>
          <span className="truncate text-sm font-semibold tabular-nums">{v}</span>
        </span>
      ))}
    </span>
  );
}

function GroupHeader({ stage, count, toggle }: { stage: QaStage; count: number; toggle?: { expanded: boolean; onToggle: () => void } }) {
  const Icon = STAGE_ICON[stage];
  return (
    <div className="flex min-h-6 items-center gap-2">
      <Icon className="size-4 shrink-0" style={{ color: STAGE_TONE[stage] }} aria-hidden />
      <h3 className="font-semibold">{STAGE_NAME[stage]}</h3>
      <span className="text-sm text-muted-foreground tabular-nums">{count} 张</span>
      {toggle && (
        <button
          type="button"
          onClick={toggle.onToggle}
          aria-expanded={toggle.expanded}
          className="focus-ring ml-2 inline-flex min-h-6 items-center gap-1 rounded-sm text-xs font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline"
        >
          {toggle.expanded ? <ChevronsDownUpIcon className="size-3.5" aria-hidden /> : <ChevronsUpDownIcon className="size-3.5" aria-hidden />}
          {toggle.expanded ? "叠起来" : "全部展开"}
        </button>
      )}
    </div>
  );
}

/** 整个卡包：量出列数，把列分给有卡的阶段 */
export function WalletDeck({ cards, onOpen }: { cards: WalletItem[]; onOpen: (id: string) => void }) {
  const [cols, ref] = useDeckColumns();
  const groups = STAGE_ORDER.map((stage) => ({ stage, cards: cards.filter((c) => c.stage === stage) })).filter((g) => g.cards.length > 0);
  const spans = allotColumns(
    groups.map((g) => g.cards.length),
    cols,
  );
  return (
    <div ref={ref} className="grid items-start gap-x-6 gap-y-8" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      <style>{`::view-transition-group(.kb-card){animation-duration:var(--semantic-motion-duration-base);animation-timing-function:var(--semantic-motion-easing-standard)}@media (prefers-reduced-motion: reduce){::view-transition-group(*){animation-name:none}}`}</style>
      {groups.map((g, i) => (
        <WalletGroup key={g.stage} stage={g.stage} cards={g.cards} columns={spans[i]} onOpen={onOpen} />
      ))}
    </div>
  );
}

/** 一个阶段的卡，占 columns 列（不传时一列） */
export function WalletGroup({ stage, cards, columns = 1, onOpen }: { stage: QaStage; cards: WalletItem[]; columns?: number; onOpen: (id: string) => void }) {
  // 没点过开关时：一行摆得下就摊开，摆不下叠着；点过以后按用户选的来
  const [choice, setChoice] = useState<boolean | null>(null);
  const expanded = choice ?? cards.length <= columns;
  const scope = useRef<HTMLUListElement>(null);
  // 叠着时分几摞：每摞至少两张，不超过分到的列数
  const stacks = Math.max(1, Math.min(columns, Math.floor(cards.length / 2)));
  const peek = STACK_PEEK * stacks;
  const shown = expanded ? cards : cards.slice(0, peek);
  const depth = Math.ceil(shown.length / stacks);
  const rest = cards.length - shown.length;
  const toggle = (next: boolean, after?: () => void) => withViewTransition(scope.current, () => setChoice(next), after);
  return (
    <section className="flex min-w-0 flex-col gap-3" style={{ gridColumn: `span ${columns}` }} aria-label={`${STAGE_NAME[stage]}的经验卡`}>
      <GroupHeader stage={stage} count={cards.length} toggle={cards.length > 1 ? { expanded, onToggle: () => toggle(!expanded) } : undefined} />
      {/* 摊开按行排；叠着按列排，一列一摞，DOM 顺序不变，开关前后是同一批节点（MOTION-072） */}
      <ul
        ref={scope}
        className={cn("grid gap-x-6", expanded ? "gap-y-3" : "grid-flow-col pb-24")}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: expanded ? undefined : `repeat(${depth}, auto)` }}
      >
        {shown.map((c, i) => (
          <li
            key={c.id}
            // 叠着时后一张压住前一张的下半截，只露卡头；悬停或键盘聚焦一张，同一摞里压在它上面的卡整体往下让开。
            // 减少动态效果时悬停不让位，键盘聚焦直接到位。li 是悬停的承载者，自己不动；动的是里面的卡面（INT-018）
            className={cn(
              "group/item relative transition-[translate] duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) motion-reduce:transition-none",
              !expanded && STACK_PEER[Math.floor(i / depth)],
              !expanded && i % depth > 0 && "-mt-[11.25rem]",
            )}
            style={{ zIndex: (i % depth) + 1, viewTransitionName: "match-element", viewTransitionClass: "kb-card" }}
          >
            <WalletCard card={c} onOpen={() => onOpen(c.id)} />
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button
          type="button"
          onClick={() => toggle(true, focusCard(cards[peek]?.id))}
          className="focus-ring min-h-6 self-start rounded-sm text-sm font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline"
        >
          还有 {rest} 张，全部展开
        </button>
      )}
    </section>
  );
}

function WalletCard({ card, onOpen }: { card: WalletItem; onOpen: () => void }) {
  const Icon = STAGE_ICON[card.stage];
  const s = card.stats ? successOf(card.stats) : null;
  const products = productsText(card.products);
  // 卡包里只标不是「生效中」的卡，免得每张都挂同一个标签
  const state = cardStateOf(card);
  // 名字取卡面上的字，标题排最前，照着屏幕说标题就能选中这张卡；未看标记在名字里读成整句「AI 改过，还没人看过」，按名字能找到这张卡；
  // 状态标签在名字里照字读出；成功率的原始数放进描述
  const note = s?.hint ?? "";
  return (
    <button id={`card-btn-${card.id}`} type="button" onClick={onOpen} aria-describedby={`card-desc-${card.id}`} className="focus-ring block w-full rounded-(--semantic-radius-lg) text-left">
      <span className="flex h-60 flex-col overflow-hidden rounded-(--semantic-radius-lg) border border-(--semantic-color-border-control) bg-(--semantic-color-surface-raised) transition-[translate,border-color] duration-(--semantic-motion-duration-fast) ease-(--semantic-motion-easing-standard) group-hover/item:-translate-y-1 group-hover/item:border-(--semantic-color-text-link) motion-reduce:transition-none motion-reduce:group-hover/item:translate-y-0">
        {/* 卡头：叠起来时只露这一条，所以标题、阶段和成功率都在这里 */}
        <span className="flex h-15 shrink-0 items-center gap-3 px-4" style={{ background: STAGE_SOFT[card.stage] }}>
          <span className="grid size-8 shrink-0 place-items-center rounded-full" style={{ background: STAGE_STRONG[card.stage] }}>
            <Icon className="size-4" style={{ color: STAGE_TONE[card.stage] }} aria-hidden />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate leading-5 font-semibold">{card.title}</span>
            <span className="flex min-w-0 items-center gap-1.5">
              {state !== "live" && <StateTag state={state} />}
              {card.agentUnseen && (
                <>
                  {/* 徽章只给眼睛看；名字里的整句由紧邻的 sr-only 提供，不能拆成两个节点，否则名字里会被空格断开 */}
                  <span className="flex shrink-0" aria-hidden>
                    <AiBadge />
                  </span>
                  <span className="sr-only">AI 改过，还没人看过</span>
                </>
              )}
              <span className="truncate text-xs text-muted-foreground">
                {STAGE_NAME[card.stage]} · {products}
              </span>
            </span>
          </span>
          {card.stats && <SuccessRing stats={card.stats} />}
        </span>
        <span className="flex min-h-0 flex-1 flex-col gap-3 px-4 pt-3 pb-3 *:shrink-0">
          <span className="line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {card.conditionMode === "all" ? "全部满足：" : "满足任一："}
            {card.conditions.join("；")}
          </span>
          <MiniFlow card={card} />
          <PassFields
            className={cn("mt-auto border-t border-dashed border-(--semantic-color-border-control) pt-2", card.stats ? "grid-cols-3" : "grid-cols-2")}
            fields={[
              ["步骤", `${card.steps.length} 步`],
              ["问答", `${qaCount(card)} 条`],
              ...(card.stats ? [["30 天调用", `${card.stats.calls} 次`] as [string, string]] : []),
            ]}
          />
        </span>
      </span>
      <span id={`card-desc-${card.id}`} hidden>
        {note}
      </span>
    </button>
  );
}

"use client";

// 经验卡卡包（PAGE-RECEPTION-KB 经验卡页签，API-KB-029）：按售前、售中、售后、全部阶段各叠一摞，像手机钱包，叠着时只露卡头，
// 悬停或键盘聚焦一张，压在上面的卡往下让开；每摞默认最多叠 6 张。卡面：色带卡头（阶段图标、标题、产品、AI 改过、成功率环）→
// 调用条件 → 流程缩略（步骤圆点与分支去向）→ 底部三项（步骤数、问答数、30 天调用）
import { ChevronsDownUpIcon, ChevronsUpDownIcon, HeadsetIcon, LayersIcon, ShoppingBagIcon, TicketIcon, TruckIcon, Undo2Icon, WrenchIcon } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CARD_SUCCESS_MIN_SAMPLE, cardSuccessRate, type CardStats, type ExperienceCard } from "@/contracts/cards";
import type { QaStage } from "@/contracts/knowledge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { productsText } from "./qa-ui";

export const STAGE_ORDER: QaStage[] = ["presale", "insale", "aftersale", "any"];
export const STAGE_NAME: Record<QaStage, string> = { presale: "售前", insale: "售中", aftersale: "售后", any: "全部阶段" };
/** 每个阶段一种卡头颜色（取图表色与装饰色，不用主色） */
export const STAGE_TONE: Record<QaStage, string> = {
  presale: "var(--semantic-color-data-viz-series-2)",
  insale: "var(--semantic-color-data-viz-series-3)",
  aftersale: "var(--semantic-color-data-viz-series-1)",
  any: "var(--semantic-color-surface-decorative)",
};
export const STAGE_ICON: Record<QaStage, React.ComponentType<{ className?: string; style?: React.CSSProperties }>> = {
  presale: ShoppingBagIcon,
  insale: TruckIcon,
  aftersale: WrenchIcon,
  any: LayersIcon,
};
/** 阶段色调成浅底：卡头色带、详情卡头共用 */
export const tint = (stage: QaStage, pct: number) => `color-mix(in srgb, ${STAGE_TONE[stage]} ${pct}%, var(--semantic-color-surface-raised))`;
/** 一叠最多先叠几张，其余点「全部展开」再看 */
const STACK_PEEK = 6;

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

export const qaCount = (c: Pick<ExperienceCard, "steps">) => new Set(c.steps.flatMap((s) => s.qaIds)).size;

export function AiBadge() {
  return <span className="shrink-0 rounded-(--semantic-radius-sm) bg-(--semantic-color-surface-inverse) px-1.5 py-px text-xs font-semibold text-(--semantic-color-text-on-inverse)">AI 改过</span>;
}

/** 成功率环：环内写百分数，外圈按同比例画满；样本不足时只写字。悬停看原始数（读屏从卡的名字里读到同一句） */
function SuccessRing({ stats }: { stats: CardStats }) {
  const s = successOf(stats);
  const r = 15;
  const len = 2 * Math.PI * r;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {s.rate === null ? (
          <span className="shrink-0 text-xs text-(--semantic-color-text-secondary)" aria-hidden>
            样本不足
          </span>
        ) : (
          <span className="relative grid size-10 shrink-0 place-items-center" aria-hidden>
            <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90">
              <circle cx="18" cy="18" r={r} fill="none" stroke="var(--semantic-color-border-subtle)" strokeWidth="3" />
              <circle cx="18" cy="18" r={r} fill="none" stroke="var(--semantic-color-text-link)" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${len * s.rate} ${len}`} />
            </svg>
            <span className="text-[0.6875rem] font-semibold tabular-nums">{s.text}</span>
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
] as const;

/** 流程缩略：开始点 → 每一步一个编号圆点（有分支的描强调色边）→ 结束圈；下面列出分支会走到哪 */
function MiniFlow({ card }: { card: ExperienceCard }) {
  const actions = new Set(card.steps.flatMap((s) => s.branches.map((b) => b.action)));
  return (
    <span className="grid gap-1.5" aria-hidden>
      <span className="flex items-center">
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
            <span key={o.key} className="inline-flex items-center gap-1 rounded-(--semantic-radius-pill) bg-(--semantic-color-surface-sunken) px-2 py-px text-xs text-(--semantic-color-text-secondary)">
              <o.icon className="size-3" />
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
          <span className="text-xs text-(--semantic-color-text-secondary)">{k}</span>
          <span className="truncate text-sm font-semibold tabular-nums">{v}</span>
        </span>
      ))}
    </span>
  );
}

function GroupHeader({ stage, count, toggle }: { stage: QaStage; count: number; toggle?: { expanded: boolean; onToggle: () => void } }) {
  return (
    <div className="flex items-center gap-2">
      <span className="size-2.5 rounded-full" style={{ background: STAGE_TONE[stage] }} aria-hidden />
      <h3 className="font-semibold">{STAGE_NAME[stage]}</h3>
      <span className="text-sm text-(--semantic-color-text-secondary) tabular-nums">{count} 张</span>
      {toggle && (
        <button
          type="button"
          onClick={toggle.onToggle}
          aria-expanded={toggle.expanded}
          className="focus-ring ml-auto inline-flex items-center gap-1 rounded-sm text-xs font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline"
        >
          {toggle.expanded ? <ChevronsDownUpIcon className="size-3.5" aria-hidden /> : <ChevronsUpDownIcon className="size-3.5" aria-hidden />}
          {toggle.expanded ? "叠起来" : "全部展开"}
        </button>
      )}
    </div>
  );
}

/** 一个阶段的一摞卡 */
export function WalletGroup({ stage, cards, onOpen }: { stage: QaStage; cards: ExperienceCard[]; onOpen: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const scope = useRef<HTMLUListElement>(null);
  const shown = expanded ? cards : cards.slice(0, STACK_PEEK);
  const rest = cards.length - shown.length;
  const toggle = (next: boolean, after?: () => void) => withViewTransition(scope.current, () => setExpanded(next), after);
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={`${STAGE_NAME[stage]}的经验卡`}>
      <style>{`::view-transition-group(.kb-card){animation-duration:var(--semantic-motion-duration-base);animation-timing-function:var(--semantic-motion-easing-standard)}@media (prefers-reduced-motion: reduce){::view-transition-group(*){animation-name:none}}`}</style>
      <GroupHeader stage={stage} count={cards.length} toggle={cards.length > 1 ? { expanded, onToggle: () => toggle(!expanded) } : undefined} />
      <ul ref={scope} className={cn("flex flex-col", !expanded && cards.length > 1 && "pb-24")}>
        {shown.map((c, i) => (
          <li
            key={c.id}
            // 叠着时后一张压住前一张的下半截，只露卡头；悬停或键盘聚焦一张，压在它上面的卡整体往下让开，露出整张。
            // li 是悬停的承载者，自己不动；动的是里面的卡面（INT-018）
            className={cn(
              "peer group/item relative transition-[translate] duration-(--semantic-motion-duration-base) ease-(--semantic-motion-easing-standard) motion-reduce:transition-none",
              i > 0 && (expanded ? "mt-3" : "-mt-[11.25rem]"),
              !expanded && "peer-hover:translate-y-24 peer-has-[:focus-visible]:translate-y-24",
            )}
            style={{ zIndex: i + 1, viewTransitionName: "match-element", viewTransitionClass: "kb-card" }}
          >
            <WalletCard card={c} onOpen={() => onOpen(c.id)} />
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button
          type="button"
          onClick={() => toggle(true, focusCard(cards[STACK_PEEK]?.id))}
          className="focus-ring self-start rounded-sm text-sm font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline"
        >
          还有 {rest} 张，全部展开
        </button>
      )}
    </section>
  );
}

function WalletCard({ card, onOpen }: { card: ExperienceCard; onOpen: () => void }) {
  const Icon = STAGE_ICON[card.stage];
  const s = successOf(card.stats);
  const products = productsText(card.products);
  const label = [card.title, card.agentUnseen ? "AI 改过，还没人看过" : null, card.status === "archived" ? "已下架" : null, s.hint].filter(Boolean).join("，");
  return (
    <button id={`card-btn-${card.id}`} type="button" onClick={onOpen} aria-label={label} className="focus-ring block w-full rounded-(--semantic-radius-lg) text-left">
      <span className="flex h-60 flex-col overflow-hidden rounded-(--semantic-radius-lg) border border-(--semantic-color-border-control) bg-(--semantic-color-surface-raised) transition-[translate,border-color] duration-(--semantic-motion-duration-fast) ease-(--semantic-motion-easing-standard) group-hover/item:-translate-y-1 group-hover/item:border-(--semantic-color-text-link) motion-reduce:transition-none motion-reduce:group-hover/item:translate-y-0">
        {/* 卡头：叠起来时只露这一条，所以标题、阶段和成功率都在这里 */}
        <span className="flex h-15 shrink-0 items-center gap-3 px-4" style={{ background: tint(card.stage, 16) }}>
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-(--semantic-color-surface-raised)">
            <Icon className="size-4" style={{ color: STAGE_TONE[card.stage] }} aria-hidden />
          </span>
          <span className="grid min-w-0 flex-1">
            <span className="truncate font-semibold">{card.title}</span>
            <span className="truncate text-xs text-(--semantic-color-text-secondary)">
              {STAGE_NAME[card.stage]} · {products}
            </span>
          </span>
          {card.agentUnseen && <AiBadge />}
          <SuccessRing stats={card.stats} />
        </span>
        <span className="flex min-h-0 flex-1 flex-col gap-3 px-4 pt-3 pb-3 *:shrink-0">
          <span className="line-clamp-2 text-sm text-(--semantic-color-text-secondary) [overflow-wrap:anywhere]">
            {card.conditionMode === "all" ? "全部满足：" : "满足任一："}
            {card.conditions.join("；")}
          </span>
          <MiniFlow card={card} />
          <PassFields
            className="mt-auto grid-cols-3 border-t border-dashed border-(--semantic-color-border-control) pt-2"
            fields={[
              ["步骤", `${card.steps.length} 步`],
              ["问答", `${qaCount(card)} 条`],
              ["30 天调用", `${card.stats.calls} 次`],
            ]}
          />
        </span>
      </span>
    </button>
  );
}

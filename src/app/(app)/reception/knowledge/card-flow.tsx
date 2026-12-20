"use client";

// 经验卡详情里的流程图（PAGE-RECEPTION-KB 详情流程图，API-KB-031）：黑点开始 → 每一步一个方框 → 分支条件写在连线上，去向是另一步、转人工或建工单 → 走完到结束圈。
// 排版交给 elkjs（分层布局、直角连线、连线标签避让）：节点与标签先在隐藏层里量出尺寸，再交给 elk 算坐标；点方框看这一步的全文、分支与调取的问答。
// 改前改后对比时传 marks，给步骤方框标「改动 / 新增 / 删掉」
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode, ElkPoint } from "elkjs/lib/elk-api";
import { HeadsetIcon, MessageCircleQuestionIcon, TicketIcon } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CardBranch, CardStep } from "@/contracts/cards";
import type { QuickReplyLang } from "@/contracts/reception";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../wb/wb-shared";
import { STEP_MARK_LABEL, branchThen, type StepMark, type StepMarks } from "./card-diff";

/** 流程图里一条问答：第一个问法与状态（下架、未发布的写在后面） */
export type FlowQa = { id: string; question: string; status: string; langs: QuickReplyLang[] };

const elk = new ELK();
const LAYOUT: Record<string, string> = {
  "elk.algorithm": "layered",
  "elk.direction": "DOWN",
  "elk.edgeRouting": "ORTHOGONAL",
  "elk.padding": "[top=4,left=4,bottom=4,right=4]",
  "elk.spacing.nodeNode": "36",
  "elk.spacing.edgeNode": "20",
  "elk.spacing.edgeEdge": "14",
  "elk.spacing.edgeLabel": "4",
  "elk.layered.spacing.nodeNodeBetweenLayers": "34",
  "elk.layered.spacing.edgeNodeBetweenLayers": "16",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
  "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
};
/** 整张图最多缩到这个比例（手机宽度放宽一些），再窄就左右滑动，免得字小到看不清 */
const MIN_SCALE = 0.85;
const MIN_SCALE_NARROW = 0.72;

type Outcome = "handoff" | "ticket";
type GraphNode =
  | { id: "start"; kind: "start" }
  | { id: "end"; kind: "end" }
  | { id: Outcome; kind: Outcome }
  | { id: string; kind: "step"; n: number; step: CardStep };
type GraphEdge = { id: string; from: string; to: string; label?: string };

const OUTCOME_LABEL: Record<Outcome, string> = { handoff: "转人工", ticket: "建工单" };
const OUTCOME_ICON = { handoff: HeadsetIcon, ticket: TicketIcon } as const;

const branchTarget = (b: CardBranch) => (b.action === "goto" ? `s${b.goto}` : b.action);
const qaStatusText = (s: string) => (s === "published" ? "" : s === "archived" ? "（已下架）" : "（未发布）");

/** 卡的步骤 → 图：开始 → 第 1 步；每个分支一条带条件的线；没走分支就顺到下一步，最后一步顺到结束 */
function toGraph(steps: CardStep[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [{ id: "start", kind: "start" }, ...steps.map((step, i) => ({ id: `s${i + 1}`, kind: "step" as const, n: i + 1, step }))];
  const edges: GraphEdge[] = [{ id: "e-start", from: "start", to: "s1", label: "命中调用条件" }];
  const outcomes = new Set<Outcome>();
  steps.forEach((s, i) => {
    s.branches.forEach((b, j) => {
      if (b.action === "handoff" || b.action === "ticket") outcomes.add(b.action);
      edges.push({ id: `e-${i + 1}-${j}`, from: `s${i + 1}`, to: branchTarget(b), label: b.when });
    });
    edges.push({ id: `e-${i + 1}-next`, from: `s${i + 1}`, to: i + 1 < steps.length ? `s${i + 2}` : "end", label: s.branches.length ? "其他情况" : undefined });
  });
  for (const o of ["ticket", "handoff"] as const) if (outcomes.has(o)) nodes.push({ id: o, kind: o });
  nodes.push({ id: "end", kind: "end" });
  return { nodes, edges };
}

type Size = { w: number; h: number };
type Placed = { x: number; y: number; w: number; h: number };
type Layout = { width: number; height: number; nodes: Map<string, Placed>; edges: Array<{ id: string; points: ElkPoint[]; label?: Placed & { text: string } }> };

export function FlowChart({
  steps,
  qa,
  onOpenQa,
  compact = false,
  label = "处理流程图",
  marks,
}: {
  steps: CardStep[];
  /** 问答 ID → 问法；查不到的（已删除）不列 */
  qa: (id: string) => FlowQa | undefined;
  /** 不传时问答弹层里不给「在问答里打开」（写卡预览里不离开弹窗） */
  onOpenQa?: (id: string) => void;
  compact?: boolean;
  label?: string;
  /** 第几步（从 1 起）→ 改动 / 新增 / 删掉 */
  marks?: StepMarks;
}) {
  const graph = useMemo(() => toGraph(steps), [steps]);
  const measure = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [avail, setAvail] = useState(0);
  // 对比时两张图同屏，箭头标记各用各的 id
  const arrow = `flow-arrow-${useId().replace(/:/g, "")}`;
  // 手机宽度用窄方框，整张图尽量不用左右滑
  const narrow = avail > 0 && avail < 420;
  const nodeWidth = narrow ? 168 : compact ? 208 : 248;
  const ready = avail > 0;
  const qaOf = (s: CardStep) => s.qaIds.map(qa).filter((q): q is FlowQa => Boolean(q));

  // 量尺寸 → elk 排版；字体加载完再量，换卡、换宽度时重排
  useLayoutEffect(() => {
    let alive = true;
    if (!ready) return;
    const run = async () => {
      await document.fonts?.ready;
      const box = measure.current;
      if (!box || !alive) return;
      const size = (key: string): Size => {
        const el = box.querySelector<HTMLElement>(`[data-measure="${key}"]`);
        return { w: Math.ceil(el?.offsetWidth ?? 0), h: Math.ceil(el?.offsetHeight ?? 0) };
      };
      const children: ElkNode[] = graph.nodes.map((n) => {
        const s = size(n.id);
        return { id: n.id, width: s.w, height: s.h };
      });
      const edges: ElkExtendedEdge[] = graph.edges.map((e) => {
        const s = e.label ? size(`label-${e.id}`) : null;
        return { id: e.id, sources: [e.from], targets: [e.to], labels: s ? [{ id: `l-${e.id}`, text: e.label, width: s.w, height: s.h }] : [] };
      });
      const out: ElkNode = await elk.layout({ id: "root", layoutOptions: LAYOUT, children, edges });
      if (!alive) return;
      const nodes = new Map<string, Placed>();
      for (const c of out.children ?? []) nodes.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 });
      setLayout({
        width: out.width ?? 0,
        height: out.height ?? 0,
        nodes,
        edges: (out.edges ?? []).map((e) => {
          const sec = e.sections?.[0];
          const l = e.labels?.[0];
          return {
            id: e.id,
            points: sec ? [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint] : [],
            label: l ? { x: l.x ?? 0, y: l.y ?? 0, w: l.width ?? 0, h: l.height ?? 0, text: l.text ?? "" } : undefined,
          };
        }),
      });
    };
    run();
    return () => {
      alive = false;
    };
  }, [graph, nodeWidth, narrow, ready]);

  // 可用宽度变了（窗口、对比栏）就重算缩放
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setAvail(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = layout && avail ? Math.max(narrow ? MIN_SCALE_NARROW : MIN_SCALE, Math.min(1, avail / layout.width)) : 1;

  return (
    <div className="relative min-w-0">
      {/* 量尺寸用的隐藏层：和正式渲染同一套组件、同一宽度 */}
      <div ref={measure} className="pointer-events-none invisible absolute top-0 left-0 -z-10" aria-hidden>
        {graph.nodes.map((n) => (
          <div key={n.id} data-measure={n.id} className="w-max">
            <NodeFace node={n} width={nodeWidth} qaCount={n.kind === "step" ? qaOf(n.step).length : 0} mark={n.kind === "step" ? marks?.[n.n] : undefined} />
          </div>
        ))}
        {graph.edges.map((e) => e.label && <EdgeLabel key={e.id} data-measure={`label-${e.id}`} text={e.label} narrow={narrow} />)}
      </div>

      <div ref={frame} className="overflow-x-auto overscroll-x-contain [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin]">
        {!layout ? (
          <Skeleton className="mx-auto h-72 w-full max-w-sm" aria-label="正在排版流程图" />
        ) : (
          <div className="mx-auto" style={{ width: layout.width * scale, height: layout.height * scale }}>
            <div role="group" aria-label={label} className="relative origin-top-left" style={{ width: layout.width, height: layout.height, transform: `scale(${scale})` }}>
              <svg className="absolute inset-0 overflow-visible" width={layout.width} height={layout.height} aria-hidden>
                <defs>
                  <marker id={arrow} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M0 0 L10 5 L0 10 z" fill="var(--semantic-color-text-secondary)" />
                  </marker>
                </defs>
                {layout.edges.map((e) => (
                  <path key={e.id} d={pathOf(e.points)} fill="none" stroke="var(--semantic-color-text-secondary)" strokeWidth={1.25} strokeLinejoin="round" markerEnd={`url(#${arrow})`} />
                ))}
              </svg>
              {layout.edges.map(
                (e) =>
                  e.label && (
                    <div key={e.id} className="absolute" style={{ left: e.label.x, top: e.label.y, width: e.label.w, height: e.label.h }} aria-hidden>
                      <EdgeLabel text={e.label.text} narrow={narrow} />
                    </div>
                  ),
              )}
              {graph.nodes.map((n) => {
                const p = layout.nodes.get(n.id);
                if (!p) return null;
                return (
                  <div key={n.id} className="absolute" style={{ left: p.x, top: p.y, width: p.w, height: p.h }}>
                    {n.kind === "step" ? <StepPopover node={n} items={qaOf(n.step)} width={nodeWidth} onOpenQa={onOpenQa} mark={marks?.[n.n]} /> : <NodeFace node={n} width={nodeWidth} qaCount={0} />}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 读屏用的文字版：步骤与每个分支的去向 */}
      <ol className="sr-only" aria-label={`${label}（文字版）`}>
        {steps.map((s, i) => (
          <li key={i}>
            第 {i + 1} 步{marks?.[i + 1] ? `（${STEP_MARK_LABEL[marks[i + 1]!]}）` : ""}：{s.text}
            {s.branches.map((b, j) => (
              <span key={j}>
                ；如果{b.when}，{branchThen(b)}
              </span>
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}

function pathOf(points: ElkPoint[]) {
  return points.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ");
}

function EdgeLabel({ text, narrow, ...rest }: { text: string; narrow: boolean; "data-measure"?: string }) {
  return (
    <span
      {...rest}
      className={cn("block w-max bg-(--semantic-color-surface-raised) px-1 text-xs leading-4 text-muted-foreground [overflow-wrap:anywhere]", narrow ? "max-w-28" : "max-w-36")}
    >
      {text}
    </span>
  );
}

/** 方框本身的样子；量尺寸与正式渲染共用，保证量到的就是画出来的 */
function NodeFace({ node, width, qaCount, mark }: { node: GraphNode; width: number; qaCount: number; mark?: StepMark }) {
  if (node.kind === "start") return <span className="block size-3.5 rounded-full bg-(--semantic-color-text-primary)" />;
  if (node.kind === "end")
    return (
      <span className="flex items-center gap-1.5 pr-1">
        <span className="grid size-5 place-items-center rounded-full border-2 border-(--semantic-color-text-primary)">
          <span className="size-2.5 rounded-full bg-(--semantic-color-text-primary)" />
        </span>
        <span className="text-xs text-muted-foreground">处理完成</span>
      </span>
    );
  if (node.kind !== "step") {
    const Icon = OUTCOME_ICON[node.kind];
    return (
      <span className="inline-flex items-center gap-1.5 rounded-(--semantic-radius-pill) bg-(--semantic-color-dashboard-amber-strong) px-3 py-1.5 text-sm font-semibold whitespace-nowrap text-(--semantic-color-dashboard-amber-text)">
        <Icon className="size-4" aria-hidden />
        {OUTCOME_LABEL[node.kind]}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "relative flex gap-2 rounded-(--semantic-radius-md) border px-3 pt-3 pb-2.5 text-left",
        mark === "changed" || mark === "added"
          ? "border-(--semantic-color-text-link) bg-accent"
          : mark === "removed"
            ? "border-dashed border-(--semantic-color-border-control) bg-(--semantic-color-surface-raised) text-muted-foreground"
            : "border-(--semantic-color-border-control) bg-(--semantic-color-surface-sunken)",
      )}
      style={{ width }}
    >
      {mark && (
        <span
          className={cn(
            "absolute -top-2.5 left-2 rounded-(--semantic-radius-pill) border bg-(--semantic-color-surface-raised) px-1.5 py-px text-xs font-semibold",
            mark === "removed" ? "border-(--semantic-color-border-control) text-muted-foreground" : "border-(--semantic-color-text-link) text-(--semantic-color-text-link)",
          )}
        >
          {STEP_MARK_LABEL[mark]}
        </span>
      )}
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-(--semantic-color-surface-raised) text-xs font-semibold tabular-nums">{node.n}</span>
      <span className="line-clamp-4 min-w-0 text-sm leading-5 [overflow-wrap:anywhere]">{node.step.text}</span>
      <span
        className={cn(
          "absolute -top-2.5 right-2 inline-flex items-center gap-1 rounded-(--semantic-radius-pill) border px-1.5 py-px text-xs tabular-nums",
          qaCount
            ? "border-(--semantic-color-border-control) bg-(--semantic-color-surface-raised) font-semibold text-(--semantic-color-text-link)"
            : "border-(--semantic-color-border-subtle) bg-(--semantic-color-surface-raised) text-muted-foreground",
        )}
      >
        <MessageCircleQuestionIcon className="size-3" aria-hidden />
        {qaCount ? `问答 ${qaCount}` : "无问答"}
      </span>
    </span>
  );
}

/** 点方框：这一步的全文、分支与调取的问答 */
function StepPopover({ node, items, width, onOpenQa, mark }: { node: Extract<GraphNode, { kind: "step" }>; items: FlowQa[]; width: number; onOpenQa?: (id: string) => void; mark?: StepMark }) {
  const { n, step } = node;
  // 按钮名称取方框上看得见的字（序号、步骤、问答数），语音控制照着屏幕念就能选中；第几步、问答数的完整说法和「点开看详情」放进描述
  const hint = useId();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="focus-ring block rounded-(--semantic-radius-md) text-left [&>span]:transition-colors [&>span]:duration-(--semantic-motion-duration-fast) hover:[&>span]:border-(--semantic-color-text-link) hover:[&>span]:bg-(--semantic-color-surface-warm) data-[state=open]:[&>span]:border-(--semantic-color-text-link) data-[state=open]:[&>span]:bg-(--semantic-color-surface-warm)"
          aria-describedby={hint}
        >
          <NodeFace node={node} width={width} qaCount={items.length} mark={mark} />
        </button>
      </PopoverTrigger>
      <span id={hint} hidden>
        第 {n} 步{mark ? `（${STEP_MARK_LABEL[mark]}）` : ""}，{items.length ? `调取问答 ${items.length} 条` : "没有调取问答"}，点开看详情
      </span>
      <PopoverContent align="start" sideOffset={8} className="w-[min(26rem,calc(100vw-2rem))] p-0">
        <div className="grid gap-2 border-b border-border px-4 py-3">
          <p className="text-xs text-muted-foreground">第 {n} 步</p>
          <p className="font-medium [overflow-wrap:anywhere]">{step.text}</p>
          {step.branches.length > 0 && (
            <ul className="grid gap-1 text-sm">
              {step.branches.map((b, j) => (
                <li key={j} className="text-muted-foreground [overflow-wrap:anywhere]">
                  如果{b.when} → <span className="font-semibold text-(--semantic-color-text-primary)">{branchThen(b)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <section className="grid max-h-[min(22rem,60vh)] gap-1 overflow-y-auto px-4 py-3 [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin]" aria-label="调取的问答">
          <h4 className="text-xs font-semibold text-muted-foreground">调取的问答（{items.length}）</h4>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">这一步没有调取问答，AI 只按步骤说明回复。</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((q) => (
                <li key={q.id} className="grid gap-1 py-2.5">
                  <p className="text-sm font-semibold [overflow-wrap:anywhere]">
                    {q.question}
                    <span className="font-normal text-muted-foreground">{qaStatusText(q.status)}</span>
                  </p>
                  {q.langs.length > 0 && <p className="text-xs text-muted-foreground">另有{q.langs.map((l) => LANG_LABEL[l]).join("、")}版回复</p>}
                  {onOpenQa && (
                    <button
                      type="button"
                      className="focus-ring justify-self-start rounded-sm text-xs font-semibold text-(--semantic-color-text-link) underline-offset-4 hover:underline"
                      onClick={() => onOpenQa(q.id)}
                    >
                      在问答里打开
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </PopoverContent>
    </Popover>
  );
}

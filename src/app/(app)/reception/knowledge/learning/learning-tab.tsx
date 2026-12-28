"use client";

// 学习任务列表（PAGE-KNOWLEDGE「待审核」各分组与员工「待我确认」，API-KB-038）：客服提交的、Agent 挑的与按卡体检的学习任务；点一条在右侧抽屉里审核（?task=<id>）
import { useInfiniteQuery } from "@tanstack/react-query";
import { BotIcon, ClipboardCheckIcon, GraduationCapIcon, UserIcon } from "lucide-react";
import {
  DIAGNOSIS_LABEL,
  LEARNING_RESULT_LABEL,
  LEARNING_RESULTS,
  LEARNING_STATUS_LABEL,
  type LearningLane,
  type LearningList,
  type LearningResult,
  type LearningStatus,
  type LearningTask,
} from "@/contracts/cards";
import type { Me } from "@/contracts/auth";
import { KB_CONFIRM_TIMEOUT_BUSINESS_DAYS } from "@/contracts/kb-policy";
import { Facts } from "@/components/common/facts";
import { EmptyState, ErrorState, HintIcon, LoadingRows, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useUrlParams } from "../knowledge-ui";
import { LEARNING_ORIGIN_LABEL, LEARNING_ORIGIN_QS, LEARNING_ORIGINS, learningKey, originLabel, POLL_MS, type LearningOrigin } from "./learning-ui";

const pick = <T extends string>(v: string | null, all: readonly T[]): T | null => ((all as readonly string[]).includes(v ?? "") ? (v as T) : null);

const LANE_TEXT: Record<LearningLane, { title: string; hint: string; empty: string }> = {
  mine: {
    title: "学习任务",
    hint: "在你这里的：冲突、改已有卡没能自动生效、按卡体检、客服转来、超时转来、找不到会话处理人，和分析失败的。每条写了为什么在你这里。",
    empty: "没有要你处理的学习任务",
  },
  agents: {
    title: "客服确认中",
    hint: `新经验卡先交会话的处理人确认，超过 ${KB_CONFIRM_TIMEOUT_BUSINESS_DAYS} 个工作日没确认自动转给你；也可以点开「收回，我来发布」或「不发布」。`,
    empty: "没有在客服手里的学习任务",
  },
  done: { title: "已结束", hint: "已发布、无需更新和驳回的学习任务。", empty: "还没有结束的学习任务" },
};

/** 「待审核」里的学习任务分组（API-KB-038 lane=）：来源、结论筛选写在地址里（?lsource= ?lresult=） */
export function LearningTab({ me, lane }: { me: Me; lane: LearningLane }) {
  const { params, update } = useUrlParams();
  const source = pick<LearningOrigin>(params.get("lsource"), LEARNING_ORIGINS);
  const result = lane === "done" ? pick<LearningResult>(params.get("lresult"), LEARNING_RESULTS) : null;
  const qs = [`lane=${lane}`, source && LEARNING_ORIGIN_QS[source], result && `result=${result}`].filter(Boolean).join("&");
  const filtered = Boolean(source || result);
  const text = LANE_TEXT[lane];

  return (
    <Panel className="@container flex min-w-0 flex-col gap-4" aria-labelledby="kb-learning-title">
      <div className="flex flex-col gap-2 @3xl:flex-row @3xl:items-start @3xl:justify-between @3xl:gap-4">
        <div className="min-w-0">
          <div className="flex min-h-8 items-center gap-1.5">
            <h2 id="kb-learning-title" tabIndex={-1} className="type-section-title focus-visible:outline-none">
              {text.title}
            </h2>
            <HintIcon label={`${text.title}说明`}>{text.hint}</HintIcon>
          </div>
        </div>
        <div className="grid shrink-0 grid-cols-2 gap-2 @lg:flex">
          <Select value={source ?? "all"} onValueChange={(v) => update({ lsource: v === "all" ? null : v })}>
            <SelectTrigger size="sm" className="w-full @lg:w-32" aria-label="按来源筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部来源</SelectItem>
              {LEARNING_ORIGINS.map((s) => (
                <SelectItem key={s} value={s}>
                  {LEARNING_ORIGIN_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {lane === "done" && (
            <Select value={result ?? "all"} onValueChange={(v) => update({ lresult: v === "all" ? null : v })}>
              <SelectTrigger size="sm" className="w-full @lg:w-36" aria-label="按结论筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部结论</SelectItem>
                {LEARNING_RESULTS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {LEARNING_RESULT_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
      <TaskList
        me={me}
        qs={qs}
        empty={
          filtered ? (
            <EmptyState
              icon={GraduationCapIcon}
              title="没有符合筛选的学习任务"
              action={
                <Button variant="outline" onClick={() => update({ lsource: null, lresult: null })}>
                  清除筛选
                </Button>
              }
            />
          ) : (
            <EmptyState icon={GraduationCapIcon} title={text.empty} description={lane === "mine" ? "客服在工作台的会话里点「提交学习」，Agent 每天也会从已结束的会话里挑一些；需要你定的会出现在这里。" : undefined} />
          )
        }
      />
    </Panel>
  );
}

/** 学习任务列表：按 qs 取一页页的任务，keep 为真的才显示（员工的「你处理过、转走的」要去掉还在自己手里的） */
export function TaskList({ me, qs, empty, keep }: { me: Me; qs: string; empty: React.ReactNode; keep?: (t: LearningTask) => boolean }) {
  const { params, update } = useUrlParams();
  const list = useInfiniteQuery({
    queryKey: [...learningKey, "list", qs],
    queryFn: ({ pageParam }) => api.get<LearningList>(`/api/v1/knowledge/learning?${qs}${pageParam ? `${qs ? "&" : ""}cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // 有分析中的任务时 5 秒刷新一次，结果出来只更新这一行（INT-008）
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.items.some((t) => t.status === "analyzing")) ? POLL_MS : false),
  });
  const items = (list.data?.pages.flatMap((p) => p.items) ?? []).filter((t) => !keep || keep(t));
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (!list.data) return <LoadingRows rows={4} />;
  if (items.length === 0 && !list.hasNextPage) return <>{empty}</>;
  return (
    <>
      <ul className="flex flex-col">
        {items.map((t) => (
          <TaskRow key={t.id} t={t} me={me} active={params.get("task") === t.id} onOpen={() => update({ task: t.id }, "push")} />
        ))}
      </ul>
      {list.hasNextPage && (
        <Button variant="outline" size="sm" className="self-center" aria-disabled={list.isFetchingNextPage || undefined} onClick={() => !list.isFetchingNextPage && list.fetchNextPage()}>
          {list.isFetchingNextPage && <Spinner />}
          加载更多
        </Button>
      )}
    </>
  );
}

/** 状态：文字 + 图标或圆点，不只靠颜色（A11Y-001） */
export function TaskStatus({ status, className }: { status: LearningStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs whitespace-nowrap",
        status === "pending_review" ? "font-semibold text-(--semantic-color-text-link)" : status === "failed" ? "text-destructive" : status === "published" ? "text-(--semantic-color-feedback-success)" : "text-muted-foreground",
        className,
      )}
    >
      {status === "analyzing" ? <Spinner className="size-3.5" /> : <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {LEARNING_STATUS_LABEL[status]}
    </span>
  );
}

function TaskRow({ t, me, active, onOpen }: { t: LearningTask; me: Me; active: boolean; onOpen: () => void }) {
  const tz = me.active.timezone;
  const mineToConfirm = t.status === "pending_review" && t.assignee?.id === me.active.membershipId;
  const Icon = t.kind === "card_review" ? ClipboardCheckIcon : t.source === "agent" ? BotIcon : UserIcon;
  const picked = t.messages.filter((m) => m.selected && m.from === "buyer");
  const quote = (picked.at(-1) ?? t.messages.filter((m) => m.from === "buyer").at(-1))?.text ?? "";
  const who = t.conversation ? `${t.conversation.buyerName} · ${t.conversation.shopName}` : "会话已删除";
  return (
    <li data-tour={t.status === "pending_review" ? "kb-review-item" : undefined} className="border-b border-line last:border-0">
      <button type="button" onClick={onOpen} aria-current={active || undefined} className={cn("state-layer focus-ring flex w-full items-start gap-3 rounded-md px-2 py-3 text-left", active && "bg-(--semantic-color-surface-selected)")}>
        <Icon className="mt-1 size-4 shrink-0 text-muted-foreground" aria-label={originLabel(t)} />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          {/* 标题与状态同一行，状态只占这一行的右端，引文和来源用满整行 */}
          <span className="flex min-w-0 items-start justify-between gap-3">
            <span className="line-clamp-2 min-w-0 font-medium [overflow-wrap:anywhere]">{t.kind === "card_review" && t.targetCard ? `经验卡「${t.targetCard.title}」` : who}</span>
            <TaskStatus status={t.status} className="mt-1 shrink-0" />
          </span>
          {quote && <span className="line-clamp-2 text-sm [overflow-wrap:anywhere] @lg:line-clamp-1">「{quote}」</span>}
          <span className="text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
            <Facts
              items={[
                inTz(t.createdAt, tz, "MM-dd HH:mm"),
                `${originLabel(t)}${t.submittedByName ? `（${t.submittedByName}）` : ""}`,
                t.kind === "card_review" && t.evidence && `${t.evidence.draftIds.length} 个用例`,
                t.diagnosis && DIAGNOSIS_LABEL[t.diagnosis],
                t.result && LEARNING_RESULT_LABEL[t.result],
                t.mergedCount > 1 && `已合并同题 ${t.mergedCount} 段`,
              ]}
            />
          </span>
          {t.status === "pending_review" &&
            (t.assignee ? (
              <span className="text-xs text-muted-foreground tabular-nums">
                <Facts items={[mineToConfirm ? "交给你确认" : `交给 ${t.assignee.name} 确认`, t.waitingDays !== null && `已等 ${t.waitingDays} 个工作日`]} />
              </span>
            ) : t.leadReason ? (
              <span className="text-xs [overflow-wrap:anywhere] text-(--semantic-color-feedback-warning)">{t.leadReason}</span>
            ) : null)}
        </span>
      </button>
    </li>
  );
}

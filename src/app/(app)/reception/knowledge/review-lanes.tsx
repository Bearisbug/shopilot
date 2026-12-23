"use client";

// 「待审核」页签（PAGE-KNOWLEDGE，组长与管理员）：分六组写在地址里（?lane=mine|mods|sample|agents|versions|done，缺省 mine），每组带数量。
// 要你处理 = 在组长手里的学习任务 + 资料整理出的候选问答；提交来的修改 = 没有权限直接改的同事交来的（?item=<id> 直达）；抽查 = 客服确认发布、被抽中的卡；客服确认中 = 在客服手里的学习任务；
// 语言版本 = 客服补的 AI 判和主回复不一致、AI 补的、合并带来的，等人看过才生效的版本；已结束 = 已发布、已结束的学习任务
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { EyeIcon, ScanSearchIcon } from "lucide-react";
import type { Me } from "@/contracts/auth";
import type { CardList, ExperienceCard } from "@/contracts/cards";
import type { KnowledgeQaList } from "@/contracts/knowledge";
import { KB_SAMPLE_PERCENT } from "@/contracts/kb-policy";
import { Facts } from "@/components/common/facts";
import { EmptyState, ErrorState, HintIcon, LoadingRows, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { cardsKey } from "./cards-ui";
import { ModsLane } from "./check/changes";
import { useKbScope } from "./check/shared";
import { useUrlParams } from "./knowledge-ui";
import { LearningTab } from "./learning/learning-tab";
import { useLearningLanes } from "./learning/learning-ui";
import { qaKey } from "./qa-ui";
import { VariantReviewList } from "./qa-variant-review";
import { ReviewTab } from "./review-tab";

export const REVIEW_LANES = ["mine", "mods", "sample", "agents", "versions", "done"] as const;
export type ReviewLane = (typeof REVIEW_LANES)[number];
const LANE_LABEL: Record<ReviewLane, string> = { mine: "要你处理", mods: "提交来的修改", sample: "抽查", agents: "客服确认中", versions: "语言版本", done: "已结束" };

/** 候选问答待审核数与语言版本待审数：同一个请求（API-KB-014 的 counts、variantCounts 不受筛选影响） */
export function useQaReviewCounts() {
  const q = useQuery({ queryKey: [...qaKey, "pending-count"], queryFn: () => api.get<KnowledgeQaList>("/api/v1/knowledge/qa?status=pending&limit=1") });
  return q.data ? { candidates: q.data.counts.pending, variants: q.data.variantCounts.review } : undefined;
}

/** 抽查数：客服确认发布的卡数、抽中的、抽中还没看的（API-KB-029 的 sample 不受筛选影响） */
function useSampleCounts() {
  const q = useQuery({ queryKey: [...cardsKey, "unseen-count"], queryFn: () => api.get<CardList>("/api/v1/knowledge/cards?limit=1") });
  return q.data?.sample;
}

/** 「待审核」页签上的数字 = 要你处理（学习任务 + 候选问答）+ 语言版本 + 提交来的修改 */
export function useReviewBadge() {
  const lanes = useLearningLanes();
  const qa = useQaReviewCounts();
  const waiting = useKbScope().data?.waiting ?? 0;
  return lanes && qa ? lanes.mine + qa.candidates + qa.variants + waiting : undefined;
}

export function ReviewLanes({ me, onEdit, onReject, onGoDocs }: { me: Me; onEdit: (id: string) => void; onReject: (id: string) => void; onGoDocs: () => void }) {
  const { params, update } = useUrlParams();
  const raw = params.get("lane");
  const lane: ReviewLane = (REVIEW_LANES as readonly string[]).includes(raw ?? "") ? (raw as ReviewLane) : params.has("mine") ? "mods" : "mine";
  const lanes = useLearningLanes();
  const qa = useQaReviewCounts();
  const sample = useSampleCounts();
  const scope = useKbScope();
  const counts: Partial<Record<ReviewLane, number>> = {
    mine: lanes && qa ? lanes.mine + qa.candidates : undefined,
    mods: scope.data?.waiting,
    sample: sample?.unseen,
    agents: lanes?.agents,
    versions: qa?.variants,
    done: lanes?.done,
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ToggleGroup
        type="single"
        variant="segment"
        size="sm"
        data-hscroll="intended"
        data-tour="kb-review-lanes"
        className="w-fit max-w-full overflow-x-auto [scrollbar-width:none]"
        value={lane}
        aria-label="待审核分组"
        // 换组时清掉只属于某一组的筛选
        onValueChange={(v) => v && update({ lane: v === "mine" ? null : v, lsource: null, lresult: null, review: null, item: null, mine: null })}
      >
        {REVIEW_LANES.map((l) => (
          <ToggleGroupItem key={l} value={l} className="px-3 whitespace-nowrap tabular-nums">
            {LANE_LABEL[l]}
            {counts[l] !== undefined ? ` ${counts[l]}` : ""}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {lane === "mine" && (
        <>
          <LearningTab me={me} lane="mine" />
          <ReviewTab onEdit={onEdit} onReject={onReject} onGoDocs={onGoDocs} />
        </>
      )}
      {lane === "mods" && <ModsLane />}
      {lane === "sample" && <SampleLane me={me} />}
      {lane === "agents" && <LearningTab me={me} lane="agents" />}
      {lane === "versions" && <VariantReviewList />}
      {lane === "done" && <LearningTab me={me} lane="done" />}
    </div>
  );
}

/** 抽查：客服确认发布、按比例抽中的卡，没看过的在前；点一张打开卡详情，卡头有「看过没问题」 */
function SampleLane({ me }: { me: Me }) {
  const { params, update } = useUrlParams();
  const list = useInfiniteQuery({
    queryKey: [...cardsKey, "sample"],
    queryFn: ({ pageParam }) => api.get<CardList>(`/api/v1/knowledge/cards?sample=1${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const s = list.data?.pages[0]?.sample;
  return (
    <Panel className="flex min-w-0 flex-col gap-4" aria-labelledby="kb-sample-title">
      <div className="min-w-0">
        <h2 id="kb-sample-title" className="flex min-h-8 items-center gap-1.5 type-section-title">
          抽查
          <HintIcon label="抽查说明">点开卡详情看内容，没问题点「看过没问题」；有问题直接改卡或下架，下架会通知确认它的客服。</HintIcon>
        </h2>
        <p className="max-w-prose text-xs text-muted-foreground tabular-nums">
          {s ? `客服确认发布了 ${s.confirmed} 张，按 ${KB_SAMPLE_PERCENT}% 抽到 ${s.sampled} 张，${s.unseen} 张还没看` : `客服确认发布的卡，按 ${KB_SAMPLE_PERCENT}% 抽给你看`}
        </p>
      </div>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={4} />
      ) : items.length === 0 ? (
        <EmptyState icon={ScanSearchIcon} title="还没有抽到的卡" description="客服确认发布学习任务后，会按比例抽一部分到这里。" />
      ) : (
        <>
          <ul className="flex flex-col">
            {items.map((c) => (
              <SampleRow key={c.id} c={c} tz={me.active.timezone} active={params.get("card") === c.id} onOpen={() => update({ tab: "review", card: c.id, dialog: null }, "push")} />
            ))}
          </ul>
          {list.hasNextPage && (
            <Button variant="outline" size="sm" className="self-center" aria-disabled={list.isFetchingNextPage || undefined} onClick={() => !list.isFetchingNextPage && list.fetchNextPage()}>
              {list.isFetchingNextPage && <Spinner />}
              加载更多
            </Button>
          )}
        </>
      )}
    </Panel>
  );
}

function SampleRow({ c, tz, active, onOpen }: { c: ExperienceCard; tz: string; active: boolean; onOpen: () => void }) {
  const seen = Boolean(c.sampleSeenAt);
  return (
    <li className="border-b border-line last:border-0">
      <button type="button" onClick={onOpen} aria-current={active || undefined} className={cn("state-layer focus-ring flex w-full items-start gap-3 rounded-md px-2 py-3 text-left", active && "bg-(--semantic-color-surface-selected)")}>
        <EyeIcon className={cn("mt-1 size-4 shrink-0", seen ? "text-muted-foreground" : "text-(--semantic-color-text-link)")} aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-start justify-between gap-3">
            <span className="line-clamp-2 min-w-0 font-medium [overflow-wrap:anywhere]">{c.title}</span>
            <span className={cn("mt-0.5 shrink-0 text-xs whitespace-nowrap", seen ? "text-muted-foreground" : "font-semibold text-(--semantic-color-text-link)")}>{seen ? "看过了" : "还没看"}</span>
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            <Facts items={[c.confirmedByName ? `${c.confirmedByName} 确认发布` : "客服确认发布", `第 ${c.version} 版`, c.status === "archived" && "已下架", seen && c.sampleSeenAt && `${inTz(c.sampleSeenAt, tz, "MM-dd HH:mm")} 看过`]} />
          </span>
        </span>
      </button>
    </li>
  );
}

"use client";

// 「平台规则命中」页签（FLOW-QUALITY、REQ-OPS-001）：程序对所有结束的会话段全量检查，命中即生效、不用复核。
// 每条一张卡：规则、平台与站点、算谁的、摘录、规则说明，原文按需展开；组长可标「已一对一辅导」关闭客服的命中，或报规则判错。
// 未关闭 / 全部与近 1 / 4 周进地址栏。HitCard 也给「我的质检」用（self：客服本人看，只给「觉得判错了？告诉组长」）。
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BotIcon, CheckIcon, ChevronDownIcon, FlagIcon, ShieldCheckIcon, UserIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { HIT_STATUS_LABEL, QUALITY_RULE_INFO, type QualityHitDetail, type QualityHitItem, type QualityHitList } from "@/contracts/quality";
import { PlatformBadge } from "@/components/common/platform-badge";
import { EmptyState, ErrorState, HintIcon, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, errorText, newKey } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SURFACE, TOUCH_TOGGLE, Tag, Transcript, TranscriptSkeleton, WeeksToggle, qualityKey, skeletonBar, useQualityParams } from "./quality-parts";

const PANEL = "grid grid-cols-[minmax(0,1fr)] gap-4 p-4 md:p-5";

export function HitsTab({ tz }: { tz: string }) {
  const { weeks, hitStatus, update } = useQualityParams();
  const q = useQuery({
    queryKey: ["quality", "hits", hitStatus, weeks],
    queryFn: () => api.get<QualityHitList>(`/api/v1/quality/hits?status=${hitStatus}&weeks=${weeks}`),
    placeholderData: keepPreviousData,
  });
  const d = q.data;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        {/* 「i」跟在句末、随文字折行，窄屏不会被挤到行尾 */}
        <p className="min-w-0 flex-1 basis-72 py-1.5 text-sm text-pretty text-muted-foreground [&>button]:ms-1 [&>button]:align-[-0.3em]">
          程序检查每段结束满 12 小时的会话，命中即生效、不用复核
          <HintIcon label="平台规则命中说明">不论是否抽中都检查。客服发出的同时通知本人和组长，AI 发出的通知管理员。首版不计入考核，也不自动把 AI 降回草稿。</HintIcon>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" variant="outline" size="sm" value={hitStatus} onValueChange={(v) => v && update({ hits: v === "open" ? null : v })} aria-label="未关闭或全部">
            <ToggleGroupItem value="open" className={TOUCH_TOGGLE}>
              未关闭{d && <span className="ms-1 text-xs text-muted-foreground tabular-nums">{d.counts.open}</span>}
            </ToggleGroupItem>
            <ToggleGroupItem value="all" className={TOUCH_TOGGLE}>
              全部{d && <span className="ms-1 text-xs text-muted-foreground tabular-nums">{d.counts.total}</span>}
            </ToggleGroupItem>
          </ToggleGroup>
          <WeeksToggle weeks={weeks} onChange={(w) => update({ weeks: w === 1 ? null : String(w) })} />
        </div>
      </div>

      {q.isError && !d ? (
        <div className={cn(SURFACE, "p-4 md:p-5")}>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </div>
      ) : !d ? (
        <SkeletonFade>
          <HitsSkeleton />
        </SkeletonFade>
      ) : d.items.length === 0 ? (
        <div className={SURFACE}>
          <EmptyState
            icon={CheckIcon}
            title={hitStatus === "open" ? (d.counts.total ? "命中都处理完了" : "这段时间没有命中平台规则") : "这段时间没有命中平台规则"}
            description="会话段结束满 12 小时后由程序检查，命中会列在这里。"
            action={hitStatus === "open" && d.counts.total > 0 && <Button variant="outline" onClick={() => update({ hits: "all" })}>查看全部 {d.counts.total}</Button>}
          />
        </div>
      ) : (
        <ul className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", q.isPlaceholderData && "opacity-60")} aria-busy={q.isPlaceholderData} aria-label="平台规则命中">
          {d.items.map((h) => (
            <li key={h.id}>
              <HitCard hit={h} tz={tz} className={cn(SURFACE, PANEL)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function sideText(h: QualityHitItem) {
  if (h.side === "ai") return "AI 发出";
  if (h.side === "none") return "这段没人回复";
  return h.memberName ?? (h.memberId ? "成员已不在团队" : "平台后台发出");
}

/** 一条命中：self 为客服本人看（不显示辅导与报误判，给「觉得判错了？告诉组长」） */
export function HitCard({ hit, tz, self, className }: { hit: QualityHitItem; tz: string; self?: boolean; className?: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const rule = QUALITY_RULE_INFO[hit.rule];
  const act = useMutation({
    mutationFn: (what: "coach" | "report" | "dispute") => api.post<QualityHitItem>(`/api/v1/quality/hits/${encodeURIComponent(hit.id)}/${what}`, {}, newKey()),
    onSuccess: (_d, what) => {
      qc.invalidateQueries({ queryKey: qualityKey });
      toast.success(what === "coach" ? "已标一对一辅导，这条命中已关闭" : what === "report" ? "已报规则判错，这条命中不再计数" : "已告诉组长");
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: qualityKey });
      toast.error("没有完成", { description: errorText(e) });
    },
  });
  const Icon = hit.side === "ai" ? BotIcon : UserIcon;

  return (
    <article className={cn("grid grid-cols-[minmax(0,1fr)] gap-3", className)} aria-label={`${rule.name}：${hit.buyerName}`}>
      {/* 四角：左上买家，右上规则与处理状态（规则说明在「i」里），下一行店铺、算谁的、时间；摘录是长文本，独占一行 */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5">
        <h3 className="type-section-title min-w-0 [overflow-wrap:anywhere]">{hit.buyerName}</h3>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Tag tone="error">
            <FlagIcon aria-hidden className="size-3" />
            {rule.name}
          </Tag>
          <HintIcon label={`${rule.name}规则说明`}>{rule.what}。</HintIcon>
          {hit.status !== "open" && <Tag tone={hit.status === "coached" ? "success" : "neutral"}>{HIT_STATUS_LABEL[hit.status]}</Tag>}
          {hit.disputedAt && hit.status === "open" && <Tag tone="warn">客服觉得判错了</Tag>}
        </div>
        <p className="col-span-full flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <PlatformBadge platform={hit.shop.platform} market={hit.shop.market} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{hit.shop.name}</span>
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span className="[overflow-wrap:anywhere]">{sideText(hit)}</span>
          </span>
          <span className="tabular-nums">{inTz(hit.at, tz, "MM-dd HH:mm")}</span>
          {hit.side === "agent" && <span>不计入考核</span>}
        </p>
      </div>
      <p className="rounded-(--semantic-radius-md) bg-(--semantic-color-feedback-error-soft) px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{hit.excerpt}</p>
      {hit.status !== "open" && hit.closedByName && (
        <p className="text-xs text-muted-foreground">
          {hit.closedByName} {hit.status === "coached" ? "已一对一辅导" : "报了规则判错"}
          {hit.closedAt && <span className="ms-2 tabular-nums">{inTz(hit.closedAt, tz, "MM-dd HH:mm")}</span>}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" size="sm" className="-ml-3 pointer-coarse:min-h-11" aria-expanded={open} aria-controls={open ? regionId : undefined} onClick={() => setOpen((o) => !o)}>
          <ChevronDownIcon className={cn("transition-transform duration-(--semantic-motion-duration-fast) motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
          {open ? "收起原文" : "看原文"}
        </Button>
        {!self && hit.canCoach && (
          <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-11" aria-disabled={act.isPending || undefined} onClick={() => !act.isPending && act.mutate("coach")}>
            {act.isPending && act.variables === "coach" ? <Spinner /> : <ShieldCheckIcon aria-hidden />}
            已一对一辅导
          </Button>
        )}
        {!self && hit.side === "ai" && <span className="text-sm text-muted-foreground">已通知管理员：请检查这家店这类问题的接待设置。</span>}
        {!self && hit.canReport && (
          <Button type="button" variant="ghost" size="sm" className="pointer-coarse:min-h-11" aria-disabled={act.isPending || undefined} onClick={() => !act.isPending && act.mutate("report")}>
            {act.isPending && act.variables === "report" && <Spinner />}
            规则判错了？报给 Shopilot
          </Button>
        )}
        {self && hit.status === "open" && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="pointer-coarse:min-h-11"
            aria-disabled={act.isPending || !!hit.disputedAt || undefined}
            onClick={() => !act.isPending && !hit.disputedAt && act.mutate("dispute")}
          >
            {act.isPending && act.variables === "dispute" && <Spinner />}
            {hit.disputedAt ? "已告诉组长" : "觉得判错了？告诉组长"}
          </Button>
        )}
      </div>
      {open && <HitTranscript id={hit.id} regionId={regionId} buyerName={hit.buyerName} messageId={hit.messageId} ruleName={rule.name} tz={tz} />}
    </article>
  );
}

function HitTranscript({ id, regionId, buyerName, messageId, ruleName, tz }: { id: string; regionId: string; buyerName: string; messageId: string; ruleName: string; tz: string }) {
  const q = useQuery({ queryKey: ["quality", "hit", id], queryFn: () => api.get<QualityHitDetail>(`/api/v1/quality/hits/${encodeURIComponent(id)}`) });
  const d = q.data;
  return (
    <div id={regionId} className="rounded-(--semantic-radius-md) bg-(--semantic-color-surface-sunken) p-3">
      {q.isError && !d ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !d ? (
        <div aria-busy="true" aria-label="正在加载原文">
          <TranscriptSkeleton rows={3} />
        </div>
      ) : (
        <div className="grid gap-3">
          <Transcript messages={d.transcript} buyerName={buyerName} tz={tz} marks={new Map([[messageId, `规则命中：${ruleName}`]])} />
          {d.transcriptTruncated && <p className="text-center text-xs text-muted-foreground">这段消息太多，只显示前 {d.transcript.length} 条。</p>}
        </div>
      )}
    </div>
  );
}

function HitsSkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="正在加载平台规则命中">
      {[0, 1].map((i) => (
        <div key={i} className={cn(SURFACE, PANEL)} aria-hidden>
          <div className="grid gap-1.5">
            <Skeleton className={cn(skeletonBar, "h-6 w-48 max-w-full")} />
            <Skeleton className={cn(skeletonBar, "h-5 w-72 max-w-full")} />
          </div>
          <Skeleton className={cn(skeletonBar, "h-10 w-full")} />
          <Skeleton className={cn(skeletonBar, "h-8 w-40")} />
        </div>
      ))}
    </div>
  );
}

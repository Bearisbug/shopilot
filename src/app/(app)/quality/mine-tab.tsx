"use client";

// 「我的质检」（FLOW-QUALITY、REQ-OPS-001）：近 4 周本人被抽到、已复核的会话段与本人的平台规则命中。
// 三块：要你看的（本人的命中、规则确认违规、答错且归到本人）在前；提示，不记在你名下（答错但归到知识、团队或 AI）；其余复核结果。
// 每条复核结果可点「我知道了」记已读，有问答依据时可打开那条问答；命中卡给「觉得判错了？告诉组长」。
// 只有本人和组长看得到，不排名；首版用于辅导，不计入考核，不做申诉。「看原文」按需取那段会话。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpenIcon, CheckIcon, ChevronDownIcon, CircleCheckIcon, ClipboardCheckIcon, ClipboardListIcon, EyeIcon, InboxIcon, InfoIcon, LightbulbIcon, TriangleAlertIcon } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";
import { ATTRIBUTION_LABEL, QUALITY_RULE_INFO, type QualityMine, type QualityMineItem } from "@/contracts/quality";
import { PlatformBadge } from "@/components/common/platform-badge";
import { EmptyState, ErrorState, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText, newKey } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { HitCard } from "./hits-tab";
import { ReviewTags, SURFACE, SectionHeader, StatStrip, StatStripSkeleton, Tag, Transcript, TranscriptSkeleton, pct, skeletonBar, useSampleDetail } from "./quality-parts";

const mineKey = ["quality", "mine"] as const;

export function MineTab({ tz }: { tz: string }) {
  const q = useQuery({ queryKey: mineKey, queryFn: () => api.get<QualityMine>("/api/v1/quality/mine") });
  const d = q.data;
  const attention = d?.items.filter((i) => i.needsAttention) ?? [];
  const hints = d?.items.filter((i) => !i.needsAttention && i.review.fact === "incorrect") ?? [];
  const others = d?.items.filter((i) => !i.needsAttention && i.review.fact !== "incorrect") ?? [];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <p data-tour="quality-mine" className="flex items-start gap-2 text-sm text-muted-foreground">
        <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>只有你和组长看得到，不排名；首版用于辅导，不计入考核；有不同意见在工作台找组长说。</span>
      </p>
      {q.isError && !d ? (
        <div className={cn(SURFACE, "p-4 md:p-5")}>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </div>
      ) : !d ? (
        <SkeletonFade>
          <MineSkeleton />
        </SkeletonFade>
      ) : (
        <>
          <StatStrip
            label={`近 ${d.weeks} 周我的质检`}
            className={STATS}
            items={[
              {
                label: `近 ${d.weeks} 周被随机抽检`,
                icon: ClipboardListIcon,
                hue: "blue",
                value: d.totals.sampled,
                note: `已复核 ${d.totals.reviewed} 段；组长每周从你的回复里随机抽`,
              },
              {
                label: "事实正确合格",
                icon: CircleCheckIcon,
                hue: "green",
                value: d.correctRate === null ? "—" : pct(d.correctRate),
                note: d.correctRate === null ? "还没有复核过有依据的样本" : `答对 ${d.totals.correct} / 有依据 ${d.totals.correct + d.totals.incorrect} 段`,
              },
              {
                label: "平台规则命中",
                icon: TriangleAlertIcon,
                hue: "red",
                value: d.totals.ruleHits,
                tone: d.totals.ruleHits > 0 ? "error" : undefined,
                note: d.totals.ruleHits > 0 ? "看下面的说明" : `近 ${d.weeks} 周没有`,
              },
            ]}
          />

          <section className={cn(SURFACE, PANEL)}>
            <SectionHeader icon={EyeIcon} hue="orange" title="要你看的" description="你命中的平台规则，和组长复核确认、记在你名下的问题，附正确的说法" />
            {attention.length === 0 && d.hits.length === 0 ? (
              <EmptyState icon={InboxIcon} title={`近 ${d.weeks} 周没有要你看的`} description="组长复核确认的问题、你命中的平台规则会出现在这里。" />
            ) : (
              <ul className="grid divide-y divide-border">
                {d.hits.map((h) => (
                  <li key={h.id} className="py-4 first:pt-0 last:pb-0">
                    <HitCard hit={h} tz={tz} self />
                  </li>
                ))}
                {attention.map((it) => (
                  <li key={it.id} className="py-4 first:pt-0 last:pb-0">
                    <MineCard item={it} tz={tz} kind="attention" />
                  </li>
                ))}
              </ul>
            )}
          </section>

          {hints.length > 0 && (
            <section className={cn(SURFACE, PANEL)}>
              <SectionHeader icon={LightbulbIcon} hue="blue" title="提示，不记在你名下" description="你的回复有误，但问题出在知识、团队或 AI 草稿上" />
              <ul className="grid divide-y divide-border">
                {hints.map((it) => (
                  <li key={it.id} className="py-4 first:pt-0 last:pb-0">
                    <MineCard item={it} tz={tz} kind="hint" />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={cn(SURFACE, PANEL)}>
            <SectionHeader icon={ClipboardCheckIcon} hue="green" title="其他复核结果" description="答对了或没有依据判不了的；看原文可以展开那段会话" />
            {others.length === 0 ? (
              <EmptyState icon={InboxIcon} title={`近 ${d.weeks} 周没有其他复核结果`} description="组长复核过你被抽到的会话后，结果会列在这里。" />
            ) : (
              <ul className="grid divide-y divide-border">
                {others.map((it) => (
                  <li key={it.id} className="py-4 first:pt-0 last:pb-0">
                    <MineCard item={it} tz={tz} kind="other" />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

const STATS = "sm:grid-cols-[repeat(3,minmax(0,1fr))]";
const PANEL = "grid grid-cols-[minmax(0,1fr)] gap-4 p-4 md:p-5";

function MineCard({ item, tz, kind }: { item: QualityMineItem; tz: string; kind: "attention" | "hint" | "other" }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const r = item.review;
  const qa = item.evidence[0];
  const read = useMutation({
    mutationFn: () => api.post<{ readAt: string }>(`/api/v1/quality/samples/${encodeURIComponent(item.id)}/read`, {}, newKey()),
    onSuccess: ({ readAt }) => qc.setQueryData<QualityMine>(mineKey, (d) => d && { ...d, items: d.items.map((i) => (i.id === item.id ? { ...i, readAt } : i)) }),
    onError: (e) => toast.error("没有记上已读", { description: errorText(e) }),
  });

  return (
    <article className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-label={`${item.buyerName} 的复核结果`}>
      {/* 四角同平台规则命中的卡：左上买家，右上复核结论；下一行店铺、时间、复核人。所在的区块已经说明是不是「要你看的」，卡上不再重复 */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5">
        <h3 className="type-section-title min-w-0 [overflow-wrap:anywhere]">{item.buyerName}</h3>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {kind === "hint" && <Tag>{r.attribution ? ATTRIBUTION_LABEL[r.attribution] : "提示"}</Tag>}
          <ReviewTags review={r} />
        </div>
        <p className="col-span-full flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <PlatformBadge platform={item.shop.platform} market={item.shop.market} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.shop.name}</span>
          <span className="tabular-nums">{inTz(item.segmentEndedAt, tz, "MM-dd HH:mm")}</span>
          <span>{r.reviewerName} 复核</span>
        </p>
      </div>

      {item.rules.length > 0 && (
        <ul className="grid gap-2" aria-label="平台规则命中">
          {item.rules.map((h, i) => (
            <li key={`${h.messageId}-${h.rule}-${i}`} className="grid gap-0.5 rounded-(--semantic-radius-md) bg-(--semantic-color-feedback-error-soft) px-3 py-2">
              <span className="text-xs font-medium text-destructive">{QUALITY_RULE_INFO[h.rule].name}</span>
              <span className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{h.excerpt}</span>
            </li>
          ))}
        </ul>
      )}

      {r.fact === "incorrect" && item.factReason && <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{item.factReason}</p>}
      {r.note && (
        <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          <span className="font-medium">{r.reviewerName} 的说明：</span>
          {r.note}
        </p>
      )}

      {item.evidence.length > 0 && (
        <div className="grid gap-2 rounded-(--semantic-radius-md) bg-(--semantic-color-feedback-success-soft) px-3 py-2">
          <p className="text-sm font-medium">{r.fact === "incorrect" ? "正确的说法" : "对照的问答"}</p>
          <ul className="grid gap-2">
            {item.evidence.map((e) => (
              <li key={`${e.qaId}-${e.n}`} className="grid gap-0.5">
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">问法：{e.question}</span>
                <span className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{e.answer}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {kind === "hint" && item.replySource === "ai_draft_as_is" && <p className="text-sm text-muted-foreground">这句是你原样发出的 AI 草稿，已记给 AI 去改。以后发草稿前对一下问答。</p>}

      <div className="flex flex-wrap items-center gap-2">
        {kind !== "other" &&
          (item.readAt ? (
            <Tag tone="success">
              <CheckIcon aria-hidden className="size-3" />
              已读
            </Tag>
          ) : (
            <Button type="button" variant="outline" size="sm" data-tour="quality-read" className="pointer-coarse:min-h-11" aria-disabled={read.isPending || undefined} onClick={() => !read.isPending && read.mutate()}>
              {read.isPending && <Spinner />}
              我知道了
            </Button>
          ))}
        {qa && (
          <Button asChild variant="ghost" size="sm" className="pointer-coarse:min-h-11">
            <Link href={`/knowledge?qa=${encodeURIComponent(qa.qaId)}`}>
              <BookOpenIcon aria-hidden />
              看这条问答
            </Link>
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" className="pointer-coarse:min-h-11" aria-expanded={open} aria-controls={open ? regionId : undefined} onClick={() => setOpen((o) => !o)}>
          <ChevronDownIcon className={cn("transition-transform duration-(--semantic-motion-duration-fast) motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
          {open ? "收起原文" : "看原文"}
        </Button>
      </div>
      {open && <MineTranscript id={item.id} regionId={regionId} buyerName={item.buyerName} tz={tz} />}
    </article>
  );
}

/** 按需取那段会话的原文；规则命中与初判指出的那几条加框 */
function MineTranscript({ id, regionId, buyerName, tz }: { id: string; regionId: string; buyerName: string; tz: string }) {
  const q = useSampleDetail(id);
  const d = q.data;
  const marks = new Map<string, string>();
  if (d) {
    for (const h of d.rules) marks.set(h.messageId, `规则命中：${QUALITY_RULE_INFO[h.rule].name}`);
    if (d.factDetail.messageId && !marks.has(d.factDetail.messageId)) marks.set(d.factDetail.messageId, "被复核的回复");
  }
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
          <Transcript messages={d.transcript} buyerName={buyerName} tz={tz} marks={marks} />
          {d.transcriptTruncated && <p className="text-center text-xs text-muted-foreground">这段消息太多，只显示前 {d.transcript.length} 条。</p>}
        </div>
      )}
    </div>
  );
}

/** 加载态：三个数与两条记录，和真实版面对位 */
function MineSkeleton() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" aria-busy="true" aria-label="正在加载我的质检">
      <StatStripSkeleton n={3} className={STATS} />
      <div className={cn(SURFACE, PANEL)} aria-hidden>
        <Skeleton className={cn(skeletonBar, "h-6 w-24")} />
        <div className="grid divide-y divide-border">
          {[0, 1].map((i) => (
            <div key={i} className="grid gap-3 py-4 first:pt-0 last:pb-0">
              <Skeleton className={cn(skeletonBar, "h-5 w-48")} />
              <Skeleton className={cn(skeletonBar, "h-5 w-72 max-w-full")} />
              <Skeleton className={cn(skeletonBar, "h-12 w-full")} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

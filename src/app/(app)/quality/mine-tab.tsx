"use client";

// 「我的质检」（FLOW-QUALITY、REQ-OPS-001）：近 30 天本人被抽到、已复核的会话段。要你看的（规则确认违规，或答错且归到本人）排前面；
// 只有本人和组长看得到，不排名；首版用于辅导，不计入考核，不做申诉。「看原文」按需取那段会话。
import { useQuery } from "@tanstack/react-query";
import { ChevronDownIcon, CircleCheckIcon, ClipboardCheckIcon, ClipboardListIcon, EyeIcon, InboxIcon, InfoIcon } from "lucide-react";
import { useId, useState } from "react";
import { ATTRIBUTION_LABEL, QUALITY_RULE_INFO, type QualityMine, type QualityMineItem } from "@/contracts/quality";
import { PlatformBadge } from "@/components/common/platform-badge";
import { EmptyState, ErrorState } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ReviewTags, SURFACE, SectionHeader, StatStrip, StatStripSkeleton, Tag, Transcript, TranscriptSkeleton, pct, skeletonBar, useSampleDetail } from "./quality-parts";

export function MineTab({ tz }: { tz: string }) {
  const q = useQuery({ queryKey: ["quality", "mine"], queryFn: () => api.get<QualityMine>("/api/v1/quality/mine") });
  const d = q.data;
  // 要你看的排前面，其余保持接口给的顺序
  const items = d ? [...d.items].sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention)) : [];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>只有你和组长看得到，不排名；首版用于辅导，不计入考核；有不同意见在工作台找组长说。</span>
      </p>
      {q.isError && !d ? (
        <div className={cn(SURFACE, "p-4 md:p-5")}>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </div>
      ) : !d ? (
        <MineSkeleton />
      ) : (
        <>
          <StatStrip
            label="近 30 天我的质检"
            className={STATS}
            items={[
              {
                label: "近 30 天被复核",
                icon: ClipboardListIcon,
                hue: "blue",
                value: d.totals.reviewed,
                note: `答对 ${d.totals.correct}、答错 ${d.totals.incorrect}、没有依据 ${d.totals.noBasis}`,
              },
              {
                label: "事实正确率",
                icon: CircleCheckIcon,
                hue: "green",
                value: d.correctRate === null ? "—" : pct(d.correctRate),
                note: d.correctRate === null ? "还没有复核过有依据的样本" : `答对 ${d.totals.correct} / 有依据 ${d.totals.correct + d.totals.incorrect} 段`,
              },
              {
                label: "要你看的",
                icon: EyeIcon,
                hue: "orange",
                value: d.totals.needsAttention,
                tone: d.totals.needsAttention > 0 ? "error" : undefined,
                note: d.totals.needsAttention > 0 ? "规则确认违规，或答错且记在你名下" : "近 30 天没有",
              },
            ]}
          />
          <section className={cn(SURFACE, PANEL)}>
            <SectionHeader icon={ClipboardCheckIcon} hue="green" title="复核记录" description="按要你看的在前；看原文可以展开那段会话" />
            {items.length === 0 ? (
              <EmptyState icon={InboxIcon} title="近 30 天还没有被复核的会话" description="组长复核过你被抽到的会话后，结果会列在这里。" />
            ) : (
              <ul className="grid divide-y divide-border">
                {items.map((it) => (
                  <li key={it.id} className="py-4 first:pt-0 last:pb-0">
                    <MineCard item={it} tz={tz} />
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

function MineCard({ item, tz }: { item: QualityMineItem; tz: string }) {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  const r = item.review;
  const hint = !item.needsAttention && r.fact === "incorrect";

  return (
    <article className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-label={`${item.buyerName} 的复核结果`}>
      <div className="flex flex-wrap items-center gap-2">
        {item.needsAttention ? <Tag tone="error">要你看</Tag> : hint ? <Tag>提示，不记在你名下</Tag> : <Tag tone="success">没有问题</Tag>}
        <ReviewTags review={r} />
        {r.attribution && <Tag>{ATTRIBUTION_LABEL[r.attribution]}</Tag>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <PlatformBadge platform={item.shop.platform} market={item.shop.market} />
        <span className="[overflow-wrap:anywhere]">{item.shop.name}</span>
        <span className="font-medium [overflow-wrap:anywhere]">{item.buyerName}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{inTz(item.segmentEndedAt, tz, "MM-dd HH:mm")}</span>
        <span className="text-xs text-muted-foreground">{r.reviewerName} 复核</span>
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

      <div>
        <Button type="button" variant="ghost" size="sm" className="-ml-3 pointer-coarse:min-h-11" aria-expanded={open} aria-controls={open ? regionId : undefined} onClick={() => setOpen((o) => !o)}>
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

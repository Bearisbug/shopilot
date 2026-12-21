"use client";

// 这周结论（voc2 方案 §5.1 W2、§7.1）：一句结论加几条要点，要点末尾的编号点了去对应的事项、详情或原话。
// AI 版还在生成时先显示按规则拼的版本；管理员可以重新生成（每周有次数上限），筛了范围的版本只有规则版。
import { RefreshCwIcon, Share2Icon } from "lucide-react";
import { toast } from "sonner";
import { BriefText } from "@/components/voc/brief-content";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { VocBrief } from "@/contracts/voc-ai";
import { errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import type { VocCtx } from "./voc-ctx";
import { useRegenerateBrief } from "./voc-data";
import { VocPanel } from "./voc-parts";

export function WeekBrief({ brief, ctx }: { brief: VocBrief; ctx: VocCtx }) {
  const regen = useRegenerateBrief();
  const week = brief.week.start;
  const canRegen = ctx.isAdmin && brief.canRegenerate;
  return (
    <VocPanel aria-labelledby="voc-brief-title">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-group gap-y-1">
        <div className="flex items-center gap-2">
          <h2 id="voc-brief-title" className="text-[13px] leading-5 font-medium text-muted-foreground">
            这周结论
          </h2>
          {brief.generating && (
            <Badge variant="secondary">
              <Spinner />
              正在生成 AI 版本
            </Badge>
          )}
        </div>
        <div className="-my-1 flex items-center gap-1">
          {canRegen && (
            <Button
              size="sm"
              variant="ghost"
              disabled={regen.isPending || brief.generating || brief.regenerateLeft === 0}
              title={brief.regenerateLeft === 0 ? "这周的重新生成次数用完了" : `这周还能重新生成 ${brief.regenerateLeft} 次`}
              onClick={() => regen.mutate(week, { onSuccess: () => toast.success("正在重新生成这周结论"), onError: (e) => toast.error(errorText(e)) })}
            >
              {regen.isPending ? <Spinner /> : <RefreshCwIcon aria-hidden />}
              重新生成
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => ctx.openShare({ kind: "brief", week, team: ctx.params.filters.team ?? null })}>
            <Share2Icon aria-hidden />
            分享
          </Button>
        </div>
      </div>
      <BriefText text={brief.text} refs={brief.facts.refs} asOf={inTz(brief.text.generatedAt, ctx.tz, "MM-dd HH:mm")} onRef={(r) => r.href && window.history.pushState(null, "", r.href)} />
    </VocPanel>
  );
}

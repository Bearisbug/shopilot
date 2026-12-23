"use client";

// 「待审核 › 语言版本」（REQ-KB-017）：客服补的 AI 判和主回复意思对不上、AI 补的、合并带来的语言版本，点一行打开问答弹窗的那一页审
import { useInfiniteQuery } from "@tanstack/react-query";
import { LanguagesIcon } from "lucide-react";
import type { KnowledgeQaList } from "@/contracts/knowledge";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { LANG_LABEL } from "../../wb/wb-shared";
import { useQaDialog } from "./qa-tab";
import { qaKey } from "./qa-ui";

export function VariantReviewList() {
  const { openFor } = useQaDialog();
  const list = useInfiniteQuery({
    queryKey: [...qaKey, "variant-review"],
    queryFn: ({ pageParam }) => api.get<KnowledgeQaList>(`/api/v1/knowledge/qa?variants=review&status=published${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  // 一条问答可能同时有几种语言等审：每种一行
  const rows = (list.data?.pages.flatMap((p) => p.items) ?? []).flatMap((qa) => qa.answerVariants.filter((v) => (v.by || v.from) && v.status === "review").map((v) => ({ qa, v })));

  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (!list.data) return <LoadingRows rows={3} />;
  if (rows.length === 0) return <EmptyState icon={LanguagesIcon} title="没有等你审的语言版本" description="客服补的和主回复意思对不上时，AI 补的、合并带来的，都列在这里等你看过。" />;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col">
        {rows.map(({ qa, v }) => {
          const diffs = v.diffs?.length ?? 0;
          return (
            <li key={`${qa.id}:${v.lang}`} className="border-b border-border last:border-0">
              <button type="button" className="state-layer focus-ring flex w-full flex-col gap-1 rounded-sm px-1 py-3 text-left" onClick={() => openFor(qa.id)}>
                <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="min-w-0 font-medium text-balance [overflow-wrap:anywhere]">{qa.questions[0]}</span>
                  <Badge tone="warning" dot>
                    {LANG_LABEL[v.lang]} 待审
                  </Badge>
                </span>
                <span className="text-xs text-muted-foreground">
                  {v.from === "ai" ? "AI 补的" : v.from === "merge" ? "合并时从另一条带过来的" : `客服 ${v.byName ?? "（已离开）"} 补的`} · {diffs > 0 ? `AI 找到 ${diffs} 处对不上` : v.from ? "看过才生效" : "AI 判意思对不上"}
                </span>
                {v.note && <span className="line-clamp-2 text-xs [overflow-wrap:anywhere]">说明：{v.note}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {list.hasNextPage && (
        <Button variant="outline" size="sm" className="self-start" aria-disabled={list.isFetchingNextPage || undefined} onClick={() => !list.isFetchingNextPage && list.fetchNextPage()}>
          {list.isFetchingNextPage && <Spinner />}
          加载更多
        </Button>
      )}
    </div>
  );
}

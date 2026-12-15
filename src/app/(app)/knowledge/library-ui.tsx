"use client";

// 知识库只读视图共用的取数与筛选（REQ-OPS-003）：关键词 ?q=、阶段 ?stage= 两个页签共用
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { SearchIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { QA_QUESTION_MAX, QA_STAGES, type KnowledgeMarket, type QaStage } from "@/contracts/knowledge";
import type { LibraryCard, LibraryPage, LibraryProduct, LibraryQa } from "@/contracts/knowledge-library";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useUrlParams } from "../reception/knowledge/knowledge-ui";
import { stageText } from "../reception/knowledge/qa-ui";

type Kind = "qa" | "cards";
type ItemOf<K extends Kind> = K extends "qa" ? LibraryQa : LibraryCard;

const libraryKey = ["knowledge-library"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function useLibraryFilters() {
  const { params, update } = useUrlParams();
  const rawStage = params.get("stage");
  const stage = (QA_STAGES as readonly string[]).includes(rawStage ?? "") ? (rawStage as QaStage) : null;
  // 接口按 QA_QUESTION_MAX 收关键词，地址里更长的截到上限
  const q = (params.get("q") ?? "").trim().slice(0, QA_QUESTION_MAX);
  // 地址里不认识的阶段清掉，不发给接口（INT-020）
  useEffect(() => {
    if (rawStage !== null && stage === null) update({ stage: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在地址里的阶段变化时校验
  }, [rawStage]);
  return { q, stage, filtered: q !== "" || stage !== null, clear: () => update({ q: null, stage: null }) };
}

export function useLibraryList<K extends Kind>(kind: K, filters: { q: string; stage: QaStage | null }) {
  const base = new URLSearchParams();
  if (filters.q) base.set("q", filters.q);
  if (filters.stage) base.set("stage", filters.stage);
  const qs = base.toString();
  return useInfiniteQuery({
    queryKey: [...libraryKey, kind, qs],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams(qs);
      if (pageParam) p.set("cursor", pageParam);
      return api.get<LibraryPage<ItemOf<K>>>(`/api/v1/knowledge/library/${kind}?${p.toString()}`);
    },
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** 地址里 ?qa= 或 ?card= 指向的一条：编号不合法、已下架或不适用本人站点时 data 为 null */
export function useLibraryItem<K extends Kind>(kind: K, raw: string | null) {
  const id = raw && UUID.test(raw) ? raw : null;
  return useQuery({
    queryKey: [...libraryKey, kind, "item", raw],
    queryFn: async () => (id ? ((await api.get<LibraryPage<ItemOf<K>>>(`/api/v1/knowledge/library/${kind}?id=${id}`)).items[0] ?? null) : null),
    enabled: raw !== null,
  });
}

/** 只读视图的产品只带 id 与名称（不带物料编码），不能用管理视图的 productsText */
export function productsText(products: LibraryProduct[]): string {
  return products.length === 0 ? "通用" : products.map((p) => p.name).join("、");
}

/** 列表上方说明本人能看到哪些站点的内容；null = 不限，空 = 负责店铺的站点知识库都不认得，只列适用全部站点的 */
export function scopeText(markets: KnowledgeMarket[] | null): string {
  if (markets === null) return "列出全部站点的已发布内容";
  return markets.length === 0 ? "列出适用全部站点的已发布内容" : `列出适用 ${markets.join("、")} 站点和全部站点的已发布内容`;
}

/** 搜索框输入 400 毫秒后写进地址（replace，不堆历史）；阶段选「售前」等时连同「全部阶段」的一起列 */
export function LibraryFilters({ placeholder }: { placeholder: string }) {
  const { update } = useUrlParams();
  const { q, stage } = useLibraryFilters();
  const [search, setSearch] = useState(q);
  const [syncedQ, setSyncedQ] = useState(q);
  if (syncedQ !== q) {
    setSyncedQ(q);
    setSearch(q);
  }
  useEffect(() => {
    if (search.trim() === q) return;
    const t = setTimeout(() => update({ q: search.trim() || null }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只跟随输入变化
  }, [search]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <InputGroup className="h-8 w-full @lg:w-60">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      </InputGroup>
      <Select value={stage ?? "all"} onValueChange={(v) => update({ stage: v === "all" ? null : v })}>
        <SelectTrigger size="sm" aria-label="按服务阶段筛选">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">全部阶段</SelectItem>
          {QA_STAGES.filter((s) => s !== "any").map((s) => (
            <SelectItem key={s} value={s}>
              {stageText(s)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function LoadMore({ shown, hasNext, loading, onMore }: { shown: number; hasNext: boolean; loading: boolean; onMore: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
      <span className="tabular-nums">已显示 {shown} 条</span>
      {hasNext ? (
        <Button variant="outline" size="sm" aria-disabled={loading || undefined} onClick={() => !loading && onMore()}>
          {loading && <Spinner />}
          加载更多
        </Button>
      ) : (
        <span>已全部显示</span>
      )}
    </div>
  );
}

/** 并排的几项说明（产品、阶段、站点）：各自一个元素，用间距隔开，不用中点（I18N-011） */
export function Meta({ items, className, ...rest }: { items: string[] } & React.HTMLAttributes<HTMLParagraphElement>) {
  // 其余属性原样放到 <p> 上：作 DialogDescription asChild 的子元素时要接住它给的 id
  return (
    <p {...rest} className={cn("flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground", className)}>
      {items.map((x, i) => (
        <span key={i} className="[overflow-wrap:anywhere]">
          {x}
        </span>
      ))}
    </p>
  );
}

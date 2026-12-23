"use client";

// 「检查」页签（PAGE-KNOWLEDGE，REQ-KB-020 至 REQ-KB-022）：语种覆盖、经验卡使用、重复内容三项，每一项、每一条都有直达链接
// （?tab=check&block=lang|cards|dup&lang=&kind=&item=）；改动都进「处理记录」，30 天内能撤销
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { HistoryIcon, LockIcon } from "lucide-react";
import { useState } from "react";
import type { Me } from "@/contracts/auth";
import type { DupList, KbCardUsage, KbCoverage, KbOpList, KbScope } from "@/contracts/kb-check";
import { EmptyState, ErrorState, LoadingRows, Panel, SkeletonFade } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../../wb/wb-shared";
import { useUrlParams } from "../knowledge-ui";
import { CardsBlock } from "./cards-usage";
import { CoverageBlock } from "./coverage";
import { DuplicatesBlock } from "./duplicates";
import { checkKey, countries, loc, LocLink, useKbScope, useUndo, type Loc } from "./shared";

const POLL_MS = 3_000;
const PAGE = 20;
const CHECK = "/api/v1/knowledge/check";
const BLOCKS = ["lang", "cards", "dup"] as const;
type Block = (typeof BLOCKS)[number];

export function CheckTab({ me }: { me: Me }) {
  const scope = useKbScope();
  if (scope.isError) return <ErrorState error={scope.error} onRetry={() => scope.refetch()} />;
  if (!scope.data)
    return (
      <SkeletonFade>
        <LoadingRows rows={6} />
      </SkeletonFade>
    );
  if (scope.data.level === "suggest" || !scope.data.hasShops)
    return (
      <Panel>
        <EmptyState
          icon={LockIcon}
          title={scope.data.level === "suggest" ? "检查页要有「管本国内容」以上的知识库权限" : "你还没有负责的店铺"}
          description={scope.data.level === "suggest" ? "需要时请管理员在「团队」里调整。" : "管理员给你分配店铺后，这里列出要检查的内容。"}
        />
      </Panel>
    );
  return <Checks me={me} scope={scope.data} />;
}

function Checks({ me, scope }: { me: Me; scope: KbScope }) {
  const { params } = useUrlParams();
  const qc = useQueryClient();
  const tz = me.active.timezone;
  const raw = params.get("block");
  const block: Block = (BLOCKS as readonly string[]).includes(raw ?? "") ? (raw as Block) : "lang";
  const [lang, item] = [params.get("lang"), params.get("item")];
  const kindRaw = params.get("kind");
  const [limit, setLimit] = useState({ lang, n: PAGE });
  const n = limit.lang === lang ? limit.n : PAGE;
  const langItem = block === "lang" ? item : null;
  const known = scope.langs.find((l) => l === lang);
  const qs = new URLSearchParams({ limit: String(n), ...(known ? { lang: known } : {}), ...(langItem && UUID.test(langItem) ? { item: langItem } : {}) });
  const coverage = useQuery({
    queryKey: [...checkKey, "coverage", qs.toString()],
    queryFn: () => api.get<KbCoverage>(`${CHECK}/coverage?${qs}`),
    placeholderData: keepPreviousData,
    // 有在写的就勤一点刷新，写完自动出现在「待组长看」
    refetchInterval: (q) => (q.state.data?.items.some((g) => g.job?.status === "queued" || g.job?.status === "running") ? POLL_MS : false),
  });
  const cards = useQuery({ queryKey: [...checkKey, "cards"], queryFn: () => api.get<KbCardUsage>(`${CHECK}/cards`) });
  // 点了「重新比对」后任务要排队，开始前这段时间也继续刷新，最多 2 分钟
  const [requested, setRequested] = useState<{ from: string | null; until: number } | null>(null);
  const dup = useQuery({
    queryKey: [...checkKey, "duplicates"],
    queryFn: () => api.get<DupList>(`${CHECK}/duplicates`),
    refetchInterval: (q) => {
      const s = q.state.data?.scan;
      if (s?.status === "running") return POLL_MS;
      return requested && Date.now() < requested.until && (s?.at ?? null) === requested.from ? POLL_MS : false;
    },
  });

  const c = coverage.data;
  const allLangs = scope.markets === null;
  const missing = c?.langs.reduce((s, l) => s + l.missing, 0) ?? 0;
  const kind = kindRaw === "card" || (!kindRaw && item && dup.data?.items.find((p) => p.id === item)?.kind === "card") ? "card" : "qa";
  const tiles: Array<{ block: Block; to: Loc; name: string; q: { isError: boolean }; body?: { big: number; unit: string; sub: string } }> = [
    {
      block: "lang",
      to: loc.lang(scope.langs[0]),
      name: "语种覆盖",
      q: coverage,
      body: c && {
        ...(missing === 0
          ? { big: c.waiting.length, unit: c.waiting.length ? "版待组长看" : "条缺语种" }
          : allLangs || !c.langs.length
            ? { big: c.bare.count, unit: "条问答没有任何外语版" }
            : { big: c.langs[0].missing, unit: `条问答缺${LANG_LABEL[c.langs[0].lang]}版` }),
        sub: c.langs.map((l) => `${LANG_LABEL[l.lang]} ${l.pct}%`).join(" · ") || "你负责的国家没有要补的语言",
      },
    },
    { block: "cards", to: loc.cards(), name: "经验卡使用", q: cards, body: cards.data && { big: cards.data.zero, unit: "张近 30 天 0 次", sub: `在用 ${cards.data.items.length} 张${cards.data.zeroFresh ? `，0 次里有 ${cards.data.zeroFresh} 张发布不足 30 天` : ""}` } },
    { block: "dup", to: loc.dup("qa"), name: "重复内容", q: dup, body: dup.data && { big: dup.data.counts.qa + dup.data.counts.card, unit: "对看着像重复", sub: dup.data.scan ? `问答 ${dup.data.counts.qa} 对 · 经验卡 ${dup.data.counts.card} 对` : "还没有比对过" } },
  ];
  const current = { lang: coverage, cards, dup }[block];

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <ScopeLine scope={scope} />
        <OpsPopover me={me} scope={scope} />
      </div>
      <nav aria-label="检查项" data-tour="kb-check-blocks" className="grid gap-2 md:grid-cols-3 md:gap-3">
        {tiles.map((t) => {
          const on = block === t.block;
          return (
            <LocLink
              key={t.block}
              to={t.to}
              mode="push"
              aria-current={on ? "true" : undefined}
              className={cn("state-layer focus-ring relative rounded-(--aui-radius-lg) bg-(--aui-surface) px-4 py-3 shadow-(--aui-shadow-card) max-md:grid max-md:grid-cols-[1fr_auto] max-md:items-baseline max-md:gap-x-3 max-md:py-2", on && "outline-2 -outline-offset-1 outline-(--semantic-color-text-link)")}
            >
              <span className={cn("block text-sm font-medium", on && "text-(--semantic-color-text-link)")}>{t.name}</span>
              <span className="mt-0.5 flex min-h-8 items-baseline gap-1.5">
                <span className="text-xl font-semibold tabular-nums md:text-2xl">{t.body ? t.body.big : "—"}</span>
                <span className="text-sm">{t.body ? t.body.unit : t.q.isError ? "没有加载出来" : ""}</span>
              </span>
              <span className="col-span-full mt-0.5 block min-h-4 text-xs text-pretty text-muted-foreground tabular-nums">{t.body?.sub}</span>
            </LocLink>
          );
        })}
      </nav>
      {current.isError && !current.data ? (
        <Panel>
          <ErrorState error={current.error} onRetry={() => current.refetch()} />
        </Panel>
      ) : !current.data ? (
        <SkeletonFade>
          <LoadingRows rows={6} />
        </SkeletonFade>
      ) : block === "lang" ? (
        c!.lang === null ? (
          <Panel>
            <EmptyState icon={LockIcon} title="没有要补的语言" description="你负责的国家买家用中文或英文，不用另外补外语版。" />
          </Panel>
        ) : (
          <CoverageBlock data={c!} asked={lang} item={item} allLangs={allLangs} loading={coverage.isPlaceholderData} onMore={(m) => setLimit({ lang, n: m })} />
        )
      ) : block === "cards" ? (
        <CardsBlock data={cards.data!} scope={scope} item={item} tz={tz} />
      ) : (
        <DuplicatesBlock
          key={kind}
          data={dup.data!}
          scope={scope}
          kind={kind}
          item={item}
          tz={tz}
          onRequested={() => {
            setRequested({ from: dup.data?.scan?.at ?? null, until: Date.now() + 120_000 });
            void qc.invalidateQueries({ queryKey: [...checkKey, "duplicates"] });
          }}
        />
      )}
    </div>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ScopeLine({ scope }: { scope: KbScope }) {
  const mine = scope.shops.filter((s) => scope.markets === null || (scope.markets as string[]).includes(s.market));
  const shops = mine.reduce((n, s) => n + s.count, 0);
  return (
    <p className="min-w-0 flex-1 basis-60 text-sm text-pretty tabular-nums">
      你管：{scope.markets === null ? "全部国家" : countries(mine.map((s) => s.market)) || "—"}（{shops} 家店）。知识库：{scope.level === "shared" ? "能改共用内容" : "管本国内容，共用的要提交修改"}
    </p>
  );
}

function OpsPopover({ me, scope }: { me: Me; scope: KbScope }) {
  const [open, setOpen] = useState(false);
  const ops = useQuery({ queryKey: [...checkKey, "ops"], queryFn: () => api.get<KbOpList>(`${CHECK}/ops`) });
  const undo = useUndo();
  const items = ops.data?.items ?? [];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="tabular-nums pointer-coarse:h-11">
          <HistoryIcon />
          处理记录{ops.data ? ` ${items.length}` : ""}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="scroll-y max-h-80 w-[min(24rem,calc(100vw-1.5rem))] gap-0 text-sm">
        <p className="mb-1 text-xs text-muted-foreground">近 30 天{scope.level === "shared" ? "所有人" : "你"}在这里做的改动。内容之后又被改过的不能撤销。</p>
        {ops.isError ? (
          <ErrorState error={ops.error} onRetry={() => ops.refetch()} />
        ) : !ops.data ? (
          <LoadingRows rows={3} />
        ) : items.length === 0 ? (
          <p className="py-2 text-muted-foreground">还没有处理过。</p>
        ) : (
          <ul>
            {items.map((x) => {
              const busy = undo.isPending && undo.variables === x.id;
              return (
                <li key={x.id} className="flex items-center justify-between gap-3 border-b border-line py-2 last:border-0">
                  <span className={cn("min-w-0 [overflow-wrap:anywhere]", x.undoneAt && "text-muted-foreground")}>
                    {x.title}
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {x.mine ? "你" : (x.memberName ?? "（已离开）")} · {inTz(x.at, me.active.timezone)}
                    </span>
                  </span>
                  {x.undoneAt ? (
                    <span className="shrink-0 text-xs text-muted-foreground">已撤销</span>
                  ) : (
                    <Button variant="outline" size="xs" className="pointer-coarse:h-9" aria-label={`撤销：${x.title}`} aria-disabled={undo.isPending || undefined} onClick={() => !undo.isPending && undo.mutate(x.id)}>
                      {busy && <Spinner />}
                      撤销
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

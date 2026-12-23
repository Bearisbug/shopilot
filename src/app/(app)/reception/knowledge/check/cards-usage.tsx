"use client";

// 经验卡使用（API-KB-061，REQ-KB-021）：近 30 天调用次数与成功率，0 次和成功率低的排前面；每张能改调用条件、改步骤、下架
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveIcon, CheckIcon, ListOrderedIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CARD_CONDITION_MAX, CARD_CONDITIONS_MAX, CARD_SUCCESS_MIN_SAMPLE, CONDITION_MODE_LABEL, zCardConditions, type CardDetail } from "@/contracts/cards";
import type { KbCardUsage, KbCardUse, KbOpResult, KbScope } from "@/contracts/kb-check";
import { QA_STAGE_LABEL, type KnowledgeMarket } from "@/contracts/knowledge";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { cardToForm, toCardContent } from "@/lib/card-form";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { cardItemKey } from "../cards-ui";
import { useUrlParams } from "../knowledge-ui";
import { ArchiveDialogs } from "./archive";
import { ChangedLines } from "./lines";
import { CopyLink, countries, HIT, loc, NOTE, Reach, refreshKb, short, TIP, useKbAction, useReveal, useUndo } from "./shared";
import { SubmitDialog, type Ask } from "./submit-dialog";

type Filter = "all" | "zero" | "used";

/** 0 次的在前（刚发布的排在满 30 天的后面），再按成功率从低到高，算不出成功率的最后按次数从少到多 */
function defaultOrder(list: KbCardUse[]): KbCardUse[] {
  const rank = (c: KbCardUse) => (c.calls === 0 ? (c.fresh ? 1 : 0) : c.successRate !== null ? 2 : 3);
  return [...list].sort((a, b) => rank(a) - rank(b) || (a.successRate ?? 0) - (b.successRate ?? 0) || a.calls - b.calls || a.id.localeCompare(b.id));
}

const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));

export function CardsBlock({ data, scope, item, tz }: { data: KbCardUsage; scope: KbScope; item: string | null; tz: string }) {
  const { update } = useUrlParams();
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState("default");
  const [editing, setEditing] = useState<KbCardUse | null>(null);
  const [archiving, setArchiving] = useState<KbCardUse | null>(null);
  const [at, setAt] = useState<string | null>(null);
  // 链接指到某张卡时先放开筛选，保证它在列表里
  if (at !== item) {
    setAt(item);
    if (item) setFilter("all");
  }
  useReveal(item, true);
  const all = data.items;
  const pool = filter === "zero" ? all.filter((c) => c.calls === 0) : filter === "used" ? all.filter((c) => c.calls > 0) : all;
  const list = sort === "default" ? defaultOrder(pool) : [...pool].sort((a, b) => b.calls - a.calls);
  return (
    <Panel className="@container max-md:p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="type-section-title">
            近 30 天调用 <span className="tabular-nums">{data.calls}</span> 次 <span className="font-normal text-muted-foreground tabular-nums">· {all.length} 张卡</span>
          </h2>
          <p className="mt-0.5 max-w-prose text-sm text-pretty text-muted-foreground">0 次只说明这 30 天没有会话对上它的调用条件：可能问题有季节性、卡刚发布，也可能条件写窄了。先看调用条件，再决定下不下架。</p>
        </div>
        <CopyLink to={loc.cards()} what="经验卡使用" />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <ToggleGroup type="single" variant="segment" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} aria-label="按调用次数筛选">
          {([["all", `全部 ${all.length}`], ["zero", `0 次 ${data.zero}`], ["used", `调用过 ${all.length - data.zero}`]] as const).map(([v, t]) => (
            <ToggleGroupItem key={v} value={v} className="px-3 tabular-nums pointer-coarse:h-10">
              {t}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Select value={sort} onValueChange={setSort}>
          <SelectTrigger size="sm" aria-label="排序">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">先列 0 次和成功率低的</SelectItem>
            <SelectItem value="calls">调用次数从多到少</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className={cn(NOTE, "mt-2 text-pretty")}>成功率要满 {CARD_SUCCESS_MIN_SAMPLE} 次有结果的调用才算，不到的写「样本不足」。</p>
      {item && !all.some((c) => c.id === item) && <p className={cn(TIP, "mt-3")}>链接指到的那张卡已经下架，或已并进别的卡。30 天内处理的可以在「处理记录」里撤销。</p>}
      {list.length === 0 ? (
        <EmptyState icon={CheckIcon} title={filter === "zero" && all.length > 0 ? "没有 0 次的经验卡" : filter === "used" && all.length > 0 ? "近 30 天没有调用过的经验卡" : "还没有发布的经验卡"} description={filter === "zero" && all.length > 0 ? `在用的 ${all.length} 张近 30 天都调用过。` : undefined} />
      ) : (
        <ul className="mt-3 border-t border-line">
          {list.map((c) => (
            <Row key={c.id} c={c} all={all} tz={tz} hit={c.id === item} onConditions={() => setEditing(c)} onSteps={() => update({ dialog: "card", card: c.id }, "push")} onArchive={() => setArchiving(c)} />
          ))}
        </ul>
      )}
      <ConditionsDialog card={editing} scope={scope} onClose={() => setEditing(null)} />
      <ArchiveDialogs
        target={
          archiving && {
            kind: "card",
            id: archiving.id,
            version: archiving.version,
            name: archiving.title,
            markets: archiving.markets,
            hint: archiving.calls > 0 ? `近 30 天调用过 ${archiving.calls} 次。下架后，再遇到这类问题 AI 就没有这张卡的步骤可用。` : archiving.fresh ? `这张卡才发布 ${daysSince(archiving.publishedAt!)} 天，0 次还看不出什么。建议满 30 天再看。` : "近 30 天 0 次。如果是季节性问题，下次再出现时要记得恢复。",
          }
        }
        onClose={() => setArchiving(null)}
      />
    </Panel>
  );
}

function Rate({ c }: { c: KbCardUse }) {
  if (c.calls === 0)
    return (
      <span className="text-muted-foreground">
        <span aria-hidden>—</span>
        <span className="sr-only">没有调用，算不出成功率</span>
      </span>
    );
  if (c.successRate === null) return <span className="text-muted-foreground">样本不足</span>;
  return <b className="font-semibold tabular-nums">{Math.round(c.successRate * 100)}%</b>;
}

function Row({ c, all, tz, hit, onConditions, onSteps, onArchive }: { c: KbCardUse; all: KbCardUse[]; tz: string; hit: boolean; onConditions: () => void; onSteps: () => void; onArchive: () => void }) {
  const shared = c.markets.includes("ALL");
  const forked = [...new Set(c.forks.flatMap((f) => f.markets))];
  return (
    <li data-loc={c.id} tabIndex={-1} className={cn("grid gap-x-5 gap-y-2 border-b border-line py-3.5 outline-none last:border-0 @3xl:grid-cols-[minmax(0,1fr)_4rem_4.5rem_auto]", hit && cn(HIT, "-mx-2 rounded-sm bg-(--nav-soft) px-2"))}>
      <div className="min-w-0">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{c.title}</p>
        <p className={cn(NOTE, "mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1")}>
          <span>
            {QA_STAGE_LABEL[c.stage]}
            {c.publishedAt && ` · ${inTz(c.publishedAt, tz, "MM-dd")} 发布，${daysSince(c.publishedAt)} 天`}
            {shared && " · 全部站点共用"}
          </span>
          {!shared && (
            <Badge tone="purple" size="md">
              只给{countries(c.markets)}
            </Badge>
          )}
          {forked.length > 0 && <Badge size="md">{countries(forked)}用自己另存的那份</Badge>}
          {c.fresh && (
            <Badge tone="info" size="md">
              发布不足 30 天，先不判断
            </Badge>
          )}
        </p>
        {c.forkedFrom && <p className={NOTE}>另存自「{short(all.find((x) => x.id === c.forkedFrom)?.title ?? "已下架的卡")}」，共用那张再改，这份不会跟着变</p>}
        <details>
          <summary className="focus-ring inline-block cursor-pointer rounded-sm py-0.5 text-xs/5 text-(--semantic-color-text-link) pointer-coarse:py-2">看 {c.conditions.length} 条调用条件</summary>
          {c.conditions.length > 1 && <p className={cn(NOTE, "mt-1")}>{CONDITION_MODE_LABEL[c.conditionMode]}</p>}
          <ul className="mt-1 list-disc space-y-0.5 ps-4 text-sm marker:text-muted-foreground">
            {c.conditions.map((x) => (
              <li key={x} className="[overflow-wrap:anywhere]">
                {x}
              </li>
            ))}
          </ul>
        </details>
      </div>
      <div className="flex items-baseline gap-4 text-sm @3xl:contents">
        <p className="tabular-nums @3xl:text-right">
          <b className="font-semibold">{c.calls}</b> <span className="text-muted-foreground">次</span>
        </p>
        <p>
          <span className="text-muted-foreground @3xl:sr-only">成功率 </span>
          <Rate c={c} />
        </p>
      </div>
      <div className="-ml-2 flex flex-wrap items-center gap-0.5 self-start @3xl:-my-1 @3xl:ml-0 @3xl:flex-nowrap">
        <Button variant="ghost" size="sm" className="px-2 pointer-coarse:h-11" onClick={onConditions}>
          <PencilIcon />
          改调用条件
        </Button>
        <Button variant="ghost" size="sm" className="px-2 pointer-coarse:h-11" onClick={onSteps}>
          <ListOrderedIcon />
          改步骤
        </Button>
        <Button variant="ghost" size="sm" className="justify-start px-2 pointer-coarse:h-11 @3xl:min-w-24" onClick={onArchive}>
          <ArchiveIcon />
          {c.direct ? "下架" : "提交下架"}
        </Button>
        <CopyLink to={loc.cards(c.id)} what="这张卡" />
      </div>
    </li>
  );
}

function ConditionsDialog({ card, scope, onClose }: { card: KbCardUse | null; scope: KbScope; onClose: () => void }) {
  const [last, setLast] = useState(card);
  const [ask, setAsk] = useState<Ask | null>(null);
  if (card && card !== last) setLast(card);
  // 只有调用条件在列表数据里，保存要整张卡：打开时取一次最新的
  const item = useQuery({ queryKey: cardItemKey(last?.id ?? ""), queryFn: () => api.get<CardDetail>(`/api/v1/knowledge/cards/${last!.id}`), enabled: !!card });
  return (
    <>
      <Dialog open={!!card && !ask} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>改调用条件</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{last?.title}</DialogDescription>
          </DialogHeader>
          {last && item.isError ? <ErrorState error={item.error} onRetry={() => item.refetch()} /> : last && item.data ? <ConditionsForm key={`${item.data.card.id}:${item.data.card.version}`} use={last} detail={item.data} scope={scope} onAsk={setAsk} onClose={onClose} /> : <LoadingRows rows={3} />}
        </DialogContent>
      </Dialog>
      <SubmitDialog ask={ask} onClose={() => setAsk(null)} onSubmitted={onClose} />
    </>
  );
}

function ConditionsForm({ use, detail, scope, onAsk, onClose }: { use: KbCardUse; detail: CardDetail; scope: KbScope; onAsk: (a: Ask) => void; onClose: () => void }) {
  const qc = useQueryClient();
  const { update } = useUrlParams();
  const card = detail.card;
  const [list, setList] = useState(card.conditions);
  const [key] = useState(newKey);
  const act = useKbAction();
  const undo = useUndo();
  const clean = list.map((x) => x.trim()).filter(Boolean);
  const parsed = zCardConditions.safeParse(clean);
  const changed = clean.join("\n") !== card.conditions.join("\n");
  const off = !changed || !parsed.success;
  // 本人国家里还能另存的：这张卡适用、又没有自己那份的
  const mine = (scope.markets ?? []).filter((m) => m !== "ALL" && (card.markets.includes("ALL") || card.markets.includes(m)));
  const fork: KnowledgeMarket[] = scope.level === "local" && !use.direct && mine.length > 0 && !use.forks.some((f) => f.markets.some((m) => mine.includes(m))) ? mine : [];
  const change = () => ({ change: { t: "card_edit" as const, id: card.id, card: { ...toCardContent(cardToForm(card)), conditions: clean } }, versions: { [card.id]: card.version } });
  const save = () => {
    if (use.direct) return act.mutate(change(), { onSuccess: onClose });
    onAsk({ ...change(), title: `改经验卡「${short(card.title)}」的调用条件`, markets: card.markets, detail: <ChangedLines label="调用条件" before={card.conditions.join("\n")} after={clean.join("\n")} /> });
  };
  const other = useMutation({
    mutationFn: () => api.post<KbOpResult & { cardId: string }>(`/api/v1/knowledge/check/cards/${card.id}/fork`, { version: card.version, markets: fork, conditions: clean }, key),
    onSuccess: (r) => {
      toast.success(r.op.title, { action: { label: "撤销", onClick: () => undo.mutate(r.op.id) } });
      onClose();
      void refreshKb(qc).then(() => update(loc.cards(r.cardId)));
    },
    onError: (e) => {
      toast.error(errorText(e));
      if (e instanceof ApiError && e.status === 409) void refreshKb(qc);
    },
  });
  const busy = act.isPending || other.isPending;
  return (
    <>
      <p className="text-sm">买家的情况对上这些条件，AI 才会用这张卡（{CONDITION_MODE_LABEL[card.conditionMode]}）。0 次的卡可以看看条件是不是写得太具体，或少写了买家常用的说法。</p>
      <ul className="grid gap-2">
        {list.map((x, i) => (
          <li key={i} className="flex items-start gap-1">
            <Textarea rows={2} className="min-h-0" value={x} aria-label={`第 ${i + 1} 条调用条件`} onChange={(e) => setList(list.map((y, k) => (k === i ? e.target.value : y)))} />
            <Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-11" aria-label={`删掉第 ${i + 1} 条`} onClick={() => setList(list.filter((_, k) => k !== i))}>
              <XIcon />
            </Button>
          </li>
        ))}
      </ul>
      {list.length < CARD_CONDITIONS_MAX && (
        <Button type="button" variant="outline" size="sm" className="w-fit pointer-coarse:h-11" onClick={() => setList([...list, ""])}>
          <PlusIcon />
          加一条
        </Button>
      )}
      {!parsed.success && <p className="text-sm text-destructive">{clean.length === 0 ? "至少写一条调用条件" : clean.some((x) => x.length > CARD_CONDITION_MAX) ? `每条最多 ${CARD_CONDITION_MAX} 个字` : parsed.error.issues[0].message}</p>}
      {use.direct ? (
        <Reach markets={card.markets} scope={scope} />
      ) : (
        <div className="grid gap-1.5 rounded-md bg-muted px-3 py-2.5 text-sm">
          <p className="font-semibold">别的国家也在用这张卡，你不能直接改</p>
          {fork.length > 0 && <p>另存一份：马上生效，只有{countries(fork)}用你改的这份，别的国家不变。共用那张以后再改，这份不会跟着变。</p>}
          <p>提交修改：有权限的人通过后，用这张卡的国家一起变。通过前照旧。</p>
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        {fork.length > 0 && (
          <Button type="button" variant="outline" className="h-auto min-h-9 whitespace-normal" disabled={off} aria-disabled={busy || undefined} onClick={() => !busy && other.mutate()}>
            {other.isPending && <Spinner />}
            另存一份只给{countries(fork)}用
          </Button>
        )}
        <Button type="button" disabled={off} aria-disabled={busy || undefined} onClick={() => !busy && save()}>
          {act.isPending && <Spinner />}
          {use.direct ? "保存" : "提交修改"}
        </Button>
      </DialogFooter>
    </>
  );
}

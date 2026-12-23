"use client";

// 重复内容（API-KB-066、API-KB-069，REQ-KB-021）：问答和经验卡分开，一对一对左右比；合并前先看合并结果，永不自动合并
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, MergeIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CARD_CONDITION_MAX, CARD_CONDITIONS_MAX } from "@/contracts/cards";
import type { DupItem, DupKind, DupList, DupPair, DupScan, KbChange, KbScope, Side } from "@/contracts/kb-check";
import { QA_QUESTIONS_MAX, QA_STAGE_LABEL, type KnowledgeMarket } from "@/contracts/knowledge";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { diffText, mergeConditions, pairFacts, uniqText, type PairFacts } from "@/lib/kb-diff";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../../wb/wb-shared";
import { useUrlParams } from "../knowledge-ui";
import { checkKey, CopyLink, countries, HIT, joinMarkets, KEY_MARK, loc, Marked, NOTE, Reach, short, SideName, TIP, useKbAction, useReveal } from "./shared";
import { SubmitDialog, type Ask } from "./submit-dialog";

const PAGE = 5;
const GROUP = { merge: "建议合并", check: "先核对，再合并", distinct: "建议标「不是重复」", none: "还没有建议" } as const;
const groupOf = (p: DupPair) => p.advice?.do ?? "none";
const unitOf = (k: DupKind) => (k === "qa" ? "条" : "张");
const langNames = (l: string[]) => l.map((x) => LANG_LABEL[x] ?? x).join("、");
const sides = (p: DupPair, keep: Side): [DupItem, DupItem] => (keep === "a" ? [p.a, p.b] : [p.b, p.a]);
const versionsOf = (p: DupPair) => ({ [p.a.id]: p.a.version, [p.b.id]: p.b.version });

type Open = { what: "merge" | "keep"; pair: DupPair; side: Side };

export function DuplicatesBlock({ data, scope, kind, item, tz, onRequested }: { data: DupList; scope: KbScope; kind: DupKind; item: string | null; tz: string; onRequested: () => void }) {
  const { update } = useUrlParams();
  const act = useKbAction();
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<Open | null>(null);
  const [shown, setShown] = useState<Open | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  if (open && open !== shown) setShown(open);
  const list = data.items.filter((p) => p.kind === kind);
  const index = list.findIndex((p) => p.id === item);
  const visible = list.slice(0, Math.max(limit, index + 1));
  const groups = list.map(groupOf);
  useReveal(item, true);
  const unit = unitOf(kind);

  // 能直接改就执行，改不了的打开「提交修改」
  const run = (pair: DupPair, change: KbChange, title: string, markets: KnowledgeMarket[], detail?: React.ReactNode) => {
    const body = { change, versions: versionsOf(pair) };
    if (pair.direct) act.mutate(body, { onSuccess: () => setOpen(null) });
    else {
      setOpen(null);
      setAsk({ ...body, title, markets, detail });
    }
  };
  const base = (p: DupPair) => ({ kind: p.kind, a: p.a.id, b: p.b.id });
  const both = (p: DupPair) => joinMarkets(p.a.markets, p.b.markets);
  const distinct = (p: DupPair) =>
    run(
      p,
      { t: "distinct", ...base(p) },
      "标为不是重复",
      [],
      <ul className="list-disc ps-4 text-sm [overflow-wrap:anywhere]">
        <li>{p.a.name}</li>
        <li>{p.b.name}</li>
      </ul>,
    );
  const keepOne = (p: DupPair, side: Side) => run(p, { t: "keep", ...base(p), keep: side }, `只留「${short(p[side].name)}」，下架另一${unit}`, both(p), <KeepText pair={p} side={side} />);
  const merge = (p: DupPair, side: Side) => {
    const [keep, other] = sides(p, side);
    run(
      p,
      { t: "merge", ...base(p), keep: side },
      `合并到「${short(keep.name)}」`,
      both(p),
      <div className="grid gap-1 text-sm [overflow-wrap:anywhere]">
        <p>留下：{keep.name}</p>
        <p className="text-muted-foreground">下架：{other.name}</p>
      </div>,
    );
  };

  return (
    <>
      <Panel className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 max-md:p-4">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="type-section-title">两{unit}说的可能是同一件事</h2>
          <p className="mt-0.5 max-w-prose text-sm text-pretty text-muted-foreground">
            只有一边有的型号和数字标成<mark className={cn(KEY_MARK, "mx-1")}>这样</mark>，其他不同的字标灰底。每一对 AI 都给处理建议，最后由你定。
          </p>
        </div>
        <ToggleGroup type="single" variant="segment" size="sm" value={kind} aria-label="看哪类重复" onValueChange={(v) => v && (setLimit(PAGE), update(loc.dup(v as DupKind)))}>
          <ToggleGroupItem value="qa" className="px-3 tabular-nums pointer-coarse:h-10">
            问答 {data.counts.qa}
          </ToggleGroupItem>
          <ToggleGroupItem value="card" className="px-3 tabular-nums pointer-coarse:h-10">
            经验卡 {data.counts.card}
          </ToggleGroupItem>
        </ToggleGroup>
        <ScanBar scan={data.scan} tz={tz} onRequested={onRequested} />
      </Panel>
      {item && index < 0 && <p className={cn(TIP, "px-4 py-3")}>链接指到的那一对已经处理过，或其中一{unit}已经下架。30 天内处理的可以在「处理记录」里看到并撤销。</p>}
      {list.length === 0 ? (
        <Panel className="max-md:p-4">
          {data.scan === null ? (
            <EmptyState icon={RefreshCwIcon} title="还没有比对过" description="每周一凌晨会自动比对一次，也可以现在点「重新比对」。" />
          ) : (
            <EmptyState icon={CheckIcon} title={kind === "qa" ? "问答里没有要处理的重复" : "经验卡里没有要处理的重复"} description="标过「不是重复」的，内容没改就不再提示。之后新发布的内容和已有的太像时，比对后会出现在这里。" />
          )}
        </Panel>
      ) : (
        <ul className="grid gap-4">
          {visible.map((p, i) => (
            <li key={p.id} className="grid min-w-0 gap-4">
              {groups[i] !== groups[i - 1] && (
                <h3 className="pt-2 text-sm font-semibold tabular-nums">
                  {GROUP[groups[i]]} {groups.filter((g) => g === groups[i]).length} 对
                </h3>
              )}
              <PairPanel
                p={p}
                hit={p.id === item}
                busy={act.isPending && act.variables?.versions[p.a.id] !== undefined && act.variables.versions[p.b.id] !== undefined}
                onOpen={(what, side) => (what === "keep" && !p.direct ? keepOne(p, side) : setOpen({ what, pair: p, side }))}
                onDistinct={() => !act.isPending && distinct(p)}
              />
            </li>
          ))}
        </ul>
      )}
      {visible.length < list.length && (
        <Button variant="outline" size="sm" className="self-start pointer-coarse:h-11" onClick={() => setLimit(visible.length + PAGE)}>
          再列 {Math.min(PAGE, list.length - visible.length)} 对，还有 {list.length - visible.length} 对
        </Button>
      )}
      <Dialog open={open?.what === "merge"} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="sm:max-w-3xl">{shown && <MergeForm key={shown.pair.id} open={shown} scope={scope} pending={act.isPending} onClose={() => setOpen(null)} onMerge={(side) => merge(shown.pair, side)} />}</DialogContent>
      </Dialog>
      <ConfirmDialog
        open={open?.what === "keep"}
        onOpenChange={(o) => !o && setOpen(null)}
        title={`只留一${unit}，下架另一${unit}？`}
        confirmText={`下架另一${unit}`}
        destructive
        pending={act.isPending}
        desc={
          shown && (
            <div className="grid gap-3 text-left">
              <KeepText pair={shown.pair} side={shown.side} />
              <Reach markets={both(shown.pair)} scope={scope} />
            </div>
          )
        }
        onConfirm={() => shown && keepOne(shown.pair, shown.side)}
      />
      <SubmitDialog ask={ask} onClose={() => setAsk(null)} />
    </>
  );
}

function ScanBar({ scan, tz, onRequested }: { scan: DupScan | null; tz: string; onRequested: () => void }) {
  const qc = useQueryClient();
  const start = useMutation({
    mutationFn: () => api.post<{ scan: DupScan | null }>("/api/v1/knowledge/check/duplicates/scan"),
    onSuccess: () => {
      toast.success("开始比对，完成后自动刷新", { description: "内容没变的那些不会重复问 AI。" });
      onRequested();
    },
    onError: (e) => {
      toast.error(errorText(e));
      if (e instanceof ApiError && e.status === 409) return qc.invalidateQueries({ queryKey: checkKey });
    },
  });
  const running = scan?.status === "running";
  const s = scan?.stats;
  const when = scan && inTz(scan.finishedAt ?? scan.at, tz);
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-3">
      <p className={cn("min-w-0 flex-1 basis-60 tabular-nums", NOTE)} role="status">
        {!scan ? "还没有比对过。每周一凌晨自动比对一次。" : running ? "正在比对，完成后自动刷新。" : scan.status === "failed" ? `${when} 那次没比完：${scan.error ?? "出错了"}。已经给过建议的都留着，再比一次只补没完成的。` : `上次比对 ${when}，每周一凌晨自动再比一次。`}
        {!running && !!s?.failed && ` 有 ${s.failed} 对 AI 没给出建议，下次比对会再试。`}
        {!running && !!s?.unembedded && ` 有 ${s.unembedded} 条内容还没建好检索向量，这次没比。`}
        {!running && !!s?.truncated && ` 相似的太多，这次先列最像的，还有 ${s.truncated} 对没列。`}
      </p>
      <Button variant="outline" size="sm" className="pointer-coarse:h-11" aria-disabled={running || start.isPending || undefined} onClick={() => !running && !start.isPending && start.mutate()}>
        {running || start.isPending ? <Spinner /> : <RefreshCwIcon />}
        {running ? "正在比对" : "重新比对"}
      </Button>
    </div>
  );
}

function KeepText({ pair, side }: { pair: DupPair; side: Side }) {
  const [keep, other] = sides(pair, side);
  const unit = unitOf(pair.kind);
  const { models } = pairFacts(pair.kind, pair.a, pair.b);
  const extra = pair.kind === "qa" ? uniqText([...keep.questions, ...other.questions]).length - uniqText(keep.questions).length : uniqText([...keep.conditions, ...other.conditions]).length - uniqText(keep.conditions).length;
  const langs = other.langs.filter((x) => !keep.langs.includes(x));
  const lost = [extra > 0 && `${extra} ${pair.kind === "qa" ? "种问法" : "条调用条件"}`, langs.length > 0 && `${langNames(langs)}版`].filter(Boolean).join("和");
  return (
    <div className="grid gap-2 text-sm [overflow-wrap:anywhere]">
      <p>
        留下：<span className="text-foreground">{keep.name}</span>
      </p>
      <p>
        下架：<span className="text-foreground">{other.name}</span>
      </p>
      {models && (
        <p className="font-medium text-foreground">
          这两{unit}写的是不同产品（{models.map((m) => m.join("、")).join(" 与 ")}），下架后另一款的问题就没有答案了。
        </p>
      )}
      {lost && (
        <p className="text-foreground">
          下架那{unit}独有的 {lost}不会带过来。想带上就用「合并」。
        </p>
      )}
      {other.usedByCards > 0 && <p className="text-foreground">它还挂在 {other.usedByCards} 张经验卡的步骤上，下架后那些步骤查不到它。用「合并」会自动改挂到留下的这条。</p>}
      <p>下架的内容可以恢复。</p>
    </div>
  );
}

function PairPanel({ p, hit, busy, onOpen, onDistinct }: { p: DupPair; hit: boolean; busy: boolean; onOpen: (what: "merge" | "keep", side: Side) => void; onDistinct: () => void }) {
  const f = useMemo(() => pairFacts(p.kind, p.a, p.b), [p]);
  const clash = f.numbers[0].length > 0 && f.numbers[1].length > 0;
  const advised = groupOf(p);
  const distinct = (
    <Button size="sm" variant={advised === "distinct" ? "default" : "outline"} className="pointer-coarse:h-11" aria-disabled={busy || undefined} onClick={onDistinct}>
      {busy ? <Spinner /> : null}
      {p.direct ? "不是重复" : "提交：不是重复"}
    </Button>
  );
  return (
    <Panel data-loc={p.id} tabIndex={-1} aria-label={`疑似重复：${p.a.name} 与 ${p.b.name}`} className={cn("min-w-0 outline-none max-md:p-4", hit && HIT)}>
      <div className="flex items-start gap-3">
        <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
          <span className="tabular-nums">相似度 {Math.round(p.similarity * 100)}%</span>
          {!f.models && clash && (
            <Badge tone="warning" size="md" icon={<TriangleAlertIcon />}>
              两边数字不一样
            </Badge>
          )}
          {!f.models && !clash && f.far && (
            <Badge tone="warning" size="md" icon={<TriangleAlertIcon />}>
              两边回复差别大
            </Badge>
          )}
        </div>
        <CopyLink to={loc.dup(p.kind, p.id)} what="这一对" />
      </div>
      <AdviceLine p={p} models={f.models} />
      <Compare p={p} />
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {advised === "distinct" && distinct}
        <Button size="sm" variant={advised === "merge" ? "default" : "outline"} className="pointer-coarse:h-11" onClick={() => onOpen("merge", p.advice?.keep ?? betterSide(p))}>
          <MergeIcon />
          {p.direct ? "合并" : "提交合并"}
        </Button>
        {(["a", "b"] as const).map((s) => (
          <Button key={s} size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={() => onOpen("keep", s)}>
            <span>
              {p.direct ? "保留" : "提交：只留"}
              <SideName side={s} />
            </span>
          </Button>
        ))}
        {advised !== "distinct" && distinct}
      </div>
    </Panel>
  );
}

/** 建议怎么处理、为什么；先核对的用提醒色 */
function AdviceLine({ p, models }: { p: DupPair; models: PairFacts["models"] }) {
  const a = p.advice;
  const which = models && `一边是 ${models[0].join("、")}，另一边是 ${models[1].join("、")}。`;
  if (!a)
    return (
      <p className={cn(TIP, "mt-2")}>
        {p.adviceState === "changed" ? "上次比对之后内容改过，重新比对后给新的建议。" : p.adviceState === "failed" ? "AI 这次没给出建议，重新比对会再试。" : "AI 还没看到这一对，稍后会补上建议。"}
        {which}
      </p>
    );
  const Icon = a.do === "merge" ? MergeIcon : a.do === "check" ? TriangleAlertIcon : CheckIcon;
  return (
    <p className={cn("mt-2 flex items-start gap-2 rounded-md px-3 py-2.5 text-sm", a.do === "check" ? "bg-(--semantic-color-feedback-warning)/10" : "bg-(--semantic-color-surface-warm)")}>
      <Icon className={cn("mt-0.5 size-4 shrink-0", a.do === "check" && "text-(--semantic-color-feedback-warning)")} aria-hidden />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <b className="font-semibold">
          {a.do === "merge" ? "建议合并" : a.do === "check" ? "建议先核对" : "建议标「不是重复」"}
          {a.do === "merge" && a.keep && (
            <>
              ，留
              <SideName side={a.keep} />
            </>
          )}
          。
        </b>
        {a.why}
        {which}
      </span>
    </p>
  );
}

/** 没有建议留哪边时，合并默认留用得多的那边；一样多时留写得更细的 */
function betterSide(p: DupPair): Side {
  const score = (x: DupItem) => x.hits * 1e4 + x.answer.length + x.steps;
  return score(p.b) > score(p.a) ? "b" : "a";
}

function Compare({ p }: { p: DupPair }) {
  const [heads, bodies] = useMemo(() => [diffText(p.a.name, p.b.name), diffText(p.a.answer, p.b.answer)], [p]);
  return (
    <div className="mt-3 grid gap-5 md:grid-cols-2 md:gap-8">
      {(["a", "b"] as const).map((side, i) => {
        const x = p[side];
        return (
          <div key={side} className={cn("min-w-0", side === "b" && "max-md:border-t max-md:border-line max-md:pt-4")}>
            <p className="text-xs font-medium text-muted-foreground">
              <SideName side={side} />
              {!x.markets.includes("ALL") && ` · 只给${countries(x.markets)}`}
            </p>
            <h4 className="mt-0.5 text-base/6 font-semibold [overflow-wrap:anywhere]">
              <Marked bits={heads[i]} />
            </h4>
            {p.kind === "qa" ? (
              <>
                {x.questions.length > 1 && <p className={cn(NOTE, "mt-0.5 [overflow-wrap:anywhere]")}>另有问法：{x.questions.slice(1).join(" / ")}</p>}
                <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <Marked bits={bodies[i]} />
                </p>
              </>
            ) : (
              <ul className="mt-2 list-disc space-y-0.5 ps-4 text-sm marker:text-muted-foreground">
                {x.conditions.map((c) => (
                  <li key={c} className="[overflow-wrap:anywhere]">
                    {c}
                  </li>
                ))}
              </ul>
            )}
            <p className={cn(NOTE, "mt-2 tabular-nums")}>
              {(p.kind === "qa"
                ? [QA_STAGE_LABEL[x.stage], x.products.join("、"), x.langs.length ? `有${langNames(x.langs)}版` : "没有外语版", `近 30 天带进出稿 ${x.hits} 次`, x.usedByCards > 0 && `挂在 ${x.usedByCards} 张经验卡上`]
                : [QA_STAGE_LABEL[x.stage], x.products.join("、"), `${x.steps} 步`, `近 30 天调用 ${x.hits} 次`]
              )
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        );
      })}
    </div>
  );
}

const Warn = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-start gap-2 rounded-md bg-(--semantic-color-feedback-warning)/10 px-3 py-2.5 text-sm tabular-nums">
    <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
    <span className="min-w-0">{children}</span>
  </p>
);

function MergeForm({ open, scope, pending, onMerge, onClose }: { open: Open; scope: KbScope; pending: boolean; onMerge: (keep: Side) => void; onClose: () => void }) {
  const [side, setSide] = useState<Side>(open.side);
  const p = open.pair;
  const facts = useMemo(() => pairFacts(p.kind, p.a, p.b), [p]);
  const [keep, other] = sides(p, side);
  const isQa = p.kind === "qa";
  const unit = unitOf(p.kind);
  const clash = facts.numbers[0].length > 0 && facts.numbers[1].length > 0;
  const own = new Set(isQa ? uniqText(keep.questions) : mergeConditions(keep, { conditions: [], conditionMode: "any" }));
  const lines = isQa ? uniqText([...keep.questions, ...other.questions]) : mergeConditions(keep, other);
  const carried = other.langs.filter((l) => !keep.langs.includes(l));
  const max = isQa ? QA_QUESTIONS_MAX : CARD_CONDITIONS_MAX;
  const over = lines.length > max ? `合并后有 ${lines.length} ${isQa ? "种问法" : "条调用条件"}，最多 ${max} ${isQa ? "种" : "条"}。先删掉几条不需要的再合并。` : !isQa && lines.some((x) => [...x].length > CARD_CONDITION_MAX) ? `有一张卡的条件要「全部满足」，并成一条后超过 ${CARD_CONDITION_MAX} 个字。先把那张卡的条件改短再合并。` : null;
  const products = keep.products.length === 0 || other.products.length === 0 ? [] : [...new Set([...keep.products, ...other.products])];
  return (
    <>
      <DialogHeader>
        <DialogTitle>合并成一{unit}</DialogTitle>
        <DialogDescription>
          {isQa ? "回复选一边，两边的问法并到一起，语言版本一起带过去。" : "步骤选一边，两边的调用条件并到一起。"}另一{unit}会下架，可以撤销。
        </DialogDescription>
      </DialogHeader>
      {facts.models && (
        <Warn>
          <b className="font-semibold">产品不同，多半不是重复。</b>合并后，问 {facts.models[side === "a" ? 1 : 0].join("、")} 的买家会收到 {facts.models[side === "a" ? 0 : 1].join("、")} 的回复。
        </Warn>
      )}
      {!facts.models && clash && (
        <Warn>
          两边数字不一样：
          <SideName side="a" />有 {facts.numbers[0].join("、")}，<SideName side="b" />有 {facts.numbers[1].join("、")}。合并后只留选中那边的，先查资料确认。
        </Warn>
      )}
      <fieldset className="grid gap-2 text-sm md:grid-cols-2">
        <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{isQa ? "用哪边的回复" : "用哪边的标题和步骤"}</legend>
        {(["a", "b"] as const).map((s) => {
          const x = p[s];
          return (
            <label key={s} className={cn("flex cursor-pointer items-start gap-2.5 rounded-md border p-3 has-focus-visible:outline-2 has-focus-visible:outline-(--semantic-state-focus-ring)", side === s ? "border-(--semantic-color-text-link) bg-(--nav-soft)" : "border-border")}>
              <input type="radio" name="kb-merge-keep" className="mt-1 accent-(--semantic-color-text-link)" checked={side === s} onChange={() => setSide(s)} />
              <span className="min-w-0">
                <span className="block font-medium">
                  <SideName side={s} />
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {" "}
                    · 近 30 天 {x.hits} 次{isQa ? "" : ` · ${x.steps} 步`}
                  </span>
                </span>
                <span className="mt-0.5 line-clamp-3 [overflow-wrap:anywhere]">{isQa ? x.answer : x.name}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      <div className="grid gap-3 rounded-md bg-muted p-3 text-sm md:p-4">
        <p className="text-xs font-medium text-muted-foreground">合并后的样子</p>
        {!isQa && <p className="font-semibold [overflow-wrap:anywhere]">{keep.name}</p>}
        <div>
          <p className="mb-1 text-xs text-muted-foreground tabular-nums">
            {isQa ? "问法" : "调用条件"} {lines.length} {isQa ? "种" : "条，满足任一条就用"}
          </p>
          <ul className="grid gap-1">
            {lines.map((q) => (
              <li key={q} className="flex items-start justify-between gap-3">
                <span className="min-w-0 [overflow-wrap:anywhere]">{q}</span>
                {!own.has(q) && <span className="shrink-0 text-xs/5 text-(--semantic-color-text-link)">另一{unit}带来</span>}
              </li>
            ))}
          </ul>
        </div>
        {isQa && (
          <>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">回复</p>
              <p className="leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{keep.answer}</p>
            </div>
            <div>
              <p className="mb-1 text-xs text-muted-foreground">语言版本</p>
              {keep.langs.length + carried.length === 0 ? (
                <p>两条都没有外语版，合并后在「语种覆盖」里补。</p>
              ) : (
                <ul className="grid gap-1">
                  {keep.langs.map((l) => (
                    <li key={l}>{LANG_LABEL[l]}：照旧生效</li>
                  ))}
                  {carried.map((l) => (
                    <li key={l}>{LANG_LABEL[l]}：从另一条带过来，先进「待组长看」。它译的是另一条的回复，要对一遍意思</li>
                  ))}
                </ul>
              )}
            </div>
            {other.usedByCards > 0 && <p>另一条挂在 {other.usedByCards} 张经验卡的步骤上，会一起改挂到留下的这条。</p>}
          </>
        )}
        <p className={NOTE}>
          适用阶段：{QA_STAGE_LABEL[keep.stage]}
          {keep.stage !== other.stage && `（另一${unit}是${QA_STAGE_LABEL[other.stage]}，合并后以选中的为准）`} · 产品：{products.length ? products.join("、") : "通用"}
        </p>
      </div>
      <Reach markets={joinMarkets(p.a.markets, p.b.markets)} scope={scope} after={!p.direct} />
      {over && <p className="text-sm text-destructive">{over}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="button" disabled={!!over} aria-disabled={pending || undefined} onClick={() => !pending && onMerge(side)}>
          {pending ? <Spinner /> : <MergeIcon />}
          {p.direct ? `合并，下架另一${unit}` : "下一步：提交"}
        </Button>
      </DialogFooter>
    </>
  );
}

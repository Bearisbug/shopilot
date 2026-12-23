"use client";

// 语种覆盖（API-KB-059、API-KB-060，REQ-KB-020）：左边选语言，右边是这种语言缺的问答，近 30 天用得多的在前；勾选后让 AI 补一版，看过才生效
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, RotateCcwIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { VARIANT_DRAFT_MAX, type KbCoverage, type KbDraftResult, type KbGap, type KbWaiting } from "@/contracts/kb-check";
import { QA_ANSWER_MAX, QA_STAGE_LABEL, type KnowledgeQaResult, type QaVariantCompare, type QaVariantReviewBody } from "@/contracts/knowledge";
import { charCount } from "@/contracts/reception";
import { EmptyState, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, errorText } from "@/lib/api";
import { keyFacts } from "@/lib/kb-diff";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../../wb/wb-shared";
import { ReturnReasonDialog } from "../qa-variant-ui";
import { checkKey, CopyLink, HIT, loc, LocLink, NOTE, num, refreshKb, TIP, useReveal, useUndo } from "./shared";

const PAGE = 20;
const busy = (g: KbGap) => g.job?.status === "queued" || g.job?.status === "running";

/** 选中的语言、列多少条由检查页管：那里按它们取数 */
export function CoverageBlock({ data, asked, item, onMore, allLangs, loading }: { data: KbCoverage; asked: string | null; item: string | null; onMore: (n: number) => void; allLangs: boolean; loading: boolean }) {
  const qc = useQueryClient();
  const undo = useUndo();
  const lang = data.lang!;
  const [picked, setPicked] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState<KbWaiting | null>(null);
  const [forLang, setForLang] = useState(lang);
  if (forLang !== lang) {
    setForLang(lang);
    setPicked([]);
  }
  const outside = asked !== null && asked !== lang && !loading;
  const row = data.langs.find((l) => l.lang === lang)!;
  const free = data.items.filter((g) => !busy(g));
  const chosen = picked.filter((id) => free.some((g) => g.id === id));
  const batch = free.slice(0, VARIANT_DRAFT_MAX);
  const found = data.items.some((g) => g.id === item);
  useReveal(item, !loading);

  const draft = useMutation({
    mutationFn: (ids: string[]) => api.post<KbDraftResult>("/api/v1/knowledge/check/drafts", { lang, ids }),
    onSuccess: (r) => {
      setPicked([]);
      if (r.queued === 0) toast("这几条已经在写，或刚补过了，没有重复生成");
      else toast.success(`AI 开始写 ${r.queued} 条${LANG_LABEL[lang]}版`, { description: "写好后出现在「待组长看」里，通过才生效。", ...(r.op ? { action: { label: "撤销", onClick: () => undo.mutate(r.op!.id) } } : {}) });
      return qc.invalidateQueries({ queryKey: checkKey });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const toggle = (id: string) => {
    if (chosen.includes(id)) return setPicked(chosen.filter((x) => x !== id));
    if (chosen.length >= VARIANT_DRAFT_MAX) return void toast(`每次最多补 ${VARIANT_DRAFT_MAX} 条，先补这一批`);
    setPicked([...chosen, id]);
  };

  return (
    <>
      {allLangs && data.bare.count > 0 && data.bare.hits > 0 && (
        <p className="rounded-md bg-(--semantic-color-surface-warm) px-4 py-3 text-sm text-pretty tabular-nums">
          有 {data.bare.count} 条问答没有任何外语版。近 30 天 AI 出稿共带进问答 {num(data.totalHits)} 次，其中 {num(data.bare.hits)} 次（{Math.round((data.bare.hits / data.totalHits) * 100)}%）带的是它们。先补排在前面的，覆盖得最快。
        </p>
      )}
      {data.waiting.length > 0 && <ReviewQueue rows={data.waiting} onOpen={setReviewing} />}
      <Panel className="@container max-md:p-4">
        {outside && (
          <p className={cn(TIP, "mb-4")}>
            {LANG_LABEL[asked] ?? asked}不在你负责的站点里，下面是{LANG_LABEL[lang]}。
          </p>
        )}
        <div className="grid gap-5 @3xl:grid-cols-[15rem_minmax(0,1fr)] @3xl:gap-6">
          <nav aria-label="选语言" className="min-w-0">
            <h2 className="mb-1 text-sm font-semibold">已生效的外语版</h2>
            <ul className="-mx-2 grid">
              {data.langs.map((l) => (
                <li key={l.lang}>
                  <LocLink to={loc.lang(l.lang)} aria-current={l.lang === lang ? "true" : undefined} className="state-layer focus-ring relative grid gap-1.5 rounded-md px-2 py-2.5 aria-[current]:bg-(--nav-soft)">
                    <span className="flex items-baseline justify-between gap-2 text-sm">
                      <span className={cn(l.lang === lang && "font-semibold")}>{LANG_LABEL[l.lang]}</span>
                      <span className="tabular-nums">
                        <b className="font-semibold">{l.live}</b>
                        <span className="text-muted-foreground">
                          {" "}
                          / {l.total} · {l.pct}%
                        </span>
                      </span>
                    </span>
                    <span className="block h-1.5 overflow-hidden rounded-full bg-(--semantic-color-border-subtle)" aria-hidden>
                      <span className="block h-full rounded-full bg-(--semantic-color-text-link)" style={{ width: `${l.total ? (l.live / l.total) * 100 : 100}%` }} />
                    </span>
                    {l.review > 0 && <span className={NOTE}>另有 {l.review} 版待组长看，还没生效</span>}
                  </LocLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="min-w-0" aria-busy={loading || undefined}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="type-section-title">
                  缺{LANG_LABEL[lang]}版的问答 <span className="font-normal text-muted-foreground tabular-nums">{data.missing}</span>
                </h2>
                {data.missing > 0 && <p className={NOTE}>近 30 天共被带进 AI 出稿 {num(data.missingHits)} 次，次数多的排前面。带进出稿不等于被采用；次数是所有站点合计。</p>}
              </div>
              <CopyLink to={loc.lang(lang)} what={`${LANG_LABEL[lang]}缺口`} />
            </div>
            {item && !found && !outside && !loading && <p className={cn(TIP, "mt-3")}>链接指到的那条已经不缺{LANG_LABEL[lang]}版，或已经并进别的问答。</p>}
            {data.missing === 0 ? (
              <EmptyState
                icon={CheckIcon}
                title={row.review ? `没有缺的了，还有 ${row.review} 版待组长看` : `${LANG_LABEL[lang]}版都补齐了`}
                description={row.review ? "看过并通过后才算生效。" : `${row.total} 条已发布问答都有${LANG_LABEL[lang]}版。新发布的问答缺${LANG_LABEL[lang]}版时会出现在这里。`}
              />
            ) : (
              <>
                <label data-tour="kb-check-gaps" className="mt-3 flex min-h-9 w-fit items-center gap-3 text-sm tabular-nums pointer-coarse:min-h-11">
                  <Checkbox disabled={batch.length === 0} checked={batch.length > 0 && batch.every((g) => chosen.includes(g.id))} onCheckedChange={(v) => setPicked(v === true ? batch.map((g) => g.id) : [])} />
                  选中排在前面的 {batch.length} 条
                </label>
                <ul className="mt-3 border-t border-line">
                  {data.items.map((g) => (
                    <GapRow key={g.id} g={g} hit={g.id === item} on={chosen.includes(g.id)} toggle={() => toggle(g.id)} retry={() => !draft.isPending && draft.mutate([g.id])} />
                  ))}
                </ul>
                {data.items.length < data.missing && (
                  <Button variant="outline" size="sm" className="mt-3 pointer-coarse:h-11" aria-disabled={loading || undefined} onClick={() => !loading && onMore(data.items.length + PAGE)}>
                    {loading && <Spinner />}
                    再列 {Math.min(PAGE, data.missing - data.items.length)} 条，还有 {data.missing - data.items.length} 条
                  </Button>
                )}
                {chosen.length > 0 && (
                  <div role="region" aria-label="批量补外语版" className="sticky bottom-2 max-md:bottom-18 z-10 mt-3 flex flex-wrap items-center gap-2 rounded-md border border-border bg-popover p-2 pl-4 shadow-float">
                    <span className="flex-1 text-sm whitespace-nowrap tabular-nums" role="status">
                      已选 {chosen.length} 条
                    </span>
                    <Button variant="ghost" size="sm" className="pointer-coarse:h-11" onClick={() => setPicked([])}>
                      取消选择
                    </Button>
                    <Button size="sm" className="pointer-coarse:h-11" aria-disabled={draft.isPending || undefined} onClick={() => !draft.isPending && draft.mutate(chosen)}>
                      {draft.isPending ? <Spinner /> : <SparklesIcon />}
                      AI 补一版{LANG_LABEL[lang]}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </Panel>
      <ReviewDialog review={reviewing} rows={data.waiting} onMove={setReviewing} />
    </>
  );
}

function GapRow({ g, on, hit, toggle, retry }: { g: KbGap; on: boolean; hit: boolean; toggle: () => void; retry: () => void }) {
  return (
    <li data-loc={g.id} tabIndex={-1} className={cn("grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 border-b border-line py-3 outline-none last:border-0", hit && cn(HIT, "-mx-2 rounded-sm bg-(--nav-soft) px-2"))}>
      <Checkbox checked={on} disabled={busy(g)} onCheckedChange={toggle} aria-label={`选「${g.question}」`} className="mt-0.5" />
      <div className="min-w-0">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{g.question}</p>
        <p className={NOTE}>{[QA_STAGE_LABEL[g.stage], g.products.join("、"), g.langs.length ? `已有${g.langs.map((l) => LANG_LABEL[l]).join("、")}` : "没有任何外语版"].filter(Boolean).join(" · ")}</p>
        {busy(g) && (
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
            <Spinner className="size-3.5" />
            {g.job!.status === "queued" ? "排队中" : "AI 正在写"}
          </p>
        )}
        {g.job?.status === "failed" && (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-destructive">
            没写成：{g.job.error ?? "出错了"}
            <Button variant="outline" size="xs" className="text-foreground pointer-coarse:h-9" onClick={retry}>
              <RotateCcwIcon />
              重试
            </Button>
          </p>
        )}
        <details>
          <summary className="focus-ring inline-block cursor-pointer rounded-sm py-0.5 text-xs/5 text-(--semantic-color-text-link) pointer-coarse:py-2">看中文回复</summary>
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{g.answer}</p>
        </details>
      </div>
      <p className="text-right text-sm tabular-nums">
        <b className="font-semibold">{num(g.hits)}</b> <span className="text-muted-foreground">次</span>
      </p>
    </li>
  );
}

const fromText = (w: KbWaiting) => (w.from === "ai" ? "AI 补的" : w.from === "merge" ? "合并时从另一条带过来的，要对一遍意思" : `客服 ${w.byName ?? "（已离开）"} 补的`);

function ReviewQueue({ rows, onOpen }: { rows: KbWaiting[]; onOpen: (r: KbWaiting) => void }) {
  return (
    <Panel className="max-md:p-4">
      <h2 className="type-section-title">
        待组长看 <span className="font-normal text-muted-foreground tabular-nums">{rows.length}</span>
      </h2>
      <p className={NOTE}>通过后才生效。没通过前，AI 和客服都用不到这一版。</p>
      <ul className="scroll-y mt-2 max-h-80">
        {rows.map((r) => (
          <li key={`${r.id}:${r.lang}`} className="border-b border-line last:border-0">
            <button type="button" onClick={() => onOpen(r)} className="state-layer focus-ring relative flex min-h-11 w-full items-center gap-3 rounded-sm px-1 py-2 text-left text-sm [--focus-ring-offset:-2px]">
              <span className="min-w-0 flex-1">
                <span className="block [overflow-wrap:anywhere]">{r.question}</span>
                <span className={NOTE}>
                  {fromText(r)}
                  {r.diffs.length > 0 && ` · AI 找到 ${r.diffs.length} 处和中文对不上`}
                </span>
              </span>
              <Badge tone="warning" size="md">
                {LANG_LABEL[r.lang]}
              </Badge>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

const same = (a: KbWaiting, b: KbWaiting) => a.id === b.id && a.lang === b.lang;

function ReviewDialog({ review, rows, onMove }: { review: KbWaiting | null; rows: KbWaiting[]; onMove: (r: KbWaiting | null) => void }) {
  // 关闭动画期间还显示刚才那一版
  const [last, setLast] = useState(review);
  if (review && review !== last) setLast(review);
  // 列表刷新后用最新的一份：别人改过主回复时版本要跟上
  const now = last && (rows.find((r) => same(r, last)) ?? last);
  return (
    <Dialog open={!!review} onOpenChange={(o) => !o && onMove(null)}>
      <DialogContent className="sm:max-w-4xl">{now && <ReviewBody key={`${now.id}:${now.lang}:${now.text}`} r={now} rows={rows} onMove={onMove} />}</DialogContent>
    </Dialog>
  );
}

function ReviewBody({ r, rows, onMove }: { r: KbWaiting; rows: KbWaiting[]; onMove: (r: KbWaiting | null) => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState(r.text);
  const [returning, setReturning] = useState(false);
  const [checked, setChecked] = useState<{ text: string; cmp: QaVariantCompare } | null>(null);
  const label = LANG_LABEL[r.lang];
  const changed = text.trim() !== r.text;
  const cmp = checked && checked.text === text.trim() ? checked.cmp : null;
  const back = changed ? (cmp?.back ?? null) : (cmp?.back ?? r.back);
  const diffs = changed ? (cmp?.diffs ?? []) : (cmp?.diffs ?? r.diffs);
  const i = rows.findIndex((x) => same(x, r));
  const facts = keyFacts(r.answer);
  const missing = facts.filter((f) => !text.replace(/\s+/g, "").toLowerCase().includes((/\d+(?:[.,/]\d+)*/.exec(f)?.[0] ?? f).replace(/\s+/g, "").toLowerCase()));
  const tooLong = charCount(text.trim()) > QA_ANSWER_MAX;

  const act = useMutation({
    mutationFn: (body: QaVariantReviewBody) => api.post<KnowledgeQaResult>(`/api/v1/knowledge/qa/${r.id}/variants/${r.lang}/review`, { ...body, version: r.version }),
    onSuccess: (_r, body) => {
      toast.success(body.action === "approve" ? `${label}版已生效` : body.action === "return" ? "已退回给客服" : "没用这一版，回到缺口列表", body.action === "return" ? undefined : { description: "可以在「处理记录」里撤销。" });
      setReturning(false);
      onMove(rows.filter((_, k) => k !== i)[i] ?? null);
      return refreshKb(qc);
    },
    onError: (e) => {
      toast.error(errorText(e));
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) return refreshKb(qc);
    },
  });
  const compare = useMutation({
    mutationFn: () => api.post<QaVariantCompare>(`/api/v1/knowledge/qa/${r.id}/variants/compare`, { lang: r.lang, text: text.trim() }),
    onSuccess: (c) => setChecked({ text: text.trim(), cmp: c }),
    onError: (e) => toast.error(errorText(e)),
  });
  const run = (body: QaVariantReviewBody) => !act.isPending && act.mutate(body);
  return (
    <>
      <DialogHeader>
        <DialogTitle className="[overflow-wrap:anywhere]">{r.question}</DialogTitle>
        <DialogDescription>
          {label}版待看{i >= 0 && `，第 ${i + 1} / ${rows.length} 版`}。{fromText(r)}。先对中文回译和原回复的意思，再决定通过还是改。
        </DialogDescription>
      </DialogHeader>
      {r.outdated && <p className="rounded-md bg-(--semantic-color-feedback-warning)/10 px-3 py-2 text-sm">这一版写好之后，中文回复又改过。以现在的中文为准，对不上就改，或不用这一版重新补。</p>}
      {r.note && <p className="text-sm [overflow-wrap:anywhere]">客服说明：{r.note}</p>}
      <div className="grid gap-4 text-sm md:grid-cols-3">
        <div className="min-w-0">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">中文原回复</h3>
          <p className="leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{r.answer}</p>
        </div>
        <div className="min-w-0">
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">中文回译</h3>
          {back ? <p className="leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{back}</p> : <p className="leading-relaxed text-muted-foreground">{changed ? `${label}版改过了，之前的回译对不上了。` : "这一版还没有回译。"}</p>}
          {!back && (
            <Button type="button" variant="outline" size="sm" className="mt-2 pointer-coarse:h-11" aria-disabled={compare.isPending || !text.trim() || tooLong || undefined} onClick={() => !compare.isPending && text.trim() && !tooLong && compare.mutate()}>
              {compare.isPending ? <Spinner /> : <SparklesIcon />}
              让 AI 译回中文
            </Button>
          )}
        </div>
        <div className="min-w-0">
          <label htmlFor="kb-check-variant" className="mb-1 block text-xs font-medium text-muted-foreground">
            {label}版（可以直接改）
          </label>
          <Textarea id="kb-check-variant" lang={r.lang} rows={8} className="scroll-y max-h-96 min-h-40" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={tooLong || undefined} />
          {tooLong && <p className="mt-1 text-xs text-destructive">最多 {num(QA_ANSWER_MAX)} 个字</p>}
        </div>
      </div>
      {diffs.length > 0 && (
        <div className="rounded-md bg-(--semantic-color-feedback-warning)/10 px-3 py-2 text-sm">
          <p className="font-medium">AI 找到 {diffs.length} 处和中文对不上</p>
          <ul className="mt-1 list-disc ps-5 [overflow-wrap:anywhere]">
            {diffs.map((d, k) => (
              <li key={k}>{d}</li>
            ))}
          </ul>
        </div>
      )}
      {facts.length > 0 && (
        <div className="rounded-md bg-muted px-3 py-2">
          <p className="text-xs text-muted-foreground">原回复里的型号和数字，{label}版里要一个不差{missing.length > 0 && `。标橙的 ${missing.length} 个没找到，可能换了写法`}</p>
          <p className="mt-1 flex flex-wrap gap-1.5">
            {facts.map((f) => (
              <span key={f} className={cn("rounded-sm px-1.5 py-0.5 text-xs font-medium tabular-nums", missing.includes(f) ? "bg-(--semantic-color-feedback-warning)/18" : "bg-card")}>
                {f}
              </span>
            ))}
          </p>
        </div>
      )}
      <DialogFooter>
        {r.from === "member" ? (
          <Button type="button" variant="outline" aria-disabled={act.isPending || undefined} onClick={() => setReturning(true)}>
            退回给客服
          </Button>
        ) : (
          <Button type="button" variant="outline" aria-disabled={act.isPending || undefined} onClick={() => run({ action: "withdraw" })}>
            {act.isPending && act.variables?.action === "withdraw" && <Spinner />}
            不用这一版
          </Button>
        )}
        <Button type="button" aria-disabled={act.isPending || !text.trim() || tooLong || undefined} onClick={() => text.trim() && !tooLong && run({ action: "approve", ...(changed ? { text: text.trim() } : {}) })}>
          {act.isPending && act.variables?.action === "approve" ? <Spinner /> : <CheckIcon />}
          {changed ? "改后通过" : "通过"}
        </Button>
      </DialogFooter>
      <ReturnReasonDialog open={returning} pending={act.isPending} onOpenChange={setReturning} onSubmit={(reason) => run({ action: "return", reason })} />
    </>
  );
}


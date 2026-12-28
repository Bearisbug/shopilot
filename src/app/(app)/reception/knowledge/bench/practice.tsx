"use client";

// 练客服（FLOW-KB-TEST，API-KB-074 至 079）：选场景或自己写买家 → 像工作台一样对话 → 逐句点评。组长另看组员练得怎样。这次练习写在地址里（?practice=）
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, ArrowRightIcon, BookOpenTextIcon, CheckIcon, CircleAlertIcon, RotateCcwIcon, SendIcon, SparklesIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type { Me } from "@/contracts/auth";
import { BENCH_LIMIT, PRACTICE_DIM_LABEL, PRACTICE_DIMS, PRACTICE_GROUP_LABEL, PRACTICE_SCENARIOS, scenarioOf, type PracticeBrief, type PracticeGroup, type PracticeHome, type PracticeLine, type PracticeMember, type PracticeSession, type PracticeStartBody } from "@/contracts/bench";
import { api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useUrlParams } from "../knowledge-ui";
import { productLabel, useProducts } from "../qa-ui";

const key = ["knowledge-practice"] as const;
const URL = "/api/v1/knowledge/practice";
/** AI 要想一会儿：买家回话最长 20 秒，点评最长 45 秒加检索 */
const TIMEOUT_MS = 90_000;
const NONE = "none";
const GROUPS: PracticeGroup[] = ["must", "hard", "new"];
const tone = (n: number) => (n >= BENCH_LIMIT.passScore ? "success" : n >= 60 ? "warning" : "danger");

export function Practice({ me }: { me: Me }) {
  const qc = useQueryClient();
  const { params, update } = useUrlParams();
  const id = params.get("practice");
  const put = (s: PracticeSession) => {
    qc.setQueryData([...key, s.id], s);
    void qc.invalidateQueries({ queryKey: [...key, "home"] });
  };
  const start = useMutation({
    mutationFn: (body: PracticeStartBody) => api.post<PracticeSession>(URL, body, undefined, TIMEOUT_MS),
    onSuccess: (s) => {
      put(s);
      update({ practice: s.id }, "push");
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const session = useQuery({ queryKey: [...key, id], queryFn: () => api.get<PracticeSession>(`${URL}/${id}`), enabled: !!id, staleTime: Infinity });
  const home = () => update({ practice: null }, "push");
  if (!id) return <Home me={me} busy={start.isPending} onStart={start.mutate} onOpen={(x) => update({ practice: x }, "push")} />;
  if (session.isError)
    return (
      <ErrorState
        error={session.error}
        action={
          <Button variant="outline" onClick={home}>
            回到选场景
          </Button>
        }
      />
    );
  if (!session.data) return <LoadingRows rows={6} />;
  const s = session.data;
  if (s.status === "talking" && s.mine) return <Talk key={s.id} s={s} onChange={put} onBack={home} />;
  return <Review s={s} busy={start.isPending} onBack={home} onAgain={() => start.mutate({ scenarioId: s.scenarioId ?? undefined, prompt: s.prompt, shopId: s.shop.id, productId: s.product?.id })} />;
}

// ── 选场景 ──

function Home({ me, busy, onStart, onOpen }: { me: Me; busy: boolean; onStart: (b: PracticeStartBody) => void; onOpen: (id: string) => void }) {
  const home = useQuery({ queryKey: [...key, "home"], queryFn: () => api.get<PracticeHome>(URL) });
  const products = useProducts();
  const shops = me.active.shops.filter((s) => s.status !== "disconnected");
  const [pick, setPick] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [shopId, setShopId] = useState(shops[0]?.id ?? "");
  const [productId, setProductId] = useState(NONE);
  const form = useRef<HTMLElement>(null);
  const scenario = scenarioOf(pick);
  const same = !!scenario && prompt.trim() === scenario.prompt;
  const block = !shops.length ? "你还没有负责的店铺，请找管理员分配" : !prompt.trim() ? "选一个场景，或自己写一位买家" : same && scenario.needProduct && productId === NONE ? "这个场景要先选产品" : null;
  const choose = (id: string) => {
    setPick(id);
    setPrompt(scenarioOf(id)!.prompt);
    // 窄屏时表单在场景下面，选了就带过去
    if (!window.matchMedia("(min-width: 1024px)").matches) form.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  return (
    <div className="grid gap-4">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <Panel className="flex flex-col gap-5" aria-labelledby="practice-pick-title">
          <div>
            <h2 id="practice-pick-title" className="type-section-title">
              选一个场景
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">AI 扮演买家和你对话，练完逐句点评。不会发给真实买家，也不进考核。</p>
          </div>
          {GROUPS.map((g) => (
            <div key={g} role="group" aria-label={PRACTICE_GROUP_LABEL[g]}>
              <h3 className="mb-2 text-sm font-medium text-muted-foreground">{PRACTICE_GROUP_LABEL[g]}</h3>
              <ul className="grid gap-2 sm:grid-cols-2">
                {PRACTICE_SCENARIOS.filter((s) => s.group === g).map((s) => {
                  const done = home.data?.mine.find((m) => m.scenarioId === s.id && m.score !== null);
                  return (
                    <li key={s.id}>
                      <button type="button" aria-pressed={pick === s.id} onClick={() => choose(s.id)} className={cn("state-layer focus-ring flex h-full w-full flex-col gap-1 rounded-lg border border-border p-3 text-start", pick === s.id && "border-foreground inset-ring inset-ring-foreground")}>
                        <span className="font-medium">{s.title}</span>
                        <span className="text-xs text-muted-foreground">
                          买家{s.who}
                          {done && ` · 上次 ${done.score} 分`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </Panel>
        <section ref={form} aria-labelledby="practice-buyer-title" className="scroll-mt-4 lg:sticky lg:top-4">
          <Panel as="div" className="flex flex-col gap-3">
            <div>
              <h2 id="practice-buyer-title" className="type-section-title">
                买家是谁
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">选了场景会自动填好，可以直接改，也可以自己写。改过的不算必练。</p>
            </div>
            <Textarea aria-label="买家的提示词" rows={6} className="max-h-72" maxLength={BENCH_LIMIT.buyerPromptMax} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="写清楚：遇到什么事、想要什么、脾气怎样。如：收到的颜色不对，态度很好，但坚持要换货。" />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="practice-shop">店铺</FieldLabel>
                <Select value={shopId} onValueChange={setShopId}>
                  <SelectTrigger id="practice-shop" className="w-full">
                    <SelectValue placeholder="选一家店" />
                  </SelectTrigger>
                  <SelectContent>
                    {shops.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} · {s.market}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="practice-product">产品</FieldLabel>
                <Select value={productId} onValueChange={setProductId}>
                  <SelectTrigger id="practice-product" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>不指定</SelectItem>
                    {products.data?.items.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {productLabel(p)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <p className="text-xs text-muted-foreground">买家用这家店所在国家的语言说话，附中文意思。</p>
            <Button disabled={busy || !!block} onClick={() => onStart({ scenarioId: same ? scenario.id : undefined, prompt: prompt.trim(), shopId, productId: productId === NONE ? undefined : productId })}>
              {busy && <Spinner />}
              {busy ? "买家正在进来" : "开始练习"}
              {!busy && <ArrowRightIcon />}
            </Button>
            {block && <p className="text-xs text-muted-foreground">{block}</p>}
          </Panel>
        </section>
      </div>
      {home.isError ? (
        <ErrorState error={home.error} onRetry={() => home.refetch()} />
      ) : (
        <>
          {home.data?.team && <Team rows={home.data.team} tz={me.active.timezone} onOpen={onOpen} />}
          {!!home.data?.mine.length && <Mine rows={home.data.mine} tz={me.active.timezone} onOpen={onOpen} />}
        </>
      )}
    </div>
  );
}

function Mine({ rows, tz, onOpen }: { rows: PracticeBrief[]; tz: string; onOpen: (id: string) => void }) {
  return (
    <Panel aria-labelledby="practice-mine-title">
      <h2 id="practice-mine-title" className="type-section-title">
        我练过的
      </h2>
      <ul className="mt-2 divide-y divide-border">
        {rows.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5 text-sm">
            <span className="min-w-0 flex-1 basis-56">{m.title}</span>
            <span className="text-muted-foreground tabular-nums">{inTz(m.at, tz)}</span>
            <Badge tone={m.score === null ? "neutral" : tone(m.score)} size="md">
              {m.score === null ? "没练完" : `${m.score} 分`}
            </Badge>
            <Button size="sm" variant="ghost" onClick={() => onOpen(m.id)}>
              {m.score === null ? "接着练" : "看点评"}
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Team({ rows, tz, onOpen }: { rows: PracticeMember[]; tz: string; onOpen: (id: string) => void }) {
  const remind = useMutation({
    mutationFn: (p: PracticeMember) => api.post(`${URL}/remind`, { membershipId: p.membershipId }),
    onSuccess: (_, p) => toast.success(`已给 ${p.name} 发站内通知`),
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Panel aria-labelledby="practice-team-title">
      <h2 id="practice-team-title" className="type-section-title">
        组员练习情况
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">必练场景全部练过、最近一次平均 {BENCH_LIMIT.passScore} 分以上，标「可以上岗」。只用来带人，不进考核。</p>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">你负责的店铺还没有员工。</p>
      ) : (
        <Table className="mt-2 min-w-[44rem]">
          <TableHeader>
            <TableRow>
              {["组员", "练了", "必练", "必练平均", "首次到最近", "最常见的问题", "最近一次", "状态"].map((h) => (
                <TableHead key={h}>{h}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((p) => (
              <TableRow key={p.membershipId}>
                <TableCell className="font-medium">{p.name}</TableCell>
                <TableCell className="tabular-nums">{p.times} 次</TableCell>
                <TableCell className="tabular-nums">
                  {p.must.done} / {p.must.total}
                </TableCell>
                <TableCell className="tabular-nums">{p.avg ?? "—"}</TableCell>
                <TableCell className="tabular-nums">{p.trend ? `${p.trend.from} → ${p.trend.to}` : "—"}</TableCell>
                <TableCell>{p.weak ? PRACTICE_DIM_LABEL[p.weak] : "—"}</TableCell>
                <TableCell>
                  {p.last ? (
                    <Button size="sm" variant="ghost" className="-ms-2.5 tabular-nums" aria-label={`看 ${p.name} 最近一次练习`} onClick={() => onOpen(p.last!.id)}>
                      {inTz(p.last.at, tz)}
                    </Button>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>
                  {p.ready ? (
                    <Badge tone="success" size="md">
                      可以上岗
                    </Badge>
                  ) : (
                    <Button size="sm" variant="outline" aria-label={`提醒 ${p.name} 去练`} disabled={remind.isPending} onClick={() => remind.mutate(p)}>
                      提醒去练
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

// ── 对话 ──

function Bubble({ l, children }: { l: PracticeLine; children?: React.ReactNode }) {
  const me = l.from === "me";
  return (
    <li className={cn("flex flex-col gap-1.5", me && "items-end")}>
      <span className="sr-only">{me ? "客服：" : "买家："}</span>
      <div className={cn("max-w-[85%] rounded-lg px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]", me ? "bg-(--nav-soft)" : "border border-border bg-card")}>
        {l.text}
        {l.zh && <span className="mt-1 block border-t border-border pt-1 text-xs text-muted-foreground">{l.zh}</span>}
      </div>
      {children}
    </li>
  );
}

/** 窄屏上换到对话、点评时从头看起 */
function useFromTop() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!window.matchMedia("(min-width: 1024px)").matches) ref.current?.scrollIntoView({ block: "start" });
  }, []);
  return ref;
}

const Where = ({ s }: { s: PracticeSession }) => (
  <>
    {s.shop.name}
    {s.product && ` · ${s.product.name}`}
  </>
);

function Talk({ s, onChange, onBack }: { s: PracticeSession; onChange: (s: PracticeSession) => void; onBack: () => void }) {
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const box = useRef<HTMLOListElement>(null);
  const top = useFromTop();
  const say = useMutation({
    mutationFn: (text: string) => api.post<PracticeSession>(`${URL}/${s.id}/say`, { text, seen: s.lines.length }, undefined, TIMEOUT_MS),
    onSuccess: onChange,
    onError: (e, text) => {
      setDraft(text);
      toast.error(errorText(e));
    },
    onSettled: () => setSent(null),
  });
  const finish = useMutation({ mutationFn: () => api.post<PracticeSession>(`${URL}/${s.id}/finish`, {}, undefined, TIMEOUT_MS), onSuccess: onChange, onError: (e) => toast.error(errorText(e)) });
  const count = s.lines.length + (sent ? 1 : 0);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [count]);
  const replied = s.lines.some((l) => l.from === "me");
  // 买家说完最后一句，客服可以再收个尾
  const closed = s.over && s.lines.at(-1)?.from === "me";
  const busy = say.isPending || finish.isPending;
  const send = () => {
    const text = draft.trim();
    if (!text || busy || closed) return;
    setSent(text);
    setDraft("");
    say.mutate(text);
  };
  return (
    <div ref={top} className="grid min-h-0 scroll-mt-4 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      <Panel className="flex h-[36rem] max-h-[calc(100dvh-13rem)] min-h-96 flex-col gap-0 p-0!">
        <header className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Button size="icon-sm" variant="ghost" aria-label="回到选场景" onClick={onBack}>
            <ArrowLeftIcon />
          </Button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-medium">{s.title}</h2>
            <p className="truncate text-xs text-muted-foreground">
              练习 · <Where s={s} />
            </p>
          </div>
          <Button size="sm" variant={s.over ? "default" : "outline"} disabled={!replied || busy} onClick={() => finish.mutate()}>
            {finish.isPending && <Spinner className="size-3.5" />}
            {finish.isPending ? "正在点评" : "结束，看点评"}
          </Button>
        </header>
        <ol ref={box} tabIndex={0} aria-label="练习对话" aria-live="polite" className="focus-ring flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          {s.lines.map((l, i) => (
            <Bubble key={i} l={l} />
          ))}
          {sent && <Bubble l={{ from: "me", text: sent }} />}
          {say.isPending && !s.over && <li className="text-sm text-muted-foreground motion-safe:animate-pulse">买家正在输入…</li>}
          {s.over && !say.isPending && <li className="text-center text-xs text-muted-foreground">{closed ? "对话结束了，点「结束，看点评」" : "买家说完了，可以再回一句收尾，或直接看点评"}</li>}
        </ol>
        <div className="flex items-end gap-2 border-t border-border p-3">
          <Textarea
            aria-label="回复买家"
            rows={2}
            className="max-h-40 resize-none"
            maxLength={BENCH_LIMIT.lineMax}
            disabled={closed || finish.isPending}
            value={draft}
            placeholder="像平时一样回复，写中文也可以"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          <Button size="icon" aria-label="发送" disabled={!draft.trim() || busy || closed} onClick={send}>
            <SendIcon />
          </Button>
        </div>
      </Panel>
      <Panel className="flex flex-col gap-4 text-sm">
        <Goals s={s} />
        <Button asChild variant="outline">
          <a href="/knowledge?tab=qa" target="_blank" rel="noreferrer">
            <BookOpenTextIcon />
            查知识库（新窗口）
          </a>
        </Button>
        <p className="text-xs text-muted-foreground">和真实接待一样，先查再答。点评会对照知识库看你说得对不对。</p>
      </Panel>
    </div>
  );
}

function Goals({ s }: { s: PracticeSession }) {
  return (
    <>
      <div>
        <h2 className="type-section-title">这次练什么</h2>
        <ul className="mt-2 grid gap-1.5">
          {s.goals.map((g) => (
            <li key={g} className="flex gap-2">
              <CheckIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              {g}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="font-medium">买家</h3>
        <p className="mt-1 text-muted-foreground">{s.prompt}</p>
      </div>
    </>
  );
}

// ── 点评 ──

function Review({ s, busy, onAgain, onBack }: { s: PracticeSession; busy: boolean; onAgain: () => void; onBack: () => void }) {
  const top = useFromTop();
  const r = s.review;
  return (
    <div ref={top} className="grid scroll-mt-4 items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <Panel className="flex flex-col gap-4 lg:sticky lg:top-4">
        <div>
          <p className="text-sm text-muted-foreground">
            {!s.mine && `${s.by} · `}
            {s.title} · <Where s={s} />
          </p>
          <p className="mt-1 text-4xl font-semibold tabular-nums">
            {r ? r.total : "—"}
            <span className="ms-1 text-base font-normal text-muted-foreground">{r ? "分" : "还没练完"}</span>
          </p>
        </div>
        {r && (
          <dl className="grid gap-3">
            {PRACTICE_DIMS.map((d) => {
              const { score, note } = r.dims[d];
              return (
                <div key={d}>
                  <div className="flex justify-between text-sm">
                    <dt className="font-medium">{PRACTICE_DIM_LABEL[d]}</dt>
                    <dd className="tabular-nums">{score}</dd>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <div className={cn("h-full rounded-full", { success: "bg-(--semantic-color-feedback-success)", warning: "bg-(--semantic-color-feedback-warning)", danger: "bg-(--semantic-color-feedback-error)" }[tone(score)])} style={{ width: `${score}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{note}</p>
                </div>
              );
            })}
          </dl>
        )}
        <div className="flex gap-2">
          {s.mine && (
            <Button className="flex-1" disabled={busy} onClick={onAgain}>
              {busy ? <Spinner /> : <RotateCcwIcon />}
              再练一次
            </Button>
          )}
          <Button variant="outline" onClick={onBack}>
            {s.mine ? "换个场景" : "返回"}
          </Button>
        </div>
        {r && <p className="text-xs text-muted-foreground">AI 对照知识库点评，可能有误，拿不准时问组长。</p>}
      </Panel>
      <Panel className="min-w-0">
        <h2 className="type-section-title">{r ? "逐句点评" : "对话"}</h2>
        {s.lines.length === 0 ? (
          <EmptyState icon={SparklesIcon} title="还没有对话" />
        ) : (
          <ol className="mt-3 flex flex-col gap-4">
            {s.lines.map((l, i) => (
              <Bubble key={i} l={l}>
                {r?.notes
                  .filter((n) => n.line === i)
                  .map((n, j) => (
                    <div key={j} className={cn("w-full max-w-[85%] rounded-lg border p-3 text-sm [overflow-wrap:anywhere]", n.good ? "border-border" : "border-(--semantic-color-feedback-warning)")}>
                      <p className="flex gap-2">
                        {n.good ? <CheckIcon className="mt-0.5 size-4 shrink-0" aria-hidden /> : <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />}
                        <span>
                          <span className="font-medium">
                            {n.good ? "好" : "要改"} · {PRACTICE_DIM_LABEL[n.dim]}
                          </span>
                          　{n.text}
                        </span>
                      </p>
                      {n.better && (
                        <p className="mt-2 rounded-md bg-muted p-2">
                          <span className="flex items-center gap-1 text-xs text-muted-foreground">
                            <SparklesIcon className="size-3.5" aria-hidden />
                            可以这样说
                          </span>
                          {n.better}
                        </p>
                      )}
                      {n.source && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          依据：
                          {n.source.qaId ? (
                            <a href={`/knowledge?tab=qa&qa=${n.source.qaId}`} target="_blank" rel="noreferrer" className="focus-ring rounded-sm text-(--semantic-color-text-link) hover:underline">
                              {n.source.name}
                            </a>
                          ) : (
                            n.source.name
                          )}
                        </p>
                      )}
                    </div>
                  ))}
              </Bubble>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

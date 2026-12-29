"use client";

// 测 AI 的批量测试（FLOW-KB-TEST，API-KB-070 至 073）：选一套题 → 后台跑 → 答对多少、错在哪、去改哪里。这次看的测试写在地址里（?run=）
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlayIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Notice } from "@/components/orders/order-ui";
import { ErrorState, LoadingRows, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Me } from "@/contracts/auth";
import { BENCH_LIMIT, BENCH_SET_INFO, BENCH_SETS, BENCH_VERDICT_LABEL, type BenchAnswer, type BenchHome, type BenchItem, type BenchRunBody, type BenchRunDetail, type BenchRunView, type BenchSet, type BenchTally, type BenchVerdict } from "@/contracts/bench";
import { QA_STAGE_LABEL } from "@/contracts/knowledge";
import { api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useUrlParams } from "../knowledge-ui";
import { productLabel, useProducts } from "../qa-ui";
import { PromptBox, trialText, type Trial } from "./prompt-box";

export const benchKey = ["knowledge-bench"] as const;
export const useBenchHome = () =>
  useQuery({ queryKey: [...benchKey, "home"], queryFn: () => api.get<BenchHome>("/api/v1/knowledge/bench"), refetchInterval: (q) => (q.state.data?.runs.some((r) => r.status === "running") ? 5_000 : false) });

const TONE: Record<BenchVerdict, "success" | "danger" | "warning" | "neutral"> = { right: "success", wrong: "danger", handoff: "warning", none: "neutral", skip: "neutral", error: "neutral" };
const BAR = [
  { v: "right", color: "bg-(--semantic-color-feedback-success)" },
  { v: "wrong", color: "bg-(--semantic-color-feedback-error)" },
  { v: "handoff", color: "bg-(--semantic-color-feedback-warning)" },
  { v: "none", color: "bg-(--semantic-color-border-control)" },
] as const;

export function BatchTest({ me, onOpenQa, onNewQa }: { me: Me; onOpenQa: (id: string) => void; onNewQa: () => void }) {
  const qc = useQueryClient();
  const { params, update } = useUrlParams();
  const home = useBenchHome();
  const products = useProducts();
  const [set, setSet] = useState<BenchSet>("qa");
  const [productId, setProductId] = useState("");
  const [trial, setTrial] = useState<Trial>({ on: false, stage: "presale", text: null });
  const runs = home.data?.runs ?? [];
  const running = runs.find((r) => r.status === "running");
  const runId = params.get("run") ?? running?.id ?? runs[0]?.id ?? null;
  const start = useMutation({
    mutationFn: (body: BenchRunBody) => api.post<{ id: string }>("/api/v1/knowledge/bench/runs", body),
    onSuccess: (r) => {
      update({ run: r.id });
      void qc.invalidateQueries({ queryKey: benchKey });
    },
    onError: (e) => {
      toast.error(errorText(e));
      void qc.invalidateQueries({ queryKey: benchKey });
    },
  });
  const need = (set === "product" ? BENCH_LIMIT.productSize : BENCH_LIMIT.setSize) * (trial.on ? 2 : 1);
  const text = trialText(trial, home.data?.prompts);
  const block = running ? "有一次测试在跑，跑完再开始" : set === "product" && !productId ? "先选一个产品" : trial.on && !text ? "先写试用的提示词" : null;
  const go = () => start.mutate({ set, productId: set === "product" ? productId : undefined, trial: trial.on ? { stage: trial.stage, text } : undefined });

  if (home.isError) return <ErrorState error={home.error} onRetry={() => home.refetch()} />;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <Panel className="flex min-w-0 flex-col gap-4" aria-labelledby="bench-set-title">
        <h2 id="bench-set-title" className="type-section-title">
          选一套题
        </h2>
        <ul className="grid gap-2">
          {BENCH_SETS.map((k) => {
            const last = runs.find((r) => r.set === k && r.status === "done" && (k !== "product" || !productId || r.product?.id === productId));
            return (
              <li key={k}>
                <button type="button" aria-pressed={set === k} onClick={() => setSet(k)} className={cn("state-layer focus-ring w-full rounded-lg border border-border p-3 text-start", set === k && "border-foreground inset-ring inset-ring-foreground")}>
                  <span className="flex justify-between gap-2 text-sm font-medium">
                    {BENCH_SET_INFO[k].name}
                    <span className="shrink-0 font-normal text-muted-foreground tabular-nums">{k === "product" ? BENCH_LIMIT.productSize : `最多 ${BENCH_LIMIT.setSize}`} 题</span>
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">{BENCH_SET_INFO[k].note}</span>
                  {last && (
                    <span className="mt-1 block text-xs text-muted-foreground tabular-nums">
                      上次：{inTz(last.createdAt, me.active.timezone)}
                      {last.live.rate !== null && ` · 答对 ${last.live.rate}%`}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {set === "product" && (
          <Select value={productId} onValueChange={setProductId}>
            <SelectTrigger className="w-full" aria-label="哪个产品">
              <SelectValue placeholder="选一个产品" />
            </SelectTrigger>
            <SelectContent>
              {products.data?.items.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {productLabel(p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <PromptBox value={trial} onChange={setTrial} prompts={home.data?.prompts} canEdit={me.active.permissions.includes("reception.manage")} onHint="同一批题各答两遍，和线上版对比。只抽这个阶段的题，只在这次测试里生效。" />
        <div className="grid gap-1.5">
          <Button disabled={!!block || start.isPending || !home.data} onClick={go}>
            {start.isPending ? <Spinner /> : <PlayIcon />}
            开始测试
          </Button>
          <p className="text-xs text-muted-foreground tabular-nums">{block ?? (home.data ? `最多让 AI 答 ${need} 次，今天还剩 ${home.data.left} 次` : "")}</p>
        </div>
      </Panel>
      <div className="grid min-w-0 gap-4">
        <Panel className="min-w-0">
          {home.isPending ? <LoadingRows rows={5} /> : runId ? <RunResult key={runId} id={runId} runs={runs} onOpenQa={onOpenQa} onNewQa={onNewQa} /> : (
            <p className="grid min-h-72 place-content-center text-center text-sm text-muted-foreground">
              选好题，点「开始测试」，几分钟出结果。
              <br />
              改了知识库或提示词后再跑一遍，就知道变好还是变差。
            </p>
          )}
        </Panel>
        {runs.length > 1 && <History runs={runs} current={runId} tz={me.active.timezone} onPick={(id) => update({ run: id })} />}
      </div>
    </div>
  );
}

const setName = (r: BenchRunView) => `${BENCH_SET_INFO[r.set].name}${r.product ? ` · ${r.product.name}` : ""}`;

function RunResult({ id, runs, onOpenQa, onNewQa }: { id: string; runs: BenchRunView[]; onOpenQa: (id: string) => void; onNewQa: () => void }) {
  const q = useQuery({ queryKey: [...benchKey, "run", id], queryFn: () => api.get<BenchRunDetail>(`/api/v1/knowledge/bench/runs/${id}`), refetchInterval: (x) => (x.state.data?.run.status === "running" ? 2_500 : false) });
  const [show, setShow] = useState("bad");
  if (q.isPending) return <LoadingRows rows={5} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { run, items } = q.data;
  const now = (i: BenchItem): BenchVerdict => (i.overruled ? "right" : i.live!.verdict);
  const answered = items.filter((i) => i.live && (!run.trialStage || i.trial));
  const rows = answered.filter((i) => (show === "all" ? true : show === "changed" ? !!i.trial && i.trial.verdict !== now(i) : now(i) !== "right" || (!!i.trial && i.trial.verdict !== "right")));
  // 和同一套题的上一次比：带试用版的那次也按线上版算
  const prev = runs.find((r) => r.id !== run.id && r.createdAt < run.createdAt && r.status === "done" && r.set === run.set && r.product?.id === run.product?.id && r.trialStage === run.trialStage);
  const filters = [["bad", "没答对的"], ...(run.trialStage ? [["changed", "两版不同的"]] : []), ["all", "全部"]];
  return (
    <div className="grid gap-5">
      {run.status === "running" && (
        <div role="status" className="grid gap-2 text-sm">
          <p className="flex items-center gap-2">
            <Spinner className="size-4" />
            {run.total === null ? "正在出题" : `AI 正在逐题作答，已答 ${run.done} / ${run.total}`}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full bg-primary transition-[width]" style={{ width: `${run.total ? (run.done / run.total) * 100 : 2}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">可以离开这一页，跑完回来看。</p>
        </div>
      )}
      {run.error && <Notice tone="warn">{run.error}</Notice>}
      {run.done > 0 && (
        <>
          <div className="flex flex-wrap gap-x-8 gap-y-5">
            <Score title={run.trial ? `线上版${QA_STAGE_LABEL[run.trialStage!]}提示词` : setName(run)} t={run.live} prev={prev?.live.rate ?? null} />
            {run.trial && <Score title="试用版提示词" t={run.trial} prev={null} />}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="type-section-title">逐题结果</h2>
              <ToggleGroup type="single" variant="segment" size="sm" value={show} onValueChange={(v) => v && setShow(v)} aria-label="看哪些题">
                {filters.map(([v, l]) => (
                  <ToggleGroupItem key={v} value={v} className="px-2.5">
                    {l}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            {rows.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">{show === "changed" ? "两版的结果都一样。" : run.status === "running" ? "到现在都答对了。" : "这一套都答对了。"}</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {rows.map((i) => (
                  <ItemRow key={i.id} i={i} verdict={now(i)} onOpenQa={onOpenQa} onNewQa={onNewQa} />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Score({ title, t, prev }: { title: string; t: BenchTally; prev: number | null }) {
  const out = t.skip + t.error;
  return (
    <div className="min-w-0 flex-1 basis-64">
      <p className="text-sm text-muted-foreground">{title}</p>
      <p className="mt-1 text-4xl font-semibold tabular-nums">
        {t.rate === null ? "—" : `${t.rate}%`}
        <span className="ms-2 text-sm font-normal text-muted-foreground">
          答对 {t.right} / {t.counted} 题{prev !== null && `，上次 ${prev}%`}
        </span>
      </p>
      <div className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {BAR.map(({ v, color }) => t[v] > 0 && <span key={v} className={color} style={{ width: `${(t[v] / t.counted) * 100}%` }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
        {BAR.map(({ v, color }) => (
          <li key={v} className="flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", color)} aria-hidden />
            {BENCH_VERDICT_LABEL[v]} {t[v]}
          </li>
        ))}
        {out > 0 && <li>另有 {out} 题判不了或 AI 出错，不计入</li>}
      </ul>
    </div>
  );
}

const answerText = (a: BenchAnswer) => (
  <>
    {a.answerZh ?? (a.answer || "（没有回答）")}
    {a.answerZh && <span className="mt-0.5 block text-xs text-muted-foreground">{a.answer}</span>}
  </>
);

function ItemRow({ i, verdict, onOpenQa, onNewQa }: { i: BenchItem; verdict: BenchVerdict; onOpenQa: (id: string) => void; onNewQa: () => void }) {
  const qc = useQueryClient();
  const live = i.live!;
  const overrule = useMutation({
    mutationFn: (overruled: boolean) => api.patch(`/api/v1/knowledge/bench/items/${i.id}`, { overruled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: benchKey }),
    onError: (e) => toast.error(errorText(e)),
  });
  const rows: Array<[string, React.ReactNode]> = [
    [i.trial ? "线上版" : "AI 回答", answerText(live)],
    ...(i.trial ? [["试用版", answerText(i.trial)] as [string, React.ReactNode]] : []),
    ["标准答案", i.standard ?? "产品档案里没写，应该说要核实"],
    ["判断", i.overruled ? "已改判为答对" : i.trial && i.trial.reason !== live.reason ? `线上版：${live.reason}　试用版：${i.trial.reason}` : live.reason],
  ];
  return (
    <li className="grid gap-2 py-4 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge tone={TONE[verdict]} size="md">
          {i.trial && "线上："}
          {BENCH_VERDICT_LABEL[verdict]}
        </Badge>
        {i.trial && (
          <Badge tone={TONE[i.trial.verdict]} size="md">
            试用：{BENCH_VERDICT_LABEL[i.trial.verdict]}
          </Badge>
        )}
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{i.questionZh ?? i.question}</span>
        {i.questionZh && <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{i.question}</span>}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="col-span-2 grid grid-cols-subgrid">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        {verdict !== "right" && (live.card ? (
          <Button asChild size="sm" variant="outline">
            <Link href={`/knowledge?tab=cards&card=${live.card.id}`}>看用到的经验卡</Link>
          </Button>
        ) : null)}
        {verdict !== "right" && (live.qa ? (
          <Button size="sm" variant="outline" onClick={() => onOpenQa(live.qa!.id)}>
            看用到的问答
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={onNewQa}>
            补一条问答
          </Button>
        ))}
        {i.conversationId && (
          <Button asChild size="sm" variant="ghost">
            <Link href={`/wb/${i.conversationId}`}>看原会话</Link>
          </Button>
        )}
        {live.verdict !== "right" && live.verdict !== "error" && (
          <Button size="sm" variant="ghost" disabled={overrule.isPending} onClick={() => overrule.mutate(!i.overruled)}>
            {i.overruled ? "撤回改判" : i.trial ? "线上版其实答对了" : "判错了，其实答对"}
          </Button>
        )}
      </div>
    </li>
  );
}

function History({ runs, current, tz, onPick }: { runs: BenchRunView[]; current: string | null; tz: string; onPick: (id: string) => void }) {
  return (
    <Panel aria-labelledby="bench-history-title">
      <h2 id="bench-history-title" className="type-section-title">
        测过的
      </h2>
      <ul className="mt-2 max-h-80 divide-y divide-border overflow-y-auto">
        {runs.map((r) => (
          <li key={r.id}>
            <button type="button" aria-current={r.id === current || undefined} onClick={() => onPick(r.id)} className={cn("state-layer focus-ring flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-md px-2 py-2.5 text-start text-sm", r.id === current && "bg-accent")}>
              <span className="min-w-0 flex-1 basis-56">
                {setName(r)}
                {r.trialStage && <span className="text-muted-foreground">（带试用提示词）</span>}
              </span>
              <span className="text-muted-foreground">{r.by}</span>
              <span className="text-muted-foreground tabular-nums">{inTz(r.createdAt, tz)}</span>
              <span className="w-32 text-end tabular-nums">{r.status === "running" ? "在跑" : r.live.rate === null ? "没跑成" : r.trial ? `${r.live.rate}% → ${r.trial.rate ?? "—"}%` : `${r.live.rate}%`}</span>
              {r.status === "failed" && r.error && <span className="w-full text-xs text-muted-foreground">{r.error}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

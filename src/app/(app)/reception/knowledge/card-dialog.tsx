"use client";

// 写卡弹窗（API-KB-030、API-KB-032、API-KB-012 带卡测试）：新建与编辑共用一张表单，保存即发布，内容没变不写新版本；
// 左边填表，右边流程图实时预览，编辑时标出和已保存版本比改了哪几步、逐句列出改了什么；编辑时可写「这次改了什么」，写进版本记录。
// 新建前先查重（API-KB-068）；别的国家也在用、本人改不了的，保存换成「提交修改」（API-KB-064）。
// 字段多，输入停 3 秒自动存本机草稿（按用户、商户、卡与版本区分），提交成功后清掉。
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FlaskConicalIcon } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch, type Control, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import { CARD_ACTION_LABEL, CARD_NOTE_MAX, CONDITION_MODE_LABEL, type CardContent, type CardDetail, type CardResult, type ExperienceCard } from "@/contracts/cards";
import { charCount } from "@/contracts/reception";
import type { KnowledgeTestResult } from "@/contracts/knowledge";
import type { Product } from "@/contracts/products";
import { Notice } from "@/components/orders/order-ui";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { keepFocus } from "@/components/ui/overlay-lifecycle";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { cardFormSchema, cardToForm, previewSteps, toCardContent, upgradeFormValues, type CardFormValues } from "@/lib/card-form";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../wb/wb-shared";
import { diffCard } from "./card-diff";
import { CardFields } from "./card-fields";
import { ChangedLines } from "./check/lines";
import { canDirect, joinMarkets, Reach, short, useKbScope } from "./check/shared";
import { CarriedText, SimilarDialog, useSimilarGate } from "./check/similar";
import { SubmitDialog, type Ask } from "./check/submit-dialog";
import { FlowChart, type FlowQa } from "./card-flow";
import { cardItemKey, cardsKey, usePublishedQa } from "./cards-ui";
import { marketsText } from "./knowledge-ui";
import { stageText, useProducts } from "./qa-ui";

/** 版本冲突：提示刷新到最新内容 */
function conflictText(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  return "这张经验卡刚被别人改过，已刷新为最新内容，请核对后再保存。";
}

/** 弹窗：cardId 为空是新建（保存即发布）；有 cardId 时先取详情再编辑 */
export function CardDialog({ me, open, cardId, onClose }: { me: Me; open: boolean; cardId: string | null; onClose: () => void }) {
  const item = useQuery({ queryKey: cardItemKey(cardId ?? ""), queryFn: () => api.get<CardDetail>(`/api/v1/knowledge/cards/${cardId}`), enabled: open && Boolean(cardId) });
  const card = item.data?.card;
  const scope = useKbScope();
  // 查重时转去改原有的那张：刚写的内容带过去给人抄
  const [carried, setCarried] = useState<{ id: string; lines: string[] } | null>(null);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl lg:max-w-6xl">
        <DialogHeader>
          <DialogTitle>{cardId ? "编辑经验卡" : "新建经验卡"}</DialogTitle>
          <DialogDescription>
            {!cardId ? "保存即发布：买家情况满足调用条件时，AI 按步骤出稿。" : canDirect(scope.data, card?.markets ?? []) ? "保存即发布；内容没变不写新版本。保存后立即生效，AI 之后的出稿按新内容。" : "提交后等有权限的人通过才生效，通过前 AI 照现在的内容出稿。"}
          </DialogDescription>
        </DialogHeader>
        {cardId && item.isError ? (
          <ErrorState error={item.error} onRetry={() => item.refetch()} />
        ) : (cardId && !card) || scope.isPending ? (
          <LoadingRows rows={6} />
        ) : (
          // key：切换到另一张或版本变了时重建表单
          <CardForm key={card ? `${card.id}:${card.version}` : "new"} me={me} card={card} onClose={onClose} onStale={() => item.refetch()} carried={carried && carried.id === cardId ? carried.lines : null} onCarry={(id, lines) => setCarried({ id, lines })} />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Draft = { values: CardFormValues; savedAt: string };
const DRAFT_DELAY_MS = 3_000;

function draftKeyOf(me: Me, card?: ExperienceCard) {
  return `shopilot:card-draft:${me.user.id}:${me.active.merchantId}:${card ? `${card.id}:${card.version}` : "new"}`;
}
function readDraft(key: string): Draft | null {
  try {
    const raw = window.localStorage.getItem(key);
    const d = raw ? (JSON.parse(raw) as Draft) : null;
    return d && d.values && typeof d.savedAt === "string" ? { ...d, values: upgradeFormValues(d.values) } : null;
  } catch {
    return null;
  }
}

type CardFormProps = { me: Me; card?: ExperienceCard; onClose: () => void; onStale: () => void; carried: string[] | null; onCarry: (id: string, lines: string[]) => void };

function CardForm({ me, card, onClose, onStale, carried, onCarry }: CardFormProps) {
  const qc = useQueryClient();
  const products = useProducts();
  const [key, setKey] = useState(newKey);
  const scope = useKbScope().data;
  // 只能管本国内容的人，新建默认只给自己的国家用
  const own = scope?.level === "local" && scope.markets?.length ? scope.markets : null;
  const initial = card ? cardToForm(card) : { ...cardToForm(), ...(own ? { markets: own } : {}) };
  const draftKey = draftKeyOf(me, card);
  // 首帧前恢复本机草稿（INT-021）
  const [restored] = useState(() => readDraft(draftKey));
  const [savedAt, setSavedAt] = useState<string | null>(restored?.savedAt ?? null);
  const [draftError, setDraftError] = useState(false);
  const [note, setNote] = useState("");
  const noteLong = charCount(note.trim()) > CARD_NOTE_MAX;
  const form = useForm<CardFormValues>({ resolver: zodResolver(cardFormSchema), mode: "onTouched", defaultValues: restored?.values ?? initial });
  const tz = me.active.timezone;

  const saveDraft = () => {
    try {
      const at = new Date().toISOString();
      window.localStorage.setItem(draftKey, JSON.stringify({ values: form.getValues(), savedAt: at } satisfies Draft));
      setSavedAt(at);
      setDraftError(false);
    } catch {
      setDraftError(true);
    }
  };
  const discardDraft = () => {
    window.localStorage.removeItem(draftKey);
    setSavedAt(null);
    form.reset(initial);
  };
  // 输入停 3 秒存一次草稿；没改过（还是初始内容）不存
  const values = useWatch({ control: form.control });
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (!form.formState.isDirty) return;
    const t = setTimeout(saveDraft, DRAFT_DELAY_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只跟随表单内容变化
  }, [values]);

  const save = useMutation({
    mutationFn: (v: CardFormValues) => {
      const body = toCardContent(v);
      if (!card) return api.post<CardResult>("/api/v1/knowledge/cards", body, key);
      return api.patch<CardResult>(`/api/v1/knowledge/cards/${card.id}`, { version: card.version, card: body, ...(note.trim() ? { note: note.trim() } : {}) });
    },
    onSuccess: (r) => {
      window.localStorage.removeItem(draftKey);
      toast.success(!card ? "已发布新经验卡" : r.card.version === card.version ? "内容没有变化" : `已保存为第 ${r.card.version} 版`, {
        description: r.card.embedded ? undefined : "检索向量稍后在后台补上，最多 5 分钟后 AI 出稿才找得到这张卡。",
      });
      qc.invalidateQueries({ queryKey: cardsKey });
      qc.invalidateQueries({ queryKey: cardItemKey(r.card.id) });
      onClose();
    },
    onError: (e) => {
      const stale = conflictText(e);
      if (stale) {
        saveDraft();
        toast.error(stale, { description: "你填的内容已存为本机草稿。" });
        qc.invalidateQueries({ queryKey: cardsKey });
        return onStale();
      }
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      for (const [path, message] of Object.entries(fields ?? {})) form.setError(path as keyof CardFormValues, { message });
      toast.error(errorText(e));
      setKey(newKey());
    },
  });

  const gate = useSimilarGate<CardFormValues>((v) => save.mutate(v));
  const [ask, setAsk] = useState<Ask | null>(null);
  const markets = useWatch({ control: form.control, name: "markets" });
  const reach = joinMarkets(card?.markets ?? [], markets);
  const direct = canDirect(scope, reach);
  // 新卡与已下架的不能走提交，只能由改得了的人处理
  const blocked = !direct && (!card || card.status !== "published");
  const busy = save.isPending || gate.pending;
  const submit = (v: CardFormValues) => {
    if (busy || blocked || noteLong) return;
    if (!card) return gate.run({ kind: "card", title: v.title.trim(), conditions: v.conditions.map((c) => c.value.trim()).filter(Boolean) }, v);
    if (direct) return save.mutate(v);
    setAsk({
      change: { t: "card_edit", id: card.id, card: toCardContent(v) },
      versions: { [card.id]: card.version },
      title: `改经验卡「${short(card.title)}」`,
      markets: reach,
      detail: note.trim() ? <ChangedLines label="这次改了什么" before={null} after={note.trim()} /> : undefined,
    });
  };

  return (
    <form noValidate onSubmit={form.handleSubmit(submit)} className="flex min-w-0 flex-col gap-4">
      {restored && (
        <Notice tone="info">
          已恢复你 {inTz(restored.savedAt, tz)} 存在本机的草稿。
          <Button type="button" variant="link" size="sm" className="h-auto px-1 py-0" onClick={discardDraft}>
            丢弃草稿
          </Button>
        </Notice>
      )}
      {carried && <CarriedText lines={carried} />}
      {card?.status === "archived" && <Notice tone="info">这张卡目前已下架，AI 出稿不会用；保存只改内容，不改状态。</Notice>}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <CardFields form={form} />
          {card && (
            <Field data-invalid={noteLong || undefined}>
              <div className="flex items-end justify-between gap-3">
                <FieldLabel htmlFor="card-note">这次改了什么（选填）</FieldLabel>
                <span className={cn("text-xs tabular-nums", noteLong ? "text-destructive" : "text-muted-foreground")}>
                  {charCount(note.trim())} / {CARD_NOTE_MAX}
                </span>
              </div>
              <Input id="card-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如 第 2 步改成先查物流再道歉" aria-invalid={noteLong || undefined} />
              {noteLong ? <FieldError>改动说明最多 {CARD_NOTE_MAX} 个字</FieldError> : <FieldDescription>写进版本记录，卡详情的改前改后里显示。</FieldDescription>}
            </Field>
          )}
          <TestBox form={form} card={card} />
          <PublishSummary control={form.control} products={products.data?.items ?? []} when={!card ? "发布后 AI 出稿立即可用" : direct ? "保存后立即生效" : "通过后生效"} />
        </div>
        <FlowPreview control={form.control} card={card} />
      </div>

      {blocked ? (
        <Notice tone="info">{card ? "别的国家也用得到这张，要由能改共用内容的人处理。" : "你的知识库权限只能新建只给自己负责国家用的经验卡，请在「适用站点」里只选你负责的国家。"}</Notice>
      ) : !direct ? (
        <Notice tone="info">别的国家也在用这张卡，你改完要提交，有权限的人通过后才生效。只想改本国的，可以在「检查 › 经验卡使用」里另存一份。</Notice>
      ) : (
        card?.status === "published" && <Reach markets={reach} scope={scope} />
      )}
      <DialogFooter className="items-center sm:justify-between">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Button type="button" variant="ghost" size="sm" onClick={saveDraft}>
            保存草稿
          </Button>
          {/* 常驻插槽：有无保存时间都占同一行，不挤动按钮（RESP-010） */}
          <span role="status" className={cn("min-w-28 whitespace-nowrap tabular-nums", draftError && "text-destructive")}>
            {draftError ? "草稿没存上，再点一次" : savedAt ? `草稿 ${inTz(savedAt, tz).slice(-5)} 已存` : ""}
          </span>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onMouseDown={keepFocus} onClick={onClose}>
            取消
          </Button>
          {/* aria-disabled：按下后不失焦，提交中仍可被读屏发现（A11Y-013） */}
          <Button type="submit" disabled={blocked} aria-disabled={busy || undefined}>
            {busy && <Spinner />}
            {!card ? "发布" : direct ? "保存" : "提交修改"}
          </Button>
        </div>
      </DialogFooter>
      <SimilarDialog gate={gate} onPick={(x, v) => onCarry(x.id, [v.title.trim(), ...v.conditions.map((c) => c.value.trim()), ...v.steps.map((s, i) => (s.text.trim() ? `${i + 1}. ${s.text.trim()}` : ""))])} />
      <SubmitDialog
        ask={ask}
        onClose={() => setAsk(null)}
        onSubmitted={() => {
          window.localStorage.removeItem(draftKey);
          onClose();
        }}
      />
    </form>
  );
}

/** 右边的流程图预览：跟着表单实时变；编辑已有的卡时标出改了哪几步，下面逐句列出和已保存版本比改了什么 */
function FlowPreview({ control, card }: { control: Control<CardFormValues>; card?: ExperienceCard }) {
  const products = useProducts();
  const published = usePublishedQa();
  const [title, productIds, stage, markets, conds, mode, steps, tips] = useWatch({ control, name: ["title", "productIds", "stage", "markets", "conditions", "conditionMode", "steps", "tips"] });
  // 打字时不必每个字都重排流程图：延后一帧取值，内容没变就不重算
  const key = useDeferredValue(JSON.stringify({ title, productIds, stage, markets, conds, mode, steps, tips }));
  const qa = (id: string): FlowQa | undefined => {
    const own = card?.qa.find((q) => q.id === id);
    if (own) return own;
    const q = published.data?.items.find((x) => x.id === id);
    return q ? { id: q.id, question: q.questions[0], status: q.status, langs: q.answerVariants.map((v) => v.lang) } : undefined;
  };
  const view = useMemo(() => {
    const v = JSON.parse(key) as { title: string; productIds: string[]; stage: CardContent["stage"]; markets: CardContent["markets"]; conds: Array<{ value: string }>; mode: CardContent["conditionMode"]; steps: CardFormValues["steps"]; tips: string };
    const preview = previewSteps(v.steps);
    if (!card) return { preview, diff: null };
    const draft: CardContent = {
      title: v.title,
      productIds: v.productIds,
      stage: v.stage,
      markets: v.markets,
      tags: [],
      conditions: v.conds.map((c) => c.value.trim()).filter(Boolean),
      conditionMode: v.mode,
      steps: preview.map((s, i) => ({ ...s, text: v.steps[i].text })),
      tips: v.tips.trim() || null,
      qaIds: [],
    };
    const saved: CardContent = { ...card, productIds: card.products.map((p) => p.id), qaIds: [] };
    const productName = (id: string) => card.products.find((p) => p.id === id)?.name ?? products.data?.items.find((p) => p.id === id)?.name ?? "（已删除的产品）";
    return { preview, diff: diffCard(saved, draft, { qa: (id) => qa(id)?.question ?? "（已删除的问答）", product: productName, stage: stageText, markets: marketsText, lang: (l) => LANG_LABEL[l] ?? l }) };
    // qa 每次渲染都是新函数，内容跟着已发布问答列表变
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, card, products.data, published.data]);
  return (
    <aside
      aria-label="流程图预览"
      className="grid min-w-0 content-start gap-3 rounded-(--semantic-radius-lg) bg-well p-3 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-8rem)] lg:overflow-y-auto lg:overscroll-contain lg:[scrollbar-color:var(--semantic-color-border-control)_transparent] lg:[scrollbar-width:thin]"
    >
      <p className="text-xs text-muted-foreground">流程图预览 · 跟着左边实时变{card ? "，改过的步骤标「改动 / 新增」" : ""}</p>
      <FlowChart steps={view.preview} qa={qa} compact marks={view.diff?.after} label="流程图预览" />
      {card &&
        view.diff &&
        (view.diff.lines.length ? (
          <div className="grid gap-1 border-t border-line pt-3">
            <p className="text-xs font-semibold">和第 {card.version} 版比</p>
            <ul className="grid list-disc gap-1 pl-5 text-xs marker:text-muted-foreground">
              {view.diff.lines.map((x, i) => (
                <li key={i} className="[overflow-wrap:anywhere]">
                  {x}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="border-t border-line pt-3 text-xs text-muted-foreground">和第 {card.version} 版比还没有改动。</p>
        ))}
    </aside>
  );
}

/** 写卡时测试：用这张还没保存的卡试一句买家提问（API-KB-012 带 card），看 AI 用没用到、走到第几步、动作是什么 */
function TestBox({ form, card }: { form: UseFormReturn<CardFormValues>; card?: ExperienceCard }) {
  const [question, setQuestion] = useState("");
  const run = useMutation({
    mutationFn: async () => {
      const content = toCardContent(form.getValues());
      return api.post<KnowledgeTestResult>("/api/v1/knowledge/test", { question: question.trim(), card: content, ...(card ? { cardId: card.id } : {}), ...(content.stage !== "any" ? { stage: content.stage } : {}) });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const start = async () => {
    if (run.isPending) return;
    if (!question.trim()) return toast.error("先写一句买家可能会说的话");
    if (!(await form.trigger())) return toast.error("先把表单里标红的地方改好再测试");
    run.mutate();
  };
  const r = run.data;
  const self = card?.id ?? "proposal";
  const used = r?.card?.cardId === self;
  return (
    <section aria-labelledby="card-test-title" className="flex flex-col gap-2 rounded-md bg-muted p-3">
      <h3 id="card-test-title" className="text-sm font-semibold">
        测试这张卡
      </h3>
      <div className="flex flex-wrap gap-2">
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void start();
            }
          }}
          className="min-w-48 flex-1 bg-card"
          placeholder="买家可能会说的一句话，例如 摄像头插上电脑没反应，我急用"
          aria-label="测试用的买家提问"
        />
        <Button type="button" variant="outline" aria-disabled={run.isPending || undefined} onClick={() => void start()}>
          {run.isPending ? <Spinner /> : <FlaskConicalIcon />}
          测试
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">只在这次测试里生效，不保存、不计出稿用量；每分钟最多 20 次。</p>
      {r && (
        <div role="status" className="flex flex-col gap-1.5 rounded-md bg-card p-3 text-sm">
          <p className={cn("font-medium", used ? "text-(--semantic-color-feedback-success)" : "text-(--semantic-color-feedback-warning)")}>
            {used ? `用到了这张卡：第 ${r.card!.step} 步 · ${CARD_ACTION_LABEL[r.card!.action]}` : r.card ? `没用这张卡，用了「${r.card.title}」` : "没用到这张卡"}
          </p>
          {r.card?.reason && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">判断：{r.card.reason}</p>}
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{r.answer || "（空回复）"}</p>
          {r.wouldHandoff && <p className="text-xs text-muted-foreground">按当前设置这条会转人工。</p>}
        </div>
      )}
    </section>
  );
}

/** 发布前核对（INT-003 ⑤）：保存后 AI 出稿立即会用，写出当前实际的范围与流程 */
function PublishSummary({ control, products, when }: { control: Control<CardFormValues>; products: Product[]; when: string }) {
  const [ids, stage, markets, conds, mode, steps] = useWatch({ control, name: ["productIds", "stage", "markets", "conditions", "conditionMode", "steps"] });
  const names = products.filter((p) => ids.includes(p.id)).map((p) => p.name);
  const branchCount = steps.reduce((n, s) => n + s.branches.length, 0);
  const handoffs = steps.flatMap((s) => s.branches).filter((b) => b.action === "handoff" || b.action === "ticket").length;
  return (
    <ul className="flex flex-col gap-0.5 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
      <li>{when}：{names.length ? names.join("、") : "通用（全部产品）"} · {stageText(stage)} · {markets.length ? marketsText(markets) : "未选站点"}</li>
      <li>
        调用条件 {conds.length} 条（{CONDITION_MODE_LABEL[mode]}）· {steps.length} 步 · {branchCount} 个分支{handoffs ? `，其中 ${handoffs} 个转人工或建工单` : ""}
      </li>
    </ul>
  );
}

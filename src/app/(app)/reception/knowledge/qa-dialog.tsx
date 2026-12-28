"use client";

// 问答编辑弹窗（API-KB-014、016、018）：新建、编辑已发布或已下架的问答、审核待审核的候选共用一张表单。
// 新建前先查重（API-KB-068）；别的国家也在用、本人改不了的，保存换成「提交修改」（API-KB-064）
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeftIcon, CircleAlertIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useFieldArray, useForm, useWatch, type Control, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { QA_ANSWER_MAX, QA_QUESTIONS_MAX, QA_STATUS_LABEL, type KnowledgeQa, type KnowledgeQaResult } from "@/contracts/knowledge";
import type { Product } from "@/contracts/products";
import { charCount, type QuickReplyLang } from "@/contracts/reception";
import { Notice } from "@/components/orders/order-ui";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { keepFocus } from "@/components/ui/overlay-lifecycle";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { qaFormPath, qaFormSchema, qaToForm, toQaBody, type QaFormValues } from "@/lib/qa-form";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../wb/wb-shared";
import { LANG_DIALOG_ANCHOR, LangVersionTabs } from "../lang-versions";
import { canDirect, joinMarkets, Reach, short, useKbScope } from "./check/shared";
import { CarriedText, SimilarDialog, useSimilarGate } from "./check/similar";
import { SubmitDialog, type Ask } from "./check/submit-dialog";
import { MarketsPicker, marketsText } from "./knowledge-ui";
import { ProductPicker, qaItemKey, qaKey, STAGE_OPTIONS, stageText, useProducts } from "./qa-ui";
import { PendingVariantsNotice, VariantReviewBlock } from "./qa-variant-ui";
import { QuickFromQa } from "./quick-from-qa";

/** 版本冲突或已被处置：提示刷新到最新内容 */
function conflictText(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  const code = e.problem.code;
  if (code === "version_conflict") return "这条问答刚被别人改过，已刷新为最新内容，请核对后再保存。";
  if (code === "invalid_state") return "这条问答的状态已经变了（可能已被别人审核或下架），已刷新。";
  return null;
}

/**
 * 弹窗：qaId 为空是新建（保存即发布）；有 qaId 时先取详情，待审核的显示「驳回」「通过并发布」，其余显示「保存」
 */
export function QaDialog({ open, qaId, onClose, onReject }: { open: boolean; qaId: string | null; onClose: () => void; onReject: (qa: KnowledgeQa) => void }) {
  const item = useQuery({ queryKey: qaItemKey(qaId ?? ""), queryFn: () => api.get<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qaId}`), enabled: open && Boolean(qaId) });
  const qa = item.data?.qa;
  const review = qa?.status === "pending";
  const scope = useKbScope();
  // 查重时转去改原有的那条：刚写的内容带过去给人抄
  const [carried, setCarried] = useState<{ id: string; lines: string[] } | null>(null);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {/* 视口高度够 30rem 时弹窗自己不滚：标题和语言栏留在原位，语言栏以下的表单在自己的区域里滚（见 QaForm 的滚动区）。
          更矮的视口（手机横屏、放大到 200% 的窗口）整张弹窗一起滚，标题和语言栏不常驻（IA-018）。
          grid-cols-1：矮视口下弹窗是 grid，唯一一列的下限要归零（minmax(0,1fr)）。隐式的 auto 列会被语言栏全部页签的最小内容宽撑开，
          320 宽时比弹窗还宽，整张弹窗跟着横向滚；归零后放不下的页签留在语言栏自己的横向滚动里（RESP-004） */}
      <DialogContent
        className={cn("grid-cols-1 sm:max-w-2xl [@media(min-height:30rem)]:flex [@media(min-height:30rem)]:flex-col [@media(min-height:30rem)]:overflow-clip", LANG_DIALOG_ANCHOR)}
      >
        <DialogHeader>
          <DialogTitle>{!qaId ? "新建问答" : review ? "审核候选问答" : "编辑问答"}</DialogTitle>
          <DialogDescription className="text-pretty">
            {!qaId ? "保存即发布，AI 出稿时按问法检索，按回复作答。" : review ? "核对 AI 从资料里整理出的内容，可以先改再通过；通过后立即发布。" : canDirect(scope.data, qa?.markets ?? []) ? "保存后立即生效，AI 按新内容出稿。" : "提交后等有权限的人通过才生效，通过前 AI 照现在的内容出稿。"}
          </DialogDescription>
        </DialogHeader>
        {qaId && item.isError ? (
          <ErrorState error={item.error} onRetry={() => item.refetch()} />
        ) : (qaId && !qa) || scope.isPending ? (
          <LoadingRows rows={4} />
        ) : (
          // key：切换到另一条或版本变了时重建表单
          <QaForm key={qa ? `${qa.id}:${qa.version}` : "new"} qa={qa} onClose={onClose} onReject={onReject} onStale={() => item.refetch()} carried={carried && carried.id === qaId ? carried.lines : null} onCarry={(id, lines) => setCarried({ id, lines })} />
        )}
      </DialogContent>
    </Dialog>
  );
}

type QaFormProps = { qa?: KnowledgeQa; onClose: () => void; onReject: (qa: KnowledgeQa) => void; onStale: () => void; carried: string[] | null; onCarry: (id: string, lines: string[]) => void };

function QaForm({ qa, onClose, onReject, onStale, carried, onCarry }: QaFormProps) {
  const qc = useQueryClient();
  const products = useProducts();
  const [key, setKey] = useState(newKey);
  const review = qa?.status === "pending";
  const scope = useKbScope().data;
  // 只能管本国内容的人，新建默认只给自己的国家用
  const own = scope?.level === "local" && scope.markets?.length ? scope.markets : null;
  const form = useForm<QaFormValues>({ resolver: zodResolver(qaFormSchema), mode: "onTouched", defaultValues: qa ? qaToForm(qa) : { ...qaToForm(), ...(own ? { markets: own } : {}) } });
  const variants = useFieldArray({ control: form.control, name: "answerVariants" });
  const langs = variants.fields.map((f) => f.lang);
  // 有客服补的版本等审时直接打开那一页
  const [tab, setTab] = useState(() => qa?.answerVariants.find((v) => (v.by || v.from) && v.status === "review")?.lang ?? "default");
  const errors = form.formState.errors;
  const tabError = (t: string) => (t === "default" ? !!(errors.questions || errors.answer) : !!errors.answerVariants?.[langs.findIndex((lang) => lang === t)]);
  const tabName = (t: string) => (t === "default" ? "默认" : LANG_LABEL[t]);
  // 报错不在当前版本时点名是哪个版本，页签上的红点之外再给一句文字（A11Y-001）
  const invalidElsewhere = ["default", ...langs].filter((t) => t !== tab && tabError(t));
  // 放在当前版本内容的最前面：语言栏上方不放随页签变化的内容，换页签时页签不上下移动
  const elsewhereNotice = invalidElsewhere.length > 0 && (
    <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-destructive">
      <CircleAlertIcon className="size-4 shrink-0" aria-hidden />
      <span>{invalidElsewhere.map(tabName).join("、")}版本还有内容没填对</span>
      <button type="button" className="focus-ring rounded-sm font-semibold underline underline-offset-4" onClick={() => setTab(invalidElsewhere[0])}>
        去{tabName(invalidElsewhere[0])}版本
      </button>
    </p>
  );
  const onInvalid = (errs: typeof errors) => {
    if (errs.questions || errs.answer) return setTab("default");
    const lang = langs.find((_, i) => errs.answerVariants?.[i]);
    if (lang) setTab(lang);
  };
  const addLang = (lang: QuickReplyLang) => {
    variants.append({ lang, text: "", questions: [] }, { shouldFocus: false });
    setTab(lang);
  };
  const removeLang = (lang: QuickReplyLang) => {
    variants.remove(variants.fields.findIndex((f) => f.lang === lang));
    setTab("default");
  };

  const save = useMutation({
    mutationFn: (v: QaFormValues) => {
      const body = toQaBody(v);
      if (!qa) return api.post<KnowledgeQaResult>("/api/v1/knowledge/qa", body, key);
      if (review) return api.post<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qa.id}/approve`, { ...body, version: qa.version });
      return api.patch<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qa.id}`, { ...body, version: qa.version });
    },
    onSuccess: (r) => {
      toast.success(!qa ? "已发布新问答" : review ? "已通过并发布" : "已保存", { description: r.qa.embedded ? undefined : "检索向量稍后在后台补上，最多 5 分钟后 AI 才能检索到。" });
      qc.invalidateQueries({ queryKey: qaKey });
      qc.setQueryData(qaItemKey(r.qa.id), r);
      onClose();
    },
    onError: (e) => {
      const stale = conflictText(e);
      if (stale) {
        toast.error(stale);
        qc.invalidateQueries({ queryKey: qaKey });
        return onStale();
      }
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      let invalidTab: string | undefined;
      for (const [path, message] of Object.entries(fields ?? {})) {
        const parts = path.split(".").map((v) => (/^\d+$/.test(v) ? Number(v) : v));
        form.setError(qaFormPath(parts).join(".") as keyof QaFormValues, { message });
        if (parts[0] === "questions" || parts[0] === "answer") invalidTab ??= "default";
        if (parts[0] === "answerVariants" && typeof parts[1] === "number") invalidTab ??= langs[parts[1]];
      }
      if (invalidTab) setTab(invalidTab);
      toast.error(errorText(e));
      setKey(newKey());
    },
  });

  const gate = useSimilarGate<QaFormValues>((v) => save.mutate(v));
  const [ask, setAsk] = useState<Ask | null>(null);
  const markets = useWatch({ control: form.control, name: "markets" });
  const reach = joinMarkets(qa?.markets ?? [], markets);
  const direct = canDirect(scope, reach);
  // 候选与已下架的不能走提交，只能由改得了的人处理
  const blocked = !direct && (!qa || qa.status !== "published");
  const busy = save.isPending || gate.pending;
  const submit = (v: QaFormValues) => {
    if (busy || blocked) return;
    if (!qa) return gate.run({ kind: "qa", questions: [...v.questions, ...v.answerVariants.flatMap((x) => x.questions ?? [])].map((q) => q.value.trim()).filter(Boolean).slice(0, 20) }, v);
    if (direct) return save.mutate(v);
    setAsk({ change: { t: "qa_edit", id: qa.id, qa: toQaBody(v) }, versions: { [qa.id]: qa.version }, title: `改问答「${short(qa.questions[0])}」`, markets: reach });
  };

  return (
    <form noValidate onSubmit={form.handleSubmit(submit, onInvalid)} className="flex flex-col [@media(min-height:30rem)]:min-h-0">
      {/* 语言栏在滚动区外面，底线铺满弹窗内宽：语言栏上方没有会滚动、会变高的内容，换语言、聚焦页签、内容变短时页签都不动。
          这里不能改回吸顶：吸顶的栏跟着滚动区的 scrollTop 走，内容变短或聚焦让位时会被带着上下移动 */}
      <LangVersionTabs
        tab={tab}
        onTabChange={setTab}
        langs={langs}
        onAdd={addLang}
        onRemove={removeLang}
        hasError={tabError}
        className="gap-0 [@media(min-height:30rem)]:min-h-0"
        barClassName="-mx-4 shrink-0 px-4"
        defaultContent={
          <>
            {elsewhereNotice}
            {qa && <PendingVariantsNotice variants={qa.answerVariants} onOpen={setTab} />}
            <VersionFields form={form} langs={langs} />
          </>
        }
        renderVariant={(lang, i) => (
          <>
            {elsewhereNotice}
            {qa && <VariantReviewBlock qa={qa} lang={lang} />}
            <VersionFields key={variants.fields[i].id} form={form} langs={langs} index={i} />
          </>
        )}
        variantNote={(lang) => `AI 用${LANG_LABEL[lang]}回复时依据这一版作答。`}
        wrapPanels={(panels) => (
          // 滚动区：抵掉弹窗的左右和下内边距，滚动条贴弹窗边缘，底部按钮栏照旧铺到弹窗底。
          // 弹窗整体滚动的矮视口下它不是滚动容器，不截留滚轮和触摸。scroll-py-3：键盘聚焦的控件连同焦点线完整露出。
          // 预留滚动条槽位：换语言时内容长短变化、滚动条出没，输入框宽度不变（RESP-007）
          <div data-slot="qa-dialog-body" className="relative -mx-4 -mb-4 flex flex-col gap-4 scroll-py-3 px-4 pt-3 pb-4 [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin] *:shrink-0 [@media(min-height:30rem)]:overflow-y-auto [@media(min-height:30rem)]:overscroll-contain [@media(min-height:30rem)]:[scrollbar-gutter:stable]">
            {carried && <CarriedText lines={carried} />}
            {qa && qa.status !== "published" && qa.status !== "pending" && (
              <Notice tone="info">这条问答目前「{QA_STATUS_LABEL[qa.status]}」，AI 出稿不会引用；保存只改内容，不改状态。</Notice>
            )}
            {review && qa?.sourceDocument && (
              <details className="group rounded-md bg-well">
                <summary className="state-layer focus-ring cursor-pointer list-none rounded-md px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
                  来源：《{qa.sourceDocument.name}》<span className="text-muted-foreground"> · 点开看原文片段</span>
                </summary>
                <p className="border-t border-line px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{qa.sourceExcerpt || "没有保存原文片段。"}</p>
              </details>
            )}
            <FieldGroup>
              {panels}
              {(errors.answerVariants?.root?.message || errors.answerVariants?.message) && <FieldError>{errors.answerVariants.root?.message ?? errors.answerVariants.message}</FieldError>}
              {/* 以上随语言版本切换，以下各版本共用 */}
              <FieldSeparator />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)]">
                <Controller
                  name="productIds"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="qa-products">产品</FieldLabel>
                      <ProductPicker id="qa-products" value={field.value} onChange={field.onChange} products={products.data?.items ?? []} invalid={fieldState.invalid} />
                      {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <FieldDescription className="text-pretty">不选 = 通用，所有产品的买家问到都可能用上。</FieldDescription>}
                    </Field>
                  )}
                />
                <Controller
                  name="stage"
                  control={form.control}
                  render={({ field }) => (
                    <Field>
                      <FieldLabel htmlFor="qa-stage">服务阶段</FieldLabel>
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="qa-stage" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {STAGE_OPTIONS.map((s) => (
                            <SelectItem key={s} value={s}>
                              {stageText(s)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                />
              </div>
              <Controller
                name="markets"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel>适用站点</FieldLabel>
                    <MarketsPicker value={field.value} onChange={field.onChange} label="适用站点" invalid={fieldState.invalid} />
                    {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
                  </Field>
                )}
              />
              <Controller
                name="tagsText"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="qa-tags">标签（选填）</FieldLabel>
                    <Input {...field} id="qa-tags" placeholder="用逗号分隔，例如 连接，macOS" aria-invalid={fieldState.invalid} />
                    {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <FieldDescription className="text-pretty">标签只用于查询和描述，不决定 AI 用不用这条问答。</FieldDescription>}
                  </Field>
                )}
              />
            </FieldGroup>
            {(!qa || review) && <PublishSummary control={form.control} products={products.data?.items ?? []} />}
            {blocked ? (
              <Notice tone="info">{qa ? "别的国家也用得到这条，要由能改共用内容的人处理。" : "你的知识库权限只能新建只给自己负责国家用的问答，请在「适用站点」里只选你负责的国家。"}</Notice>
            ) : !direct ? (
              <Notice tone="info">别的国家也在用这条，你改完要提交，有权限的人通过后才生效。</Notice>
            ) : (
              qa?.status === "published" && <Reach markets={reach} scope={scope} />
            )}
            <DialogFooter>
              {qa?.status === "published" && (
                <div className="me-auto">
                  <QuickFromQa qa={qa} />
                </div>
              )}
              <Button type="button" variant="outline" onMouseDown={keepFocus} onClick={onClose}>
                取消
              </Button>
              {review && qa && (
                <Button type="button" variant="outline" disabled={save.isPending || blocked} onClick={() => onReject(qa)}>
                  驳回
                </Button>
              )}
              {/* aria-disabled：按下后不失焦，提交中仍可被读屏发现（A11Y-013） */}
              <Button type="submit" disabled={blocked} aria-disabled={busy || undefined}>
                {busy && <Spinner />}
                {review ? "通过并发布" : !qa ? "发布" : direct ? "保存" : "提交修改"}
              </Button>
            </DialogFooter>
          </div>
        )}
      />
      <SimilarDialog gate={gate} onPick={(x, v) => onCarry(x.id, [...v.questions.map((q) => q.value.trim()), v.answer.trim()])} />
      <SubmitDialog ask={ask} onClose={() => setAsk(null)} onSubmitted={onClose} />
    </form>
  );
}

/** 每个语言页签挂载自己的问法数组；切走后，值仍保存在同一张表单里。 */
function VersionFields({ form, langs, index }: { form: UseFormReturn<QaFormValues>; langs: QuickReplyLang[]; index?: number }) {
  const lang = index === undefined ? null : langs[index];
  const questionName = index === undefined ? "questions" : (`answerVariants.${index}.questions` as const);
  const answerName = index === undefined ? "answer" : (`answerVariants.${index}.text` as const);
  const answerId = lang ? `qa-answer-${lang}` : "qa-answer";
  const questions = useFieldArray({ control: form.control, name: questionName });
  const n = charCount(useWatch({ control: form.control, name: answerName }) ?? "");
  const errors = form.formState.errors;
  const questionError = index === undefined ? errors.questions : errors.answerVariants?.[index]?.questions;
  const message = questionError?.root?.message ?? questionError?.message;
  const canRemove = questions.fields.length > (lang ? 0 : 1);

  // 旧问答可能把多种语言写在默认问法里。目标能完整收下时才移走原行。
  const moveQuestion = (row: number, target: number) => {
    const value = form.getValues(`questions.${row}.value`).trim();
    const path = `answerVariants.${target}.questions` as const;
    const current = form.getValues(path) ?? [];
    if (!value) return toast.error("请先填写要移动的问法");
    if (current.length >= QA_QUESTIONS_MAX) return toast.error("目标语言的问法已满");
    if (current.some((q) => q.value.trim() === value)) return toast.error("目标语言已有这个问法");
    form.setValue(path, [...current, { value }], { shouldDirty: true });
    questions.remove(row);
    toast.success(`已移至${LANG_LABEL[langs[target]]}版本`);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Field data-invalid={!!questionError || undefined}>
        <div className="flex items-center justify-between gap-3">
          <FieldLabel htmlFor={questions.fields.length ? "qa-q-0" : undefined}>{lang ? "问法（选填）" : "问法"}</FieldLabel>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {questions.fields.length} / {QA_QUESTIONS_MAX}
          </span>
        </div>
        {questions.fields.length > 0 && (
          <ol className="flex flex-col gap-2">
            {questions.fields.map((f, i) => (
              <Controller
                key={f.id}
                name={`${questionName}.${i}.value`}
                control={form.control}
                render={({ field, fieldState }) => (
                  <li className="flex flex-col gap-1">
                    <div className="flex items-center gap-1">
                      <Input
                        {...field}
                        id={`qa-q-${i}`}
                        placeholder={lang ? `买家用${LANG_LABEL[lang]}怎么问` : i === 0 ? "买家最常用的问法，例如 保修多久" : "同一问题的另一种问法"}
                        aria-invalid={fieldState.invalid}
                        aria-describedby={fieldState.error ? `qa-q-error-${i}` : undefined}
                        aria-label={`问法 ${i + 1}`}
                      />
                      {canRemove && !lang && langs.length > 0 && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button type="button" variant="ghost" size="icon-sm" aria-label={`移动问法 ${i + 1} 至其他语言`} title="移至其他语言">
                              <ArrowRightLeftIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {langs.map((target, j) => (
                              <DropdownMenuItem key={target} onSelect={() => moveQuestion(i, j)}>
                                移至{LANG_LABEL[target]}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      {canRemove && (
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`删除问法 ${i + 1}`} onClick={() => questions.remove(i)}>
                          <XIcon />
                        </Button>
                      )}
                    </div>
                    {fieldState.error && <FieldError id={`qa-q-error-${i}`}>{fieldState.error.message}</FieldError>}
                  </li>
                )}
              />
            ))}
          </ol>
        )}
        {/* 按钮跟在列表正下方；Field 会把直接子元素拉成整宽，包一层让按钮按内容宽。到上限时这一行改写状态，高度不变 */}
        <div className="flex min-h-8 items-center">
          {questions.fields.length < QA_QUESTIONS_MAX ? (
            <Button id="qa-add-question" type="button" variant="ghost" size="sm" onClick={() => questions.append({ value: "" })}>
              <PlusIcon />
              加一个问法
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">已到 {QA_QUESTIONS_MAX} 个上限</p>
          )}
        </div>
        {message && <FieldError>{message}</FieldError>}
        <FieldDescription className="text-pretty">{lang ? `可以补充${LANG_LABEL[lang]}问法，也可以只写回复。` : "至少保留一个默认问法。其他语言的问法可在对应版本填写。"}</FieldDescription>
      </Field>
      <Field>
        <div className="flex items-center justify-between gap-3">
          <FieldLabel htmlFor={answerId}>回复</FieldLabel>
          <span className={cn("shrink-0 text-xs tabular-nums", n > QA_ANSWER_MAX ? "text-destructive" : "text-muted-foreground")}>
            {n.toLocaleString("en-US")} / {QA_ANSWER_MAX.toLocaleString("en-US")}
          </span>
        </div>
        <Controller
          name={answerName}
          control={form.control}
          render={({ field, fieldState }) => (
            <>
              <Textarea
                {...field}
                id={answerId}
                rows={5}
                className="scroll-y max-h-72"
                placeholder={lang ? `${LANG_LABEL[lang]}的回复` : "AI 回答这类问题时依据的内容，写事实与政策，不用写客套话"}
                aria-invalid={fieldState.invalid}
                aria-describedby={fieldState.error ? "qa-answer-error" : undefined}
              />
              {fieldState.error && <FieldError id="qa-answer-error">{fieldState.error.message}</FieldError>}
            </>
          )}
        />
        {!lang && <FieldDescription className="text-pretty">没有对应语言版本时，AI 依据默认回复作答。</FieldDescription>}
      </Field>
    </div>
  );
}

/** 发布前核对（INT-003 ⑤）：发布后 AI 出稿就会用，写出当前的适用范围 */
function PublishSummary({ control, products }: { control: Control<QaFormValues>; products: Product[] }) {
  const [ids, stage, markets] = useWatch({ control, name: ["productIds", "stage", "markets"] });
  const names = products.filter((p) => ids.includes(p.id)).map((p) => p.name);
  return (
    <p className="rounded-md bg-muted px-3 py-2 text-xs [overflow-wrap:anywhere]">
      发布后 AI 出稿立即可用：{names.length ? names.join("、") : "通用（全部产品）"} · {stageText(stage)} · {markets.length ? marketsText(markets) : "未选站点"}
    </p>
  );
}

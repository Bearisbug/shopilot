"use client";

// 问答编辑弹窗（API-KB-014、016、018）：新建、编辑已发布或已下架的问答、审核待审核的候选共用一张表单
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeftIcon, PlusIcon, XIcon } from "lucide-react";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { qaFormPath, qaFormSchema, qaToForm, toQaBody, type QaFormValues } from "@/lib/qa-form";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../wb/wb-shared";
import { LangVersionTabs } from "../lang-versions";
import { MarketsPicker, marketsText } from "./knowledge-ui";
import { ProductPicker, qaItemKey, qaKey, STAGE_OPTIONS, stageText, useProducts } from "./qa-ui";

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
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{!qaId ? "新建问答" : review ? "审核候选问答" : "编辑问答"}</DialogTitle>
          <DialogDescription>
            {!qaId ? "保存即发布，AI 出稿时按问法检索，按回复作答。" : review ? "核对 AI 从资料里整理出的内容，可以先改再通过；通过后立即发布。" : "保存后立即生效，AI 之后的出稿用新内容。"}
          </DialogDescription>
        </DialogHeader>
        {qaId && item.isError ? (
          <ErrorState error={item.error} onRetry={() => item.refetch()} />
        ) : qaId && !qa ? (
          <LoadingRows rows={4} />
        ) : (
          // key：切换到另一条或版本变了时重建表单
          <QaForm key={qa ? `${qa.id}:${qa.version}` : "new"} qa={qa} onClose={onClose} onReject={onReject} onStale={() => item.refetch()} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function QaForm({ qa, onClose, onReject, onStale }: { qa?: KnowledgeQa; onClose: () => void; onReject: (qa: KnowledgeQa) => void; onStale: () => void }) {
  const qc = useQueryClient();
  const products = useProducts();
  const [key, setKey] = useState(newKey);
  const review = qa?.status === "pending";
  const form = useForm<QaFormValues>({ resolver: zodResolver(qaFormSchema), mode: "onTouched", defaultValues: qaToForm(qa) });
  const variants = useFieldArray({ control: form.control, name: "answerVariants" });
  const langs = variants.fields.map((f) => f.lang);
  const [tab, setTab] = useState("default");
  const errors = form.formState.errors;
  const tabError = (t: string) => (t === "default" ? !!(errors.questions || errors.answer) : !!errors.answerVariants?.[langs.findIndex((lang) => lang === t)]);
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

  return (
    <form noValidate onSubmit={form.handleSubmit((v) => !save.isPending && save.mutate(v), onInvalid)} className="flex flex-col gap-4">
      {qa && qa.status !== "published" && qa.status !== "pending" && (
        <Notice tone="info">这条问答目前「{QA_STATUS_LABEL[qa.status]}」，AI 出稿不会引用；保存只改内容，不改状态。</Notice>
      )}
      {review && qa?.sourceDocument && (
        <details className="group rounded-md border border-border">
          <summary className="state-layer focus-ring cursor-pointer list-none rounded-md px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
            来源：《{qa.sourceDocument.name}》<span className="text-muted-foreground"> · 点开看原文片段</span>
          </summary>
          <p className="border-t border-border px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{qa.sourceExcerpt || "没有保存原文片段。"}</p>
        </details>
      )}
      <FieldGroup>
        <LangVersionTabs
          tab={tab}
          onTabChange={setTab}
          langs={langs}
          onAdd={addLang}
          onRemove={removeLang}
          hasError={tabError}
          defaultContent={<VersionFields form={form} langs={langs} />}
          renderVariant={(_, i) => <VersionFields key={variants.fields[i].id} form={form} langs={langs} index={i} />}
          variantNote={(lang) => `AI 用${LANG_LABEL[lang]}回复时依据这一版作答。`}
        />
        {(errors.answerVariants?.root?.message || errors.answerVariants?.message) && <FieldError>{errors.answerVariants.root?.message ?? errors.answerVariants.message}</FieldError>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)]">
          <Controller
            name="productIds"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="qa-products">产品</FieldLabel>
                <ProductPicker id="qa-products" value={field.value} onChange={field.onChange} products={products.data?.items ?? []} invalid={fieldState.invalid} />
                {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <FieldDescription>不选 = 通用，所有产品的买家问到都可能用上。</FieldDescription>}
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
              {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <FieldDescription>标签只用于查询和描述，不决定 AI 用不用这条问答。</FieldDescription>}
            </Field>
          )}
        />
      </FieldGroup>
      {(!qa || review) && <PublishSummary control={form.control} products={products.data?.items ?? []} />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        {review && qa && (
          <Button type="button" variant="outline" disabled={save.isPending} onClick={() => onReject(qa)}>
            驳回
          </Button>
        )}
        {/* aria-disabled：按下后不失焦，提交中仍可被读屏发现（A11Y-013） */}
        <Button type="submit" aria-disabled={save.isPending || undefined}>
          {save.isPending && <Spinner />}
          {review ? "通过并发布" : qa ? "保存" : "发布"}
        </Button>
      </DialogFooter>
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
          <span className="text-xs text-muted-foreground tabular-nums">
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
        {message && <FieldError>{message}</FieldError>}
        <div className="flex items-start justify-between gap-3">
          <FieldDescription className="min-w-0 flex-1">{lang ? `可以补充${LANG_LABEL[lang]}问法，也可以只写回复。` : "至少保留一个默认问法。其他语言的问法可在对应版本填写。"}</FieldDescription>
          {questions.fields.length < QA_QUESTIONS_MAX && (
            <Button id="qa-add-question" type="button" variant="ghost" size="sm" className="-mr-2 shrink-0" onClick={() => questions.append({ value: "" })}>
              <PlusIcon />
              加一个问法
            </Button>
          )}
        </div>
      </Field>
      <Field>
        <div className="flex items-center justify-between gap-3">
          <FieldLabel htmlFor={answerId}>回复</FieldLabel>
          <span className={cn("text-xs tabular-nums", n > QA_ANSWER_MAX ? "text-destructive" : "text-muted-foreground")}>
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
        {!lang && <FieldDescription>没有对应语言版本时，AI 依据默认回复作答。</FieldDescription>}
      </Field>
    </div>
  );
}

/** 发布前核对（INT-003 ⑤）：发布后 AI 出稿就会用，写出当前的适用范围 */
function PublishSummary({ control, products }: { control: Control<QaFormValues>; products: Product[] }) {
  const [ids, stage, markets] = useWatch({ control, name: ["productIds", "stage", "markets"] });
  const names = products.filter((p) => ids.includes(p.id)).map((p) => p.name);
  return (
    <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
      发布后 AI 出稿立即可用：{names.length ? names.join("、") : "通用（全部产品）"} · {stageText(stage)} · {markets.length ? marketsText(markets) : "未选站点"}
    </p>
  );
}

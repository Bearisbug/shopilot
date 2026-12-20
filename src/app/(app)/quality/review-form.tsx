"use client";

// 质检复核表单（FLOW-QUALITY、REQ-OPS-001）：有规则命中时先定「确认违规 / 规则误判」，再定事实「答对 / 答错 / 判不了」；
// 答错要选这个错该谁来改（默认取建议归属），答错或确认违规要写一句说明，客服会看到。提交前按契约的同一份 zod 校验，带版本号防覆盖。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheckIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ATTRIBUTION_LABEL,
  QUALITY_NOTE_MAX,
  REVIEW_FACT_LABEL,
  REVIEW_FACT_RESULTS,
  REVIEW_RULE_LABEL,
  REVIEW_RULE_RESULTS,
  qualityReviewBody,
  type QualityAttribution,
  type QualityReviewBody,
  type QualityReviewFact,
  type QualityReviewRule,
  type QualitySampleDetail,
} from "@/contracts/quality";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SectionHeader, Tag, qualityKey, sampleKey } from "./quality-parts";

type FieldKey = "rule" | "fact" | "attribution" | "note";
type Draft = { rule: QualityReviewRule | null; fact: QualityReviewFact | null; attribution: QualityAttribution | null; note: string };

function validate(d: Draft, hasHits: boolean): Partial<Record<FieldKey, string>> {
  const errors: Partial<Record<FieldKey, string>> = {};
  if (hasHits && !d.rule) errors.rule = "有平台规则命中，选确认违规还是规则误判。";
  if (!d.fact) errors.fact = "选这段回复的事实答对了没有。";
  if (!d.fact) return errors;
  // 与接口用同一份校验：答错要选归属、答错或确认违规要写说明、说明不超过上限
  const r = qualityReviewBody.safeParse({ version: 1, rule: d.rule, fact: d.fact, attribution: d.fact === "incorrect" ? d.attribution : null, note: d.note });
  if (!r.success) {
    for (const issue of r.error.issues) {
      const k = issue.path[0];
      if ((k === "rule" || k === "attribution" || k === "note") && !errors[k]) errors[k] = issue.message;
    }
  }
  return errors;
}

/** 单选组：几项连成一组，外面一圈细线，项与项之间一条细线；每项一整行可点，选中项是浅蓝底。有错时外圈换成错误色，宽度不变。触屏上每行加高 */
function Choice<T extends string>({
  name,
  legend,
  value,
  options,
  onChange,
  error,
  extra,
}: {
  name: string;
  legend: string;
  value: T | null;
  options: Array<{ value: T; label: string; hint?: string }>;
  onChange: (v: T) => void;
  error?: string;
  extra?: (v: T) => React.ReactNode;
}) {
  const id = useId();
  return (
    <FieldSet data-invalid={error ? true : undefined} className="gap-2 has-[>[data-slot=radio-group]]:gap-2">
      <FieldLegend id={`${id}-legend`} variant="label" className="mb-1">
        {legend}
      </FieldLegend>
      <RadioGroup
        name={name}
        data-field={name}
        value={value ?? ""}
        onValueChange={(v) => onChange(v as T)}
        aria-labelledby={`${id}-legend`}
        aria-describedby={error ? `${id}-error` : undefined}
        aria-invalid={error ? true : undefined}
        className={cn("gap-0 overflow-clip rounded-md ring", error ? "ring-destructive" : "ring-(--aui-border-strong)")}
      >
        {options.map((o) => (
          <Label
            key={o.value}
            htmlFor={`${id}-${o.value}`}
            className={cn(
              "state-layer flex cursor-pointer items-start gap-2.5 px-3 py-2.5 leading-5 font-normal shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)] first:shadow-none pointer-coarse:py-3",
              value === o.value && "bg-(--semantic-color-dashboard-blue-soft)",
            )}
          >
            <RadioGroupItem id={`${id}-${o.value}`} value={o.value} className="mt-0.5" />
            <span className="grid min-w-0 gap-0.5">
              <span className="flex flex-wrap items-center gap-2 font-medium">
                {o.label}
                {extra?.(o.value)}
              </span>
              {o.hint && <span className="text-xs leading-relaxed text-pretty text-muted-foreground">{o.hint}</span>}
            </span>
          </Label>
        ))}
      </RadioGroup>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </FieldSet>
  );
}

const ATTRIBUTION_HINT: Record<QualityAttribution, string> = {
  person: "记在这位客服名下，保存后通知客服并附上说明",
  team: "记成团队问题，不记在个人名下，不自动通知",
  knowledge: "保存后生成一条学习任务进知识库审核；不记在个人名下",
  ai: "保存后记进 AI 问题清单并通知管理员；客服原样发出的 AI 草稿只给客服一条提示，不记在个人名下",
};

export function ReviewForm({
  detail,
  onDone,
  onCancel,
  onConflict,
}: {
  detail: QualitySampleDetail;
  onDone: (saved: QualitySampleDetail) => void;
  onCancel?: () => void;
  onConflict: () => void;
}) {
  const qc = useQueryClient();
  const noteId = useId();
  const hasHits = detail.rules.length > 0;
  const prev = detail.review;
  const suggested = detail.attributions.includes(detail.suggestedAttribution) ? detail.suggestedAttribution : (detail.attributions[0] ?? null);
  const [draft, setDraft] = useState<Draft>(() => ({
    rule: hasHits ? (prev?.rule ?? null) : null,
    fact: prev?.fact ?? null,
    attribution: prev?.attribution ?? suggested,
    note: prev?.note ?? "",
  }));
  const [tried, setTried] = useState(false);
  const [server, setServer] = useState<{ detail: string; fields: Partial<Record<FieldKey, string>> } | null>(null);
  // 打开表单时的版本：期间别人复核过就用旧版本提交，让接口报 409；只是初判结果变了就跟新版本
  const base = useRef({ version: detail.version, reviewedAt: prev?.reviewedAt ?? null });

  const local = tried ? validate(draft, hasHits) : {};
  const errors: Partial<Record<FieldKey, string>> = { ...server?.fields, ...local };
  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setServer(null);
  };
  const noteRequired = draft.fact === "incorrect" || draft.rule === "confirmed";
  const noteLen = draft.note.trim().length;

  const save = useMutation({
    mutationFn: (body: QualityReviewBody) => api.put<QualitySampleDetail>(`/api/v1/quality/samples/${encodeURIComponent(detail.id)}/review`, body, newKey()),
    onSuccess: (saved) => {
      qc.setQueryData(sampleKey(detail.id), saved);
      qc.invalidateQueries({ queryKey: qualityKey });
      toast.success("已保存复核");
      onDone(saved);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) {
        toast.error("这条刚被别人复核过，已刷新");
        qc.invalidateQueries({ queryKey: qualityKey });
        onConflict();
        return;
      }
      if (e instanceof ApiError && e.status === 422) {
        const raw = (e.problem.extra?.fields ?? {}) as Record<string, string>;
        const fields: Partial<Record<FieldKey, string>> = {};
        for (const k of ["rule", "fact", "attribution", "note"] as const) if (raw[k]) fields[k] = raw[k];
        setServer({ detail: errorText(e), fields });
        return;
      }
      toast.error("复核没有保存", { description: errorText(e) });
    },
  });

  const formRef = useRef<HTMLFormElement>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    setTried(true);
    setServer(null);
    const errs = validate(draft, hasHits);
    const first = (["rule", "fact", "attribution", "note"] as const).find((k) => errs[k]);
    if (first || !draft.fact) {
      // 提交没过时焦点到第一个有错的字段（INT-093）
      formRef.current?.querySelector<HTMLElement>(`[data-field="${first ?? "fact"}"] [role=radio], textarea[data-field="${first}"]`)?.focus();
      return;
    }
    const sameReview = (detail.review?.reviewedAt ?? null) === base.current.reviewedAt;
    save.mutate({
      version: sameReview ? detail.version : base.current.version,
      rule: hasHits ? draft.rule : null,
      fact: draft.fact,
      attribution: draft.fact === "incorrect" ? draft.attribution : null,
      note: draft.note.trim(),
    });
  };

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)] gap-5" aria-label={prev ? "改判" : "复核"}>
      <SectionHeader level={3} icon={ClipboardCheckIcon} hue="green" title={prev ? "改判" : "复核"} />
      {hasHits && (
        <Choice
          name="rule"
          legend="平台规则命中"
          value={draft.rule}
          options={REVIEW_RULE_RESULTS.map((v) => ({ value: v, label: REVIEW_RULE_LABEL[v] }))}
          onChange={(rule) => set({ rule })}
          error={errors.rule}
        />
      )}
      <Choice
        name="fact"
        legend="事实是否答对"
        value={draft.fact}
        options={REVIEW_FACT_RESULTS.map((v) => ({ value: v, label: REVIEW_FACT_LABEL[v], hint: v === "no_basis" ? "没有可对照的依据时选这项，不算合格，也不进正确率" : undefined }))}
        onChange={(fact) => set({ fact })}
        error={errors.fact}
      />
      {draft.fact === "incorrect" && (
        <Choice
          name="attribution"
          legend="这个错该谁来改"
          value={draft.attribution}
          options={detail.attributions.map((v) => ({ value: v, label: ATTRIBUTION_LABEL[v], hint: ATTRIBUTION_HINT[v] }))}
          onChange={(attribution) => set({ attribution })}
          error={errors.attribution}
          extra={(v) => (v === detail.suggestedAttribution ? <Tag>建议</Tag> : null)}
        />
      )}
      <Field data-invalid={errors.note ? true : undefined}>
        <div className="flex items-end justify-between gap-3">
          <FieldLabel htmlFor={noteId}>
            说明{noteRequired ? "（必填）" : "（选填）"}
          </FieldLabel>
          <span className={cn("shrink-0 text-xs tabular-nums", noteLen > QUALITY_NOTE_MAX ? "text-destructive" : "text-muted-foreground")}>
            {noteLen} / {QUALITY_NOTE_MAX}
          </span>
        </div>
        <Textarea
          id={noteId}
          name="note"
          data-field="note"
          rows={3}
          value={draft.note}
          onChange={(e) => set({ note: e.target.value })}
          placeholder="例如 正确的说法是……，下次先查问答"
          aria-invalid={errors.note ? true : undefined}
          aria-describedby={errors.note ? `${noteId}-error ${noteId}-hint` : `${noteId}-hint`}
        />
        <p id={`${noteId}-hint`} className="text-xs text-muted-foreground">
          被抽到的客服会看到这段说明。答错或确认违规时必填。
        </p>
        {errors.note && <FieldError id={`${noteId}-error`}>{errors.note}</FieldError>}
      </Field>
      {server && (
        <p role="alert" className="text-sm text-destructive">
          {server.detail}
        </p>
      )}
      {/* 操作行和上面的字段之间隔一条细线；触屏上按钮加高到 44px */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-4 shadow-[inset_0_var(--semantic-layout-hairline)_0_var(--border)]">
        <Button type="submit" className="pointer-coarse:min-h-11" aria-disabled={save.isPending || undefined}>
          {save.isPending && <Spinner />}
          保存复核
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" className="pointer-coarse:min-h-11" onClick={onCancel}>
            取消
          </Button>
        )}
        <span className="text-xs text-muted-foreground">首版用于辅导，不计入考核</span>
      </div>
    </form>
  );
}

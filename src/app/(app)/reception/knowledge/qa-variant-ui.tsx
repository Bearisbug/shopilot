"use client";

// 客服补问答的语言版本（REQ-KB-017，API-KB-051 至 053）：员工写一版先让 AI 比对，一致就生效、不一致写说明交组长；
// 组长在问答弹窗的对应语言页里看补的人、AI 回译、AI 差异和客服说明，看过、通过、退回或撤回
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, CircleAlertIcon, CircleCheckIcon, SparklesIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { QA_ANSWER_MAX, QA_VARIANT_NOTE_MAX, QA_VARIANT_RETURN_REASONS, type KnowledgeQa, type KnowledgeQaResult, type QaVariant, type QaVariantCompare, type QaVariantReviewBody } from "@/contracts/knowledge";
import { charCount, type QuickReplyLang } from "@/contracts/reception";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/hooks/use-me";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../wb/wb-shared";
import { qaItemKey, qaKey } from "./qa-ui";

const libraryKey = ["knowledge-library"] as const;

/** AI 找出的差异与回译：员工比对结果、组长审核共用 */
function CompareResult({ diffs, back, className }: { diffs: string[]; back: string | null | undefined; className?: string }) {
  return (
    <div className={cn("grid gap-2 text-sm", className)}>
      {diffs.length > 0 && (
        <div className="grid gap-1">
          <p className="font-medium">AI 找到 {diffs.length} 处和主回复对不上</p>
          <ul className="list-disc pl-5 text-(--console-text-warning) [overflow-wrap:anywhere]">
            {diffs.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        </div>
      )}
      {back && (
        <div className="grid gap-1">
          <p className="text-xs font-medium text-muted-foreground">AI 回译成中文</p>
          <p className="rounded-md bg-muted px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{back}</p>
        </div>
      )}
    </div>
  );
}

/**
 * 员工补或改自己语言的版本：写好先「AI 比对」，意思一致直接「提交」生效；对不上要写说明「交给组长」。
 * existing 是自己之前补的（等审或被退回的），带着原文进来改了再提交
 */
export function VariantEditor({ qaId, lang, existing, onDone }: { qaId: string; lang: QuickReplyLang; existing?: QaVariant; onDone: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState(existing?.text ?? "");
  const [note, setNote] = useState(existing?.note ?? "");
  const [result, setResult] = useState<{ text: string; cmp: QaVariantCompare } | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const n = charCount(text);
  const tooLong = n > QA_ANSWER_MAX;
  // 比对之后又改了字：结果作废，要重新比对
  const cmp = result && result.text === text.trim() ? result.cmp : null;
  const label = LANG_LABEL[lang];

  const compare = useMutation({
    mutationFn: () => api.post<QaVariantCompare>(`/api/v1/knowledge/qa/${qaId}/variants/compare`, { lang, text: text.trim() }),
    onSuccess: (r) => setResult({ text: text.trim(), cmp: r }),
    onError: (e) => toast.error(errorText(e)),
  });
  const submit = useMutation({
    mutationFn: () =>
      api.put<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qaId}/variants/${lang}`, {
        text: text.trim(),
        ...(existing?.questions?.length ? { questions: existing.questions } : {}),
        ...(cmp && !cmp.consistent ? { note: note.trim() } : {}),
      }),
    onSuccess: (r) => {
      const v = r.qa.answerVariants.find((x) => x.lang === lang);
      if ((v?.status ?? "live") === "live") toast.success(`${label}版本已生效`, { description: "组长之后会看一遍。" });
      else toast.success(`${label}版本已交给组长`, { description: "组长通过后才生效，退回时你会收到通知。" });
      qc.invalidateQueries({ queryKey: libraryKey });
      qc.invalidateQueries({ queryKey: qaKey });
      onDone();
    },
    onError: (e) => {
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      if (fields?.note) setNoteError(fields.note);
      // 服务端重新比对的结果和刚才不一样（比如主回复刚被组长改过）：重新比对一次，把差异摆出来
      if (fields?.note && cmp?.consistent) compare.mutate();
      toast.error(errorText(e));
    },
  });

  const onSubmit = () => {
    if (!cmp || submit.isPending) return;
    if (!cmp.consistent && !note.trim()) return setNoteError("请写给组长的说明");
    if (charCount(note.trim()) > QA_VARIANT_NOTE_MAX) return setNoteError(`说明最多 ${QA_VARIANT_NOTE_MAX} 个字`);
    setNoteError(null);
    submit.mutate();
  };

  return (
    <form
      noValidate
      className="grid gap-3 rounded-md border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (cmp) onSubmit();
        else if (text.trim() && !tooLong && !compare.isPending) compare.mutate();
      }}
    >
      {existing?.status === "returned" && existing.returnReason && (
        <p className="flex items-start gap-2 rounded-md bg-(--semantic-color-feedback-warning-soft) px-3 py-2 text-sm">
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">组长退回了上一版：{existing.returnReason}</span>
        </p>
      )}
      <Field data-invalid={tooLong || undefined}>
        <div className="flex items-center justify-between gap-3">
          <FieldLabel htmlFor={`variant-text-${lang}`}>{label}回复</FieldLabel>
          <span className={cn("text-xs tabular-nums", tooLong ? "text-destructive" : "text-muted-foreground")}>
            {n.toLocaleString("en-US")} / {QA_ANSWER_MAX.toLocaleString("en-US")}
          </span>
        </div>
        <Textarea
          id={`variant-text-${lang}`}
          lang={lang}
          rows={5}
          className="scroll-y max-h-72"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={`照主回复的意思用${label}写，数字、时限、金额和承诺要和主回复一致`}
          aria-invalid={tooLong || undefined}
        />
        <FieldDescription>先让 AI 比对：意思一致提交后直接生效，对不上要写说明交给组长。</FieldDescription>
      </Field>

      {cmp &&
        (cmp.consistent ? (
          <div className="grid gap-2" role="status">
            <p className="flex items-center gap-2 text-sm font-medium">
              <CircleCheckIcon className="size-4 text-(--semantic-color-feedback-success)" aria-hidden />
              意思和主回复一致
            </p>
            <CompareResult diffs={[]} back={cmp.back} />
          </div>
        ) : (
          <div className="grid gap-3" role="status">
            <CompareResult diffs={cmp.diffs} back={cmp.back} />
            <Field data-invalid={Boolean(noteError) || undefined}>
              <FieldLabel htmlFor={`variant-note-${lang}`}>给组长的说明</FieldLabel>
              <Textarea
                id={`variant-note-${lang}`}
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="例如：这个站点的运费规则就是这样"
                aria-invalid={Boolean(noteError) || undefined}
                aria-describedby={noteError ? `variant-note-error-${lang}` : undefined}
              />
              {noteError ? <FieldError id={`variant-note-error-${lang}`}>{noteError}</FieldError> : <FieldDescription>也可以改一改回复再比对一次。</FieldDescription>}
            </Field>
          </div>
        ))}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          取消
        </Button>
        {cmp ? (
          <Button type="submit" aria-disabled={submit.isPending || undefined}>
            {submit.isPending && <Spinner />}
            {cmp.consistent ? "提交" : "交给组长"}
          </Button>
        ) : (
          <Button type="submit" aria-disabled={!text.trim() || tooLong || compare.isPending || undefined}>
            {compare.isPending ? <Spinner /> : <SparklesIcon />}
            AI 比对
          </Button>
        )}
      </div>
    </form>
  );
}

const STATUS_BADGE: Record<NonNullable<QaVariant["status"]>, { text: string; tone: "warning" | "neutral" | "success" }> = {
  review: { text: "等你审", tone: "warning" },
  returned: { text: "已退回", tone: "neutral" },
  live: { text: "已生效", tone: "success" },
};

/** 组长在问答弹窗的语言页里处理客服补的这一版；处理完用返回的问答刷新弹窗 */
export function VariantReviewBlock({ qa, lang }: { qa: KnowledgeQa; lang: string }) {
  const qc = useQueryClient();
  const me = useMe();
  const tz = me.data?.active.timezone ?? "Asia/Shanghai";
  const v = qa.answerVariants.find((x) => x.lang === lang && (x.by || x.from));
  const [returning, setReturning] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const act = useMutation({
    mutationFn: (body: QaVariantReviewBody) => api.post<KnowledgeQaResult>(`/api/v1/knowledge/qa/${qa.id}/variants/${lang}/review`, body),
    onSuccess: (r, body) => {
      toast.success({ seen: "已标为看过", approve: "已通过，这一版生效", return: "已退回给客服", withdraw: "已撤回这一版" }[body.action]);
      setReturning(false);
      setWithdrawing(false);
      qc.setQueryData(qaItemKey(qa.id), r);
      qc.invalidateQueries({ queryKey: qaKey });
    },
    onError: (e) => {
      toast.error(errorText(e));
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) qc.invalidateQueries({ queryKey: qaItemKey(qa.id) });
    },
  });
  if (!v) return null;
  const status = v.status ?? "live";
  const badge = status === "live" && !v.seen ? { text: "还没看过", tone: "warning" as const } : STATUS_BADGE[status];
  const busy = act.isPending;
  const origin = v.from === "ai" ? "AI 补的" : v.from === "merge" ? "合并时从另一条带过来的" : `客服 ${v.byName ?? "（已离开）"} 补的`;
  return (
    <section aria-label={`${origin}${LANG_LABEL[lang]}版本`} className="grid gap-3 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-medium">{origin}</span>
        {v.at && <span className="text-xs text-muted-foreground tabular-nums">{inTz(v.at, tz)}</span>}
        <Badge tone={badge.tone} dot>
          {badge.text}
        </Badge>
      </div>
      {v.note && <p className="text-sm [overflow-wrap:anywhere]">客服说明：{v.note}</p>}
      {status === "returned" && v.returnReason && <p className="text-sm [overflow-wrap:anywhere]">退回原因：{v.returnReason}</p>}
      <CompareResult diffs={v.diffs ?? []} back={v.back} />
      <div className="flex flex-wrap gap-2">
        {status === "review" && (
          <>
            <Button type="button" size="sm" aria-disabled={busy || undefined} onClick={() => !busy && act.mutate({ action: "approve" })}>
              {busy && act.variables?.action === "approve" ? <Spinner /> : <CheckIcon />}
              通过
            </Button>
            {v.by && !v.from ? (
              <Button type="button" size="sm" variant="outline" aria-disabled={busy || undefined} onClick={() => !busy && setReturning(true)}>
                退回
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" aria-disabled={busy || undefined} onClick={() => !busy && act.mutate({ action: "withdraw" })}>
                不用这一版
              </Button>
            )}
          </>
        )}
        {status === "live" && !v.seen && (
          <Button type="button" size="sm" variant="outline" aria-disabled={busy || undefined} onClick={() => !busy && act.mutate({ action: "seen" })}>
            {busy && act.variables?.action === "seen" ? <Spinner /> : <CheckIcon />}
            看过没问题
          </Button>
        )}
        {status !== "review" && (
          <Button type="button" size="sm" variant="ghost" aria-disabled={busy || undefined} onClick={() => !busy && setWithdrawing(true)}>
            <Undo2Icon />
            撤回
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">也可以在下面直接改这一版的回复再保存：保存后就算你写的版本，立即生效。</p>
      <ReturnReasonDialog open={returning} pending={busy} onOpenChange={setReturning} onSubmit={(reason) => act.mutate({ action: "return", reason })} />
      <ConfirmDialog
        open={withdrawing}
        onOpenChange={setWithdrawing}
        title={`撤回${origin}${LANG_LABEL[lang]}版本？`}
        desc={`这一版会被删掉，AI 回买家时改用主回复翻译${v.by ? "；补它的客服会收到通知，可以重新补" : ""}。`}
        confirmText="撤回"
        destructive
        pending={busy}
        onConfirm={() => act.mutate({ action: "withdraw" })}
      />
    </section>
  );
}

/** 退回要选一个原因，「其他」要写明；补充说明拼在原因后面 */
export function ReturnReasonDialog({ open, pending, onOpenChange, onSubmit }: { open: boolean; pending: boolean; onOpenChange: (o: boolean) => void; onSubmit: (reason: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>退回给客服</DialogTitle>
          <DialogDescription>这一版不生效，补它的客服会看到原因，改了可以再提交。</DialogDescription>
        </DialogHeader>
        {open && <ReasonForm pending={pending} onCancel={() => onOpenChange(false)} onSubmit={onSubmit} />}
      </DialogContent>
    </Dialog>
  );
}

function ReasonForm({ pending, onCancel, onSubmit }: { pending: boolean; onCancel: () => void; onSubmit: (reason: string) => void }) {
  const [picked, setPicked] = useState<string>(QA_VARIANT_RETURN_REASONS[0]);
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<string | null>(null);
  const other = picked === "其他";
  const reason = other ? extra.trim() : extra.trim() ? `${picked}：${extra.trim()}` : picked;
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        // 弹窗经 portal 挂在问答表单之外，React 的提交事件仍会沿组件树冒到问答表单：不让它跟着保存问答
        e.stopPropagation();
        if (pending) return;
        if (!reason) return setError("请写明退回原因");
        if (charCount(reason) > QA_VARIANT_NOTE_MAX) return setError(`原因最多 ${QA_VARIANT_NOTE_MAX} 个字`);
        onSubmit(reason);
      }}
    >
      <RadioGroup value={picked} onValueChange={setPicked} aria-label="退回原因" className="gap-1">
        {QA_VARIANT_RETURN_REASONS.map((r) => (
          <label key={r} className="state-layer flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm">
            <RadioGroupItem value={r} />
            {r}
          </label>
        ))}
      </RadioGroup>
      <Field data-invalid={Boolean(error) || undefined}>
        <FieldLabel htmlFor="variant-return-extra">{other ? "写明原因" : "补充说明（选填）"}</FieldLabel>
        <Textarea id="variant-return-extra" rows={2} value={extra} onChange={(e) => setExtra(e.target.value)} aria-invalid={Boolean(error) || undefined} aria-describedby={error ? "variant-return-error" : undefined} />
        {error && <FieldError id="variant-return-error">{error}</FieldError>}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" aria-disabled={pending || undefined}>
          {pending && <Spinner />}
          退回
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 问答弹窗默认页顶部：有客服补的版本等你处理时点名是哪几种语言，点一下切过去 */
export function PendingVariantsNotice({ variants, onOpen }: { variants: QaVariant[]; onOpen: (lang: string) => void }) {
  const pending = variants.filter((v) => (v.by || v.from) && (v.status === "review" || ((v.status ?? "live") === "live" && !v.seen)));
  if (pending.length === 0) return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-(--semantic-color-feedback-warning-soft) px-3 py-2 text-sm">
      <span>有语言版本等你处理：</span>
      {pending.map((v) => (
        <button key={v.lang} type="button" className="focus-ring rounded-sm font-semibold underline underline-offset-4" onClick={() => onOpen(v.lang)}>
          {LANG_LABEL[v.lang]}（{v.status === "review" ? "待审" : "未看"}）
        </button>
      ))}
    </p>
  );
}

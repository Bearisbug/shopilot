"use client";

// 一份突增专题（FLOW-VOC）：结论、趋势或一起升的产品、集中在哪、买家原话按生成时的快照显示，不随数据和参数变；
// 建议在定稿前可改（管理员或生成的人，canEdit），保存走 PATCH {advice}；定稿走 PATCH {final: true}，定稿后只读、不能撤回。
// 「分享」生成突增专题的分享网页，「发给谁」默认是负责团队。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileTextIcon, LockIcon, PencilIcon, PlusIcon, Share2Icon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Facts } from "@/components/common/facts";
import { ErrorState } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { AdviceList, MASKED_TEXT, SpikeReportContent, reportTitle } from "@/components/voc/spike-report-content";
import { charCount } from "@/contracts/reception";
import { VOC_ADVICE_CHARS, VOC_ADVICE_MAX, VOC_TEAM_LABEL, vocReportPatch, type VocReportPatch, type VocSpikeReport } from "@/contracts/voc";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { ShareDialog } from "./share-dialog";
import { DraftTag, PanelHead, PanelSkeleton, VocPanel } from "./voc-parts";

export function SpikeReportPanel({ id, tz }: { id: string; tz: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["voc", "report", id], queryFn: () => api.get<VocSpikeReport>(`/api/v1/voc/reports/${id}`) });
  const [share, setShare] = useState<{ open: boolean; key: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const done = (r: VocSpikeReport) => {
    qc.setQueryData(["voc", "report", id], r);
    qc.invalidateQueries({ queryKey: ["voc", "reports"] });
  };
  const failed = (e: unknown) => {
    toast.error(errorText(e));
    // 别人刚定稿或改过：按服务端的现状重取
    if (e instanceof ApiError && e.status === 409) {
      setEditing(false);
      qc.invalidateQueries({ queryKey: ["voc", "report", id] });
      qc.invalidateQueries({ queryKey: ["voc", "reports"] });
    }
  };
  const finalize = useMutation({
    mutationFn: () => api.patch<VocSpikeReport>(`/api/v1/voc/reports/${id}`, { final: true } satisfies VocReportPatch),
    onSuccess: (r) => {
      done(r);
      setFinalizing(false);
      toast.success("已定稿", { description: "这份专题分析不能再改了。" });
    },
    onError: (e) => {
      setFinalizing(false);
      failed(e);
    },
  });

  if (q.isError && !q.data)
    return (
      <VocPanel>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </VocPanel>
    );
  if (!q.data) return <PanelSkeleton rows={5} />;
  const r = q.data;
  const s = r.snapshot;
  const draft = r.status === "draft";
  const facts = [
    `判定那周：${s.week.start} 起`,
    `${r.createdBy ?? "已移除的成员"} 生成于 ${inTz(r.createdAt, tz, "yyyy-MM-dd HH:mm")}`,
    r.finalizedAt && `${inTz(r.finalizedAt, tz, "yyyy-MM-dd")} 定稿`,
    `交给${VOC_TEAM_LABEL[r.team]}`,
    MASKED_TEXT,
  ].filter(Boolean);

  return (
    <VocPanel>
      <PanelHead icon={FileTextIcon} title={reportTitle(s)} description={<span className="tabular-nums"><Facts items={facts} /></span>}>
        {draft ? <DraftTag /> : <Badge variant="secondary">已定稿</Badge>}
        <Button variant="outline" size="sm" onClick={() => setShare((x) => ({ open: true, key: (x?.key ?? 0) + 1 }))}>
          <Share2Icon />
          分享
        </Button>
        {draft && r.canEdit && !editing && (
          <Button variant="outline" size="sm" onClick={() => setFinalizing(true)}>
            <LockIcon />
            定稿
          </Button>
        )}
      </PanelHead>
      <SpikeReportContent
        snapshot={s}
        advice={
          editing ? (
            <AdviceEditor report={r} onCancel={() => setEditing(false)} onSaved={(x) => {
                done(x);
                setEditing(false);
              }} onError={failed} />
          ) : (
            <div className="flex flex-col items-start gap-2">
              {r.advice.length ? <AdviceList advice={r.advice} /> : <p className="text-sm text-muted-foreground">{draft && r.canEdit ? "还没有建议。写几条给负责团队的下一步，定稿前都能改。" : "没有写建议。"}</p>}
              {draft && r.canEdit && (
                <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setEditing(true)}>
                  <PencilIcon />
                  {r.advice.length ? "改建议" : "写建议"}
                </Button>
              )}
            </div>
          )
        }
      />
      <ConfirmDialog
        open={finalizing}
        onOpenChange={(o) => !o && !finalize.isPending && setFinalizing(false)}
        title="定稿这份专题分析？"
        desc="定稿后建议不能再改，也不能撤回定稿；结论、原话等数字本来就停在生成时。已经分享出去的网页照常能看。"
        confirmText="定稿"
        pending={finalize.isPending}
        onConfirm={() => finalize.mutate()}
      />
      {share && <ShareDialog key={share.key} target={{ kind: "spike", report: r }} open={share.open} onOpenChange={(open) => setShare((x) => x && { ...x, open })} />}
    </VocPanel>
  );
}

/** 改建议：每条一个输入框，可增删；空着的条目保存时去掉；校验只用契约的 vocReportPatch */
function AdviceEditor({ report, onCancel, onSaved, onError }: { report: VocSpikeReport; onCancel: () => void; onSaved: (r: VocSpikeReport) => void; onError: (e: unknown) => void }) {
  const [rows, setRows] = useState<Array<{ key: number; text: string }>>(() => (report.advice.length ? report.advice : [""]).map((text, key) => ({ key, text })));
  const [next, setNext] = useState(rows.length);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [formError, setFormError] = useState<string>();
  const save = useMutation({
    mutationFn: (advice: string[]) => api.patch<VocSpikeReport>(`/api/v1/voc/reports/${report.id}`, { advice } satisfies VocReportPatch),
    onSuccess: (r) => {
      toast.success("建议已保存");
      onSaved(r);
    },
    onError,
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    const kept = rows.filter((x) => x.text.trim());
    const res = vocReportPatch.safeParse({ advice: kept.map((x) => x.text) });
    if (!res.success) {
      const found: Record<number, string> = {};
      let whole: string | undefined;
      for (const i of res.error.issues) {
        const at = i.path[1];
        if (typeof at === "number" && kept[at]) found[kept[at].key] ??= i.message;
        else whole ??= i.message;
      }
      setErrors(found);
      setFormError(whole);
      return;
    }
    setErrors({});
    setFormError(undefined);
    save.mutate(res.data.advice ?? []);
  };
  const full = rows.length >= VOC_ADVICE_MAX;
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3" aria-label="改建议">
      <ol className="flex flex-col gap-3">
        {rows.map((row, i) => {
          const err = errors[row.key];
          const fid = `voc-advice-${row.key}`;
          return (
            <li key={row.key}>
              <Field data-invalid={Boolean(err) || undefined}>
                <FieldLabel htmlFor={fid} className="sr-only">
                  第 {i + 1} 条建议
                </FieldLabel>
                <div className="flex items-start gap-2">
                  <span aria-hidden className="mt-2 w-4 shrink-0 text-right text-sm text-muted-foreground tabular-nums">
                    {i + 1}.
                  </span>
                  <Textarea
                    id={fid}
                    value={row.text}
                    rows={2}
                    aria-invalid={Boolean(err) || undefined}
                    aria-describedby={err ? `${fid}-error` : undefined}
                    onChange={(e) => {
                      const text = e.target.value;
                      setRows((xs) => xs.map((x) => (x.key === row.key ? { ...x, text } : x)));
                      if (err)
                        setErrors((m) => {
                          const rest = { ...m };
                          delete rest[row.key];
                          return rest;
                        });
                    }}
                    className="min-h-16 flex-1"
                  />
                  <Button type="button" variant="ghost" size="icon-sm" className="mt-1" aria-label={`删掉第 ${i + 1} 条建议`} onClick={() => setRows((xs) => xs.filter((x) => x.key !== row.key))}>
                    <Trash2Icon />
                  </Button>
                </div>
                {err && (
                  <FieldError id={`${fid}-error`} className="pl-6">
                    {err}
                  </FieldError>
                )}
              </Field>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-muted-foreground tabular-nums">
        最多 {VOC_ADVICE_MAX} 条，每条最多 {VOC_ADVICE_CHARS} 个字（最长一条已填 {Math.max(0, ...rows.map((x) => charCount(x.text.trim())))} 个）；空着的条目保存时去掉。
      </p>
      {formError && <p className="text-sm text-destructive">{formError}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={full}
          onClick={() => {
            setRows((xs) => [...xs, { key: next, text: "" }]);
            setNext((n) => n + 1);
          }}
        >
          <PlusIcon />
          加一条
        </Button>
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" size="sm" aria-disabled={save.isPending || undefined}>
          {save.isPending && <Spinner />}
          保存建议
        </Button>
      </div>
    </form>
  );
}

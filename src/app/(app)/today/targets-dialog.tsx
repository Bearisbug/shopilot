"use client";

// 考核目标线（REQ-DASH-006、API-DASH-009、FLOW-TODAY S5–S6）：按平台填人工首响上限与 12 小时回复率下限，空为不设目标。
// 全商户一套，组长与管理员都能改，最后保存的生效。校验规则只用契约的 assessmentTargetsBody，表单里回复率按百分数填、提交前换成 0 到 1。
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import {
  ASSESSMENT_METRICS,
  ASSESSMENT_PLATFORMS,
  FIRST_REPLY_TARGET_MAX_SEC,
  FIRST_REPLY_TARGET_MIN_SEC,
  assessmentTargetsBody,
  type AssessmentMetric,
  type AssessmentPlatform,
  type AssessmentTarget,
  type AssessmentTargetsBody,
  type AssessmentTargetsResponse,
} from "@/contracts/today";
import { ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { replyTime } from "../dashboard/dashboard-lib";

const PLATFORM_NAME: Record<AssessmentPlatform, string> = { shopee: "Shopee", tiktok: "TikTok Shop" };
const FIELD_LABEL: Record<AssessmentMetric, string> = { first_reply_avg_sec: "人工首响上限", replied_12h_rate: "12 小时回复率下限" };
/** 哪条规则没过（含填了非数字），都按字段给同一句说明；回复率按表单里的百分数说 */
const FIELD_MESSAGE: Record<AssessmentMetric, string> = {
  first_reply_avg_sec: `人工首响上限要填 ${FIRST_REPLY_TARGET_MIN_SEC} 到 ${FIRST_REPLY_TARGET_MAX_SEC} 之间的整数秒，留空表示不设目标。`,
  replied_12h_rate: "12 小时回复率下限要填 0 到 100 之间的百分数，留空表示不设目标。",
};

/** 提交顺序固定为平台 × 指标，服务端 422 的 targets.<序号> 按它找回字段 */
const ROWS = ASSESSMENT_PLATFORMS.flatMap((platform) => ASSESSMENT_METRICS.map((metric) => ({ platform, metric })));

const pair = z.object({ first_reply_avg_sec: z.string(), replied_12h_rate: z.string() });
type Values = { [P in AssessmentPlatform]: z.infer<typeof pair> };

function parseField(metric: AssessmentMetric, raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const n = Number(s);
  return metric === "replied_12h_rate" ? n / 100 : n;
}

function toBody(v: Values): AssessmentTargetsBody {
  return { targets: ROWS.map(({ platform, metric }) => ({ platform, metric, targetValue: parseField(metric, v[platform][metric]) })) };
}

const schema = z.object({ shopee: pair, tiktok: pair }).superRefine((v, ctx) => {
  const r = assessmentTargetsBody.safeParse(toBody(v));
  if (r.success) return;
  for (const issue of r.error.issues) {
    const row = ROWS[Number(issue.path[1])];
    if (row) ctx.addIssue({ code: "custom", path: [row.platform, row.metric], message: FIELD_MESSAGE[row.metric] });
  }
});

function toValues(targets: AssessmentTarget[]): Values {
  const v: Values = { shopee: { first_reply_avg_sec: "", replied_12h_rate: "" }, tiktok: { first_reply_avg_sec: "", replied_12h_rate: "" } };
  for (const t of targets) {
    const n = t.targetValue ?? t.suggestedValue;
    if (n !== null) v[t.platform][t.metric] = t.metric === "replied_12h_rate" ? String(Math.round(n * 1000) / 10) : String(n);
  }
  return v;
}

export function AssessmentTargetsDialog({ open, onOpenChange, tz }: { open: boolean; onOpenChange: (open: boolean) => void; tz: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>考核目标线</DialogTitle>
          <DialogDescription>全商户一套。员工在今日看板「我的考核进度」里按它对照本月表现；留空表示不设目标。</DialogDescription>
        </DialogHeader>
        <TargetsBody close={() => onOpenChange(false)} tz={tz} />
      </DialogContent>
    </Dialog>
  );
}

// 对话框关闭时内容卸载，重新打开即重新读取当前配置（FLOW-TODAY S5）
function TargetsBody({ close, tz }: { close: () => void; tz: string }) {
  const q = useQuery({ queryKey: ["assessment-targets"], queryFn: () => api.get<AssessmentTargetsResponse>("/api/v1/assessment-targets"), staleTime: 0 });
  if (q.isPending) return <LoadingRows rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return <TargetsForm targets={q.data.targets} close={close} tz={tz} />;
}

function TargetsForm({ targets, close, tz }: { targets: AssessmentTarget[]; close: () => void; tz: string }) {
  const qc = useQueryClient();
  // 首次提交后才校验，之后随输入实时更新
  const form = useForm<Values>({ resolver: zodResolver(schema), mode: "onSubmit", reValidateMode: "onChange", defaultValues: toValues(targets) });
  const values = useWatch({ control: form.control }) as Values;
  const last = targets.filter((t) => t.updatedAt).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))[0];

  const save = useMutation({
    mutationFn: (v: Values) => api.put<AssessmentTargetsResponse>("/api/v1/assessment-targets", toBody(v)),
    onSuccess: (res) => {
      qc.setQueryData(["assessment-targets"], res);
      qc.invalidateQueries({ queryKey: ["today"] });
      toast.success("考核目标线已保存");
      close();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 403) {
        toast.error("只有组长和管理员能设置考核目标线。你的角色可能刚被调整，刷新页面后再看。");
        return;
      }
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      for (const k of Object.keys(fields ?? {})) {
        const row = ROWS[Number(/^targets\.(\d+)\./.exec(k)?.[1])];
        if (row) form.setError(`${row.platform}.${row.metric}`, { message: FIELD_MESSAGE[row.metric] });
      }
      toast.error(errorText(e));
    },
  });

  return (
    <>
      <form id="targets-form" noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} className="flex flex-col gap-6">
        {ASSESSMENT_PLATFORMS.map((platform) => (
          <FieldSet key={platform}>
            <FieldLegend>{PLATFORM_NAME[platform]}</FieldLegend>
            <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {ASSESSMENT_METRICS.map((metric) => {
                const t = targets.find((x) => x.platform === platform && x.metric === metric);
                const suggested = t?.targetValue === null && t.suggestedValue !== null;
                const id = `target-${platform}-${metric}`;
                const first = metric === "first_reply_avg_sec";
                const typed = parseField(metric, values[platform][metric]);
                const hint = suggested
                  ? "预填的是建议值（各店铺平台表现目标里最高的一个），保存后才生效"
                  : typed === null
                    ? "留空表示不设目标"
                    : first && Number.isInteger(typed) && typed > 0
                      ? `即 ${replyTime(typed)}`
                      : null;
                return (
                  <Controller
                    key={metric}
                    name={`${platform}.${metric}`}
                    control={form.control}
                    render={({ field, fieldState }) => (
                      <Field data-invalid={fieldState.invalid}>
                        <FieldLabel htmlFor={id}>{FIELD_LABEL[metric]}</FieldLabel>
                        <InputGroup>
                          <InputGroupInput
                            {...field}
                            id={id}
                            inputMode={first ? "numeric" : "decimal"}
                            autoComplete="off"
                            placeholder="未设目标"
                            aria-invalid={fieldState.invalid}
                            aria-describedby={fieldState.error || hint ? `${id}-msg` : undefined}
                          />
                          <InputGroupAddon align="inline-end">{first ? "秒" : "%"}</InputGroupAddon>
                        </InputGroup>
                        {fieldState.error ? (
                          <FieldError id={`${id}-msg`}>{fieldState.error.message}</FieldError>
                        ) : (
                          hint && <FieldDescription id={`${id}-msg`}>{hint}</FieldDescription>
                        )}
                      </Field>
                    )}
                  />
                );
              })}
            </FieldGroup>
          </FieldSet>
        ))}
        <p className="text-xs text-muted-foreground tabular-nums">
          {last ? `最近由 ${last.updatedByName ?? "已移除的成员"} 于 ${inTz(last.updatedAt, tz, "yyyy-MM-dd HH:mm")} 修改` : "还没有保存过考核目标线"}
        </p>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" form="targets-form" disabled={save.isPending}>
          {save.isPending && <Spinner />}
          保存
        </Button>
      </DialogFooter>
    </>
  );
}

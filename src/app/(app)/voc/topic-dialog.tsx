"use client";

// 新建跟踪专题（FLOW-VOC、REQ-OPS-002）：标题、目标（产品 / 问题类别 / 市场三选一）、起始周；建好后每周一自动加上上一周。
// 校验只用契约的 vocTopicBody；服务端 422（目标不属于本商户、起始周越界）按字段显示。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { VOC_TITLE_MAX, VOC_TOPIC_MAX_WEEKS, vocTopicBody, type VocOverview, type VocTopic, type VocTopicBody } from "@/contracts/voc";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { recentMondays } from "./voc-lib";

type Kind = VocTopicBody["target"]["kind"];
const KINDS: Array<{ value: Kind; label: string }> = [
  { value: "product", label: "产品" },
  { value: "category", label: "问题类别" },
  { value: "market", label: "市场" },
];
/** 起始周最早能选到几周前（服务端同样拦） */
const MAX_BACK = 52;
type Errors = Partial<Record<"title" | "target" | "fromWeek", string>>;

export function NewTopicDialog({ open, onOpenChange, d, tz, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; d: VocOverview; tz: string; onCreated: (t: VocTopic) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新建跟踪专题</DialogTitle>
          <DialogDescription>选一个产品、问题类别或市场，从某一周起逐周看它的问题段数；每周一自动加上上一周，显示最近 {VOC_TOPIC_MAX_WEEKS} 个完整周。</DialogDescription>
        </DialogHeader>
        {open && <TopicForm d={d} tz={tz} close={() => onOpenChange(false)} onCreated={onCreated} />}
      </DialogContent>
    </Dialog>
  );
}

function TopicForm({ d, tz, close, onCreated }: { d: VocOverview; tz: string; close: () => void; onCreated: (t: VocTopic) => void }) {
  const qc = useQueryClient();
  const [mondays] = useState(() => recentMondays(tz, MAX_BACK));
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Kind>("product");
  const [target, setTarget] = useState("");
  const [fromWeek, setFromWeek] = useState(mondays[Math.min(4, mondays.length - 1)]);
  const [errors, setErrors] = useState<Errors>({});
  const [submitted, setSubmitted] = useState(false);
  const [key, setKey] = useState(newKey);

  const options =
    kind === "product"
      ? d.filters.products.map((p) => ({ value: p.id, label: p.name }))
      : kind === "category"
        ? d.filters.categories.map((c) => ({ value: c.id, label: c.name }))
        : d.filters.markets.map((m) => ({ value: m.code, label: m.label }));
  const kindLabel = KINDS.find((x) => x.value === kind)?.label ?? "";
  const body = (t = title): VocTopicBody => ({
    title: t.trim(),
    target: kind === "product" ? { kind, productId: target } : kind === "category" ? { kind, categoryId: target } : { kind, market: target },
    fromWeek,
  });
  const validate = (t = title): Errors => {
    const r = vocTopicBody.safeParse(body(t));
    if (r.success) return {};
    const out: Errors = {};
    for (const i of r.error.issues) {
      const k = i.path[0] === "title" ? "title" : i.path[0] === "target" ? "target" : "fromWeek";
      out[k] ??= k === "target" ? `请选一个${kindLabel}` : i.message;
    }
    return out;
  };

  const create = useMutation({
    mutationFn: (b: VocTopicBody) => api.post<VocTopic>("/api/v1/voc/topics", b, key),
    onSuccess: (t) => {
      toast.success(`已开始跟踪「${t.title}」`, { description: "每周一自动加上上一周；要发给别人，点「分享这个专题」。" });
      qc.invalidateQueries({ queryKey: ["voc", "topics"] });
      onCreated(t);
      close();
    },
    onError: (e) => {
      setKey(newKey());
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      const mapped: Errors = {};
      for (const [k, v] of Object.entries(fields ?? {})) mapped[k.startsWith("target") ? "target" : k === "fromWeek" ? "fromWeek" : "title"] = v;
      if (Object.keys(mapped).length) setErrors(mapped);
      else toast.error(errorText(e));
    },
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    setSubmitted(true);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length === 0) create.mutate(body());
  };

  return (
    <>
      <form id="voc-topic" noValidate onSubmit={submit}>
        <FieldGroup className="gap-5">
          <Field data-invalid={Boolean(errors.title) || undefined}>
            <FieldLabel htmlFor="voc-topic-title">标题</FieldLabel>
            <Input
              id="voc-topic-title"
              value={title}
              autoComplete="off"
              placeholder="如「M1 上市跟踪」"
              aria-invalid={Boolean(errors.title) || undefined}
              aria-describedby={errors.title ? "voc-topic-title-error" : undefined}
              onChange={(e) => {
                setTitle(e.target.value);
                // 首次提交后才校验，之后随输入实时更新
                if (submitted) setErrors((x) => ({ ...x, title: validate(e.target.value).title }));
              }}
            />
            {errors.title ? <FieldError id="voc-topic-title-error">{errors.title}</FieldError> : <FieldDescription>最多 {VOC_TITLE_MAX} 个字</FieldDescription>}
          </Field>
          <FieldSet>
            <FieldLegend variant="label">跟踪什么</FieldLegend>
            <RadioGroup
              value={kind}
              onValueChange={(v) => {
                setKind(v as Kind);
                setTarget("");
                if (submitted) setErrors((x) => ({ ...x, target: undefined }));
              }}
              className="flex flex-wrap gap-x-5 gap-y-2"
            >
              {KINDS.map((k) => (
                <Field key={k.value} orientation="horizontal" className="w-auto">
                  <RadioGroupItem id={`voc-topic-kind-${k.value}`} value={k.value} />
                  <FieldLabel htmlFor={`voc-topic-kind-${k.value}`} className="font-normal">
                    {k.label}
                  </FieldLabel>
                </Field>
              ))}
            </RadioGroup>
            <Field data-invalid={Boolean(errors.target) || undefined}>
              <Select
                value={target}
                onValueChange={(v) => {
                  setTarget(v);
                  if (submitted) setErrors((x) => ({ ...x, target: undefined }));
                }}
              >
                <SelectTrigger className="w-full" aria-label={`选择${kindLabel}`} aria-invalid={Boolean(errors.target) || undefined} aria-describedby={errors.target ? "voc-topic-target-error" : undefined}>
                  <SelectValue placeholder={`选择${kindLabel}`} />
                </SelectTrigger>
                <SelectContent>
                  {options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {options.length === 0 && <FieldDescription>还没有可选的{kindLabel}。</FieldDescription>}
              {errors.target && <FieldError id="voc-topic-target-error">{errors.target}</FieldError>}
            </Field>
          </FieldSet>
          <Field data-invalid={Boolean(errors.fromWeek) || undefined}>
            <FieldLabel htmlFor="voc-topic-from">从哪一周起</FieldLabel>
            <Select value={fromWeek} onValueChange={setFromWeek}>
              <SelectTrigger id="voc-topic-from" className="w-full tabular-nums" aria-invalid={Boolean(errors.fromWeek) || undefined} aria-describedby="voc-topic-from-msg">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {mondays.map((m, i) => (
                  <SelectItem key={m} value={m} className="tabular-nums">
                    {m} 起的一周{i === 0 ? "（本周）" : i === 1 ? "（上周）" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.fromWeek ? (
              <FieldError id="voc-topic-from-msg">{errors.fromWeek}</FieldError>
            ) : (
              <FieldDescription id="voc-topic-from-msg">新品就选上市那周；本周过完后的周一出第一周数据。最早能选 {MAX_BACK} 周前。</FieldDescription>
            )}
          </Field>
        </FieldGroup>
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" form="voc-topic" aria-disabled={create.isPending || undefined}>
          {create.isPending && <Spinner />}
          开始跟踪
        </Button>
      </DialogFooter>
    </>
  );
}

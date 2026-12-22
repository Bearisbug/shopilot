"use client";

// 管理员改产品资料（REQ-KB-018，API-KB-022）：卖点、参数、不能说的话三栏各自增删，保存时整组替换，下一次出稿起生效
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import {
  PRODUCT_DONT_SAY_MAX,
  PRODUCT_PARAMS_MAX,
  PRODUCT_POINTS_MAX,
  zProductDontSay,
  zProductParams,
  zProductPoints,
  type Product,
  type ProductResult,
} from "@/contracts/products";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api, errorText } from "@/lib/api";
import { productsKey } from "./qa-ui";

const profileSchema = z.object({ points: zProductPoints, params: zProductParams, dontSay: zProductDontSay });
type Values = { points: Array<{ text: string; src: string }>; params: Array<{ k: string; v: string }>; dontSay: Array<{ bad: string; fix: string }> };
type ListKey = keyof Values;

/** 校验错误按「栏.行.字段」记：points.0.text；整栏的错（条数、重名）记在栏名上 */
function issuesOf(e: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of e.issues) out[i.path.join(".")] ??= i.message;
  return out;
}

export function ProfileEditor({ product, onDone }: { product: Product; onDone: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState<Values>({
    points: product.points.map((x) => ({ text: x.text, src: x.src ?? "" })),
    params: product.params.map((x) => ({ ...x })),
    dontSay: product.dontSay.map((x) => ({ ...x })),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (body: z.output<typeof profileSchema>) => api.patch<ProductResult>(`/api/v1/products/${product.id}`, body),
    onSuccess: () => {
      toast.success("资料已保存，下一次出稿起生效");
      qc.invalidateQueries({ queryKey: productsKey });
      onDone();
    },
    onError: (e) => {
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      if (fields) setErrors(fields);
      toast.error(errorText(e));
    },
  });
  const set = <K extends ListKey>(key: K, rows: Values[K]) => setV((cur) => ({ ...cur, [key]: rows }));
  const edit = <K extends ListKey>(key: K, i: number, patch: Partial<Values[K][number]>) => set(key, v[key].map((r, j) => (j === i ? { ...r, ...patch } : r)) as Values[K]);
  const submit = () => {
    if (save.isPending) return;
    const r = profileSchema.safeParse(v);
    if (!r.success) {
      setErrors(issuesOf(r.error));
      return;
    }
    setErrors({});
    save.mutate(r.data);
  };
  const err = (path: string) => errors[path];

  return (
    <form noValidate className="flex min-h-0 flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
      <div className="scroll-y -mx-6 flex min-h-0 flex-col gap-6 px-6 pt-1 pb-1">
        <ListSection
          title="卖点"
          hint="AI 介绍产品时按这些说；出处写这条卖点从哪来（官网、说明书第几页），方便核对。"
          count={v.points.length}
          max={PRODUCT_POINTS_MAX}
          error={err("points")}
          onAdd={() => set("points", [...v.points, { text: "", src: "" }])}
        >
          {v.points.map((r, i) => (
            <Row key={i} label={`卖点 ${i + 1}`} onRemove={() => set("points", v.points.filter((_, j) => j !== i))} errors={[err(`points.${i}.text`), err(`points.${i}.src`)]}>
              <Input value={r.text} onChange={(e) => edit("points", i, { text: e.target.value })} placeholder="例如 充一次电用 10 小时" aria-label={`卖点 ${i + 1}`} aria-invalid={Boolean(err(`points.${i}.text`)) || undefined} className="sm:flex-[2]" />
              <Input value={r.src} onChange={(e) => edit("points", i, { src: e.target.value })} placeholder="出处（选填）" aria-label={`卖点 ${i + 1} 的出处`} aria-invalid={Boolean(err(`points.${i}.src`)) || undefined} className="sm:flex-1" />
            </Row>
          ))}
        </ListSection>
        <ListSection title="参数" hint="买家问规格时 AI 按这里答，参数名不能重复。" count={v.params.length} max={PRODUCT_PARAMS_MAX} error={err("params")} onAdd={() => set("params", [...v.params, { k: "", v: "" }])}>
          {v.params.map((r, i) => (
            <Row key={i} label={`参数 ${i + 1}`} onRemove={() => set("params", v.params.filter((_, j) => j !== i))} errors={[err(`params.${i}.k`), err(`params.${i}.v`)]}>
              <Input value={r.k} onChange={(e) => edit("params", i, { k: e.target.value })} placeholder="参数名，例如 重量" aria-label={`参数 ${i + 1} 的名称`} aria-invalid={Boolean(err(`params.${i}.k`)) || undefined} className="sm:flex-1" />
              <Input value={r.v} onChange={(e) => edit("params", i, { v: e.target.value })} placeholder="参数值，例如 186 g" aria-label={`参数 ${i + 1} 的值`} aria-invalid={Boolean(err(`params.${i}.v`)) || undefined} className="sm:flex-[2]" />
            </Row>
          ))}
        </ListSection>
        <ListSection title="不能说的话" hint="AI 不会说左边的话，改用右边的说法。" count={v.dontSay.length} max={PRODUCT_DONT_SAY_MAX} error={err("dontSay")} onAdd={() => set("dontSay", [...v.dontSay, { bad: "", fix: "" }])}>
          {v.dontSay.map((r, i) => (
            <Row key={i} label={`不能说的话 ${i + 1}`} onRemove={() => set("dontSay", v.dontSay.filter((_, j) => j !== i))} errors={[err(`dontSay.${i}.bad`), err(`dontSay.${i}.fix`)]}>
              <Input value={r.bad} onChange={(e) => edit("dontSay", i, { bad: e.target.value })} placeholder="不能说，例如 永不褪色" aria-label={`不能说的话 ${i + 1}`} aria-invalid={Boolean(err(`dontSay.${i}.bad`)) || undefined} className="sm:flex-1" />
              <Input value={r.fix} onChange={(e) => edit("dontSay", i, { fix: e.target.value })} placeholder="应该怎么说，例如 正常洗涤不易褪色" aria-label={`不能说的话 ${i + 1} 应该怎么说`} aria-invalid={Boolean(err(`dontSay.${i}.fix`)) || undefined} className="sm:flex-1" />
            </Row>
          ))}
        </ListSection>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          取消
        </Button>
        <Button type="submit" aria-disabled={save.isPending || undefined}>
          {save.isPending && <Spinner />}
          保存
        </Button>
      </DialogFooter>
    </form>
  );
}

function ListSection({ title, hint, count, max, error, onAdd, children }: { title: string; hint: string; count: number; max: number; error?: string; onAdd: () => void; children: React.ReactNode }) {
  return (
    <section className="grid gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {count} / {max}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {count > 0 && <ol className="grid gap-2">{children}</ol>}
      {error && <FieldError>{error}</FieldError>}
      <div className="flex min-h-8 items-center">
        {count < max ? (
          <Button type="button" variant="ghost" size="sm" onClick={onAdd}>
            <PlusIcon />
            加一条
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">已到 {max} 条上限</p>
        )}
      </div>
    </section>
  );
}

function Row({ label, onRemove, errors, children }: { label: string; onRemove: () => void; errors: Array<string | undefined>; children: React.ReactNode }) {
  const shown = errors.filter(Boolean);
  return (
    <li className="grid gap-1">
      <div className="flex items-start gap-1">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row">{children}</div>
        <Button type="button" variant="ghost" size="icon-sm" className="mt-0.5" aria-label={`删除${label}`} onClick={onRemove}>
          <XIcon />
        </Button>
      </div>
      {shown.length > 0 && <FieldError>{shown.join("；")}</FieldError>}
    </li>
  );
}

"use client";

// 市场页「可以直接用的说法」（FLOW-VOC，API-VOC-043 至 045）：AI 起草，组长记下市场确认过之后才能复制；改过或重新起草要再确认。
import { CheckIcon, CopyIcon, PencilIcon, SparklesIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { VOC_SAY_AI, vocSayBody, type VocSayText, type VocSceneRowV5, type VocSceneSay } from "@/contracts/voc-pages";
import { errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { ToneTag } from "./page-parts";
import type { VocCtx } from "./voc-ctx";
import { useSay } from "./voc-data";

const PARTS = [
  ["title", "标题"],
  ["image", "首图拍什么"],
  ["video", "短视频拍什么"],
] as const;
const EMPTY: VocSayText = { title: "", image: "", video: "" };

export const sayText = (s: Pick<VocSceneSay, "title" | "image" | "video" | "avoid">) => [`标题：${s.title}`, `首图：${s.image}`, `短视频：${s.video}`, ...(s.avoid.length ? [`不能写：${s.avoid.join("；")}`] : [])].join("\n");

export function SayPanel({ row, ctx }: { row: VocSceneRowV5; ctx: VocCtx }) {
  const act = useSay(row.scene);
  const [editing, setEditing] = useState(false);
  const say = row.say;
  const run = (a: Parameters<typeof act.mutate>[0], done: string, after?: () => void) =>
    act.mutate(a, {
      onSuccess: () => {
        toast.success(done);
        after?.();
      },
      onError: (e) => toast.error(errorText(e)),
    });
  const doing = (kind: string) => act.isPending && act.variables?.do === kind;
  const copy = async () => {
    if (!say) return;
    try {
      await navigator.clipboard.writeText(sayText(say));
      toast.success("已复制这份说法");
    } catch {
      toast.error("浏览器没有允许复制，请手动选中文字复制");
    }
  };
  return (
    <section aria-label="可以直接用的说法" className="grid content-start gap-3 rounded-(--semantic-radius-md) bg-well p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          可以直接用的说法
          {say && <ToneTag tone={say.confirmed ? "good" : "warn"}>{say.confirmed ? "市场已确认" : say.source === "edited" ? "改过，待市场确认" : "草稿，待市场确认"}</ToneTag>}
        </h3>
        {say?.confirmed && !editing && (
          <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={copy}>
            <CopyIcon aria-hidden />
            复制
          </Button>
        )}
      </div>
      {editing ? (
        <SayForm initial={say ?? EMPTY} saving={doing("edit")} onCancel={() => setEditing(false)} onSave={(text) => run({ do: "edit", text }, "已保存，要市场重新确认才能复制", () => setEditing(false))} />
      ) : !say ? (
        <>
          <p className="text-sm text-pretty text-(--semantic-color-text-secondary)">{VOC_SAY_AI ? "还没有说法。让 AI 按买家常问的事和产品档案里的参数起草一份，或者自己写。" : "还没有说法。照着买家常问的事写一份，市场确认后就能复制。"}</p>
          <div className="flex flex-wrap gap-2">
            {VOC_SAY_AI && (
              <Button size="sm" className="pointer-coarse:min-h-11" disabled={act.isPending} onClick={() => run({ do: "draft" }, "草稿写好了，给市场确认后再用")}>
                {doing("draft") ? <Spinner /> : <SparklesIcon aria-hidden />}
                让 AI 起草
              </Button>
            )}
            <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" onClick={() => setEditing(true)}>
              <PencilIcon aria-hidden />
              自己写
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-lg leading-snug font-semibold text-balance [overflow-wrap:anywhere]">{say.title}</p>
          <dl className="grid gap-2 text-sm">
            {[["首图拍什么", say.image] as const, ["短视频拍什么", say.video] as const].map(([k, v]) => (
              <div key={k}>
                <dt className="font-medium">{k}</dt>
                <dd className="whitespace-pre-line text-(--semantic-color-text-secondary) [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
            {say.avoid.length > 0 && (
              <div>
                <dt className="font-medium text-destructive">不能写</dt>
                <dd className="text-(--semantic-color-text-secondary) [overflow-wrap:anywhere]">{say.avoid.join("；")}</dd>
              </div>
            )}
          </dl>
          <div className="flex flex-wrap gap-2">
            {!say.confirmed && (
              <Button size="sm" className="pointer-coarse:min-h-11" disabled={act.isPending} onClick={() => run({ do: "confirm", updatedAt: say.updatedAt }, "已记下市场确认过，可以复制了")}>
                {doing("confirm") ? <Spinner /> : <CheckIcon aria-hidden />}
                市场确认过，可以用
              </Button>
            )}
            <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" onClick={() => setEditing(true)}>
              <PencilIcon aria-hidden />
              改一下
            </Button>
            {VOC_SAY_AI && !say.confirmed && (
              <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={act.isPending} onClick={() => run({ do: "draft" }, "重新起草好了")}>
                {doing("draft") ? <Spinner /> : <SparklesIcon aria-hidden />}
                重新起草
              </Button>
            )}
          </div>
          <p className="type-note text-pretty">
            {say.confirmed
              ? `${say.confirmed.by} 在 ${inTz(say.confirmed.at, ctx.tz, "MM-dd HH:mm")} 记的确认。改了要重新确认。`
              : say.source === "rule"
                ? "AI 这次没写成，先按买家常问的事拼了一份。市场确认之前不能复制。"
                : say.source === "ai"
                  ? "AI 按买家常问的事和产品档案起草。市场确认之前不能复制。"
                  : "市场确认之前不能复制。"}
          </p>
        </>
      )}
    </section>
  );
}

function SayForm({ initial, saving, onSave, onCancel }: { initial: VocSayText; saving: boolean; onSave: (t: VocSayText) => void; onCancel: () => void }) {
  const [v, setV] = useState<VocSayText>({ title: initial.title, image: initial.image, video: initial.video });
  const [errors, setErrors] = useState<Partial<Record<keyof VocSayText, string>>>({});
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const r = vocSayBody.safeParse(v);
    if (r.success) return onSave(r.data);
    setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path[0], i.message])));
  };
  return (
    <form noValidate onSubmit={submit} className="grid gap-3">
      {PARTS.map(([k, label]) => (
        <Field key={k} data-invalid={Boolean(errors[k]) || undefined}>
          <FieldLabel htmlFor={`voc-say-${k}`}>{label}</FieldLabel>
          <Textarea
            id={`voc-say-${k}`}
            rows={2}
            value={v[k]}
            aria-invalid={Boolean(errors[k]) || undefined}
            aria-describedby={errors[k] ? `voc-say-${k}-msg` : undefined}
            className="bg-background"
            onChange={(e) => {
              setV({ ...v, [k]: e.target.value });
              if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }));
            }}
          />
          {errors[k] && <FieldError id={`voc-say-${k}-msg`}>{errors[k]}</FieldError>}
        </Field>
      ))}
      <div className="flex gap-2">
        <Button size="sm" type="submit" className="pointer-coarse:min-h-11" disabled={saving}>
          {saving && <Spinner />}
          保存
        </Button>
        <Button size="sm" type="button" variant="ghost" className="pointer-coarse:min-h-11" onClick={onCancel}>
          取消
        </Button>
      </div>
    </form>
  );
}

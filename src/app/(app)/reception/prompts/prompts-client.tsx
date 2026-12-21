"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightIcon, CheckIcon, HistoryIcon, LockIcon, RotateCcwIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Controller, useForm, useWatch, type Control } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { Me } from "@/contracts/auth";
import {
  BRAND_VOICE_MAX_LENGTH,
  PROMPT_MAX_LENGTH,
  PROMPT_STAGE_KEYS,
  charCount,
  promptsBody,
  type PromptStageKey,
  type PromptStageState,
  type PromptsBody,
  type ReceptionSettings,
} from "@/contracts/reception";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PageActions } from "@/components/shell/app-shell";
import { ErrorState, LoadingRows, Panel, PanelHeader } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PROMPT_VARIABLES, STAGE_LABEL } from "@/server/ai/prompts";
import { ReceptionFrame, UnsavedMark } from "../reception-frame";
import { MODULE_TAG } from "./quick-replies";

const FORM_ID = "reception-prompts-form";
const formSchema = z.object({ brandVoice: promptsBody.shape.brandVoice.unwrap(), stages: promptsBody.shape.stages.unwrap().required() });
type FormValues = z.infer<typeof formSchema>;

const VARIABLE_HELP: Record<(typeof PROMPT_VARIABLES)[number], string> = {
  "{shop_name}": "店铺名",
  "{platform}": "平台（Shopee 或 TikTok）",
  "{market}": "站点，如 MY、TH",
  "{merchant_name}": "商户名",
};
/** 阶段判定的各步，顺序就是判断顺序 */
const STAGE_RULES = [
  "消息指向某张订单时只看这一单",
  "有未终结售后为售后",
  "有未完结订单或取消处理中为售中",
  "60 天内已完成或已签收为售后",
  "没有进行中的订单为售前",
  "订单还没同步完时按关键词判断，仍判断不了为未确认",
];

/** 正文的行宽上限：面板再宽，一行也不超过 50 个汉字左右（VIS-013） */
const MEASURE = "max-w-3xl";

export function PromptsClient({ me }: { me: Me }) {
  const data = useQuery({ queryKey: ["reception"], queryFn: () => api.get<ReceptionSettings>("/api/v1/reception") });
  if (data.isError)
    return (
      <ReceptionFrame>
        <ErrorState error={data.error} onRetry={() => data.refetch()} />
      </ReceptionFrame>
    );
  if (!data.data)
    return (
      <ReceptionFrame>
        <LoadingRows />
      </ReceptionFrame>
    );
  return <PromptsForm settings={data.data} timezone={me.active.timezone} />;
}

function Counter({ control, name, max }: { control: Control<FormValues>; name: "brandVoice" | `stages.${PromptStageKey}`; max: number }) {
  const value = useWatch({ control, name });
  const n = charCount(value ?? "");
  return (
    <span className={cn("text-xs font-normal tabular-nums", n > max ? "text-destructive" : "text-muted-foreground")}>
      {n.toLocaleString("en-US")} / {max.toLocaleString("en-US")}
    </span>
  );
}

/**
 * 系统固定、不可编辑的正文：按原文的换行分段，「1. 」这类编号行悬挂缩进。
 * 先按词断行，只有放不下的长串（JSON 片段、a|b|c 这类枚举）才在任意处断开，不把页面撑宽。
 * 每段写满一行再折，末行不只剩一两个字（不用 text-balance：两行的段会在行中间把一个词拆开）：text-pretty 写在装文字的块上（编号行是文字那一列），
 * white-space 写在外层容器，两者不落在同一元素（white-space 是简写，部分浏览器版本会连 text-wrap 一起重置）。
 */
function FixedText({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5 rounded-md bg-muted px-3 py-2.5 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]", className)}>
      {text.split("\n").map((line, i) => {
        const item = /^(\d+)\.\s+(.*)$/.exec(line);
        return item ? (
          <p key={i} className="flex gap-2">
            <span className="min-w-4 shrink-0 text-muted-foreground tabular-nums">{item[1]}.</span>
            <span className="min-w-0 text-pretty">{item[2]}</span>
          </p>
        ) : (
          <p key={i} className="text-pretty">
            {line}
          </p>
        );
      })}
    </div>
  );
}

function PromptsForm({ settings, timezone }: { settings: ReceptionSettings; timezone: string }) {
  const qc = useQueryClient();
  const { prompts } = settings;
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    mode: "onTouched",
    defaultValues: { brandVoice: prompts.brandVoice, stages: { presale: prompts.stages.presale.text, insale: prompts.stages.insale.text, aftersale: prompts.stages.aftersale.text } },
  });
  const { isDirty, dirtyFields } = form.formState;
  const [resetStage, setResetStage] = useState<PromptStageKey | null>(null);
  const [shownStage, setShownStage] = useState<PromptStageKey | "unknown">(PROMPT_STAGE_KEYS[0]);

  const save = useMutation({
    mutationFn: (v: FormValues) => {
      const body: PromptsBody = {};
      if (dirtyFields.brandVoice) body.brandVoice = v.brandVoice;
      const stages = Object.fromEntries(PROMPT_STAGE_KEYS.filter((s) => dirtyFields.stages?.[s]).map((s) => [s, v.stages[s]]));
      if (Object.keys(stages).length) body.stages = stages;
      return api.put("/api/v1/reception/prompts", body);
    },
    onSuccess: async (_r, v) => {
      form.reset(v);
      await qc.invalidateQueries({ queryKey: ["reception"] });
      toast.success("已保存，下一条入站消息起生效");
    },
    onError: (e) => {
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      for (const [path, message] of Object.entries(fields ?? {})) form.setError(path as "brandVoice", { message });
      toast.error(errorText(e));
    },
  });

  const reset = useMutation({
    mutationFn: (stage: PromptStageKey) => api.post<PromptStageState>(`/api/v1/reception/prompts/${stage}/reset`),
    onSuccess: async (r, stage) => {
      form.resetField(`stages.${stage}`, { defaultValue: r.text });
      setResetStage(null);
      await qc.invalidateQueries({ queryKey: ["reception"] });
      toast.success(`${STAGE_LABEL[stage]}提示词已恢复默认，下一条入站消息起生效`);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const customCount = PROMPT_STAGE_KEYS.filter((s) => !prompts.stages[s].isDefault).length;
  const facts = `品牌语气${prompts.brandVoice ? "已填" : "未填"} · 阶段提示词 3 段（${customCount ? `${customCount} 段已自定义` : "都是内置默认"}）+ 未确认 1 段（固定） · 护栏锁定`;

  return (
    <ReceptionFrame facts={facts} dirty={isDirty}>
      <PageActions>
        <Button type="submit" form={FORM_ID} disabled={!isDirty || save.isPending}>
          {save.isPending ? <Spinner /> : <CheckIcon />}
          保存
        </Button>
      </PageActions>
      {/* lg 起两栏：左边按顺序是要编辑的内容和护栏，右边是写提示词时对照的参考，跟着滚动停在顶部；窄屏参考排在阶段提示词之后 */}
      <form
        id={FORM_ID}
        noValidate
        onSubmit={form.handleSubmit(
          (v) => save.mutate(v),
          // 没显示出来的那一段有错时切过去，错误提示不会留在看不见的地方
          (errors) => {
            const bad = PROMPT_STAGE_KEYS.find((s) => errors.stages?.[s]);
            if (bad && !errors.brandVoice) setShownStage(bad);
          },
        )}
        className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
        <Panel className="lg:col-start-1">
          <Controller
            name="brandVoice"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid} className={MEASURE}>
                <div className="mb-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <h2>
                      <FieldLabel htmlFor="rcp-voice" className="text-lg font-semibold">
                        品牌语气
                      </FieldLabel>
                    </h2>
                    <UnsavedMark show={Boolean(dirtyFields.brandVoice)} className="ml-auto text-foreground" />
                  </div>
                  <p className="mt-0.5 text-xs text-balance text-muted-foreground">所有店铺共用，只调整语气；回复语言跟随买家</p>
                </div>
                <Textarea {...field} id="rcp-voice" rows={3} placeholder="例如：亲切、简洁、专业；先确认买家的问题，再给步骤；不用表情符号。" aria-invalid={fieldState.invalid} className="scroll-y max-h-60" />
                <div className="flex justify-end">
                  <Counter control={form.control} name="brandVoice" max={BRAND_VOICE_MAX_LENGTH} />
                </div>
                {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
              </Field>
            )}
          />
        </Panel>

        <Panel className="lg:col-start-1">
          <PanelHeader title="按买家阶段的提示词" description="AI 先判断会话阶段，再用对应提示词出稿；保存保留最近 10 个版本" />
          {/* 四段一次只显示一段，用分段控件切换；改过还没保存的段在名称后带一个点。没显示的段仍留在表单里，保存时一起提交 */}
          <div className={cn("flex flex-col gap-4", MEASURE)}>
            <ToggleGroup type="single" variant="segment" size="sm" value={shownStage} onValueChange={(v) => v && setShownStage(v as typeof shownStage)} aria-label="买家阶段" className="self-start max-md:w-full">
              {PROMPT_STAGE_KEYS.map((stage) => (
                <ToggleGroupItem key={stage} value={stage} className="px-3 max-md:min-h-11 max-md:flex-1">
                  {STAGE_LABEL[stage]}
                  {dirtyFields.stages?.[stage] && <span className="size-1.5 rounded-full bg-(--semantic-color-text-link)" role="img" aria-label="有未保存的修改" />}
                </ToggleGroupItem>
              ))}
              <ToggleGroupItem value="unknown" className="px-3 max-md:min-h-11 max-md:flex-1">
                未确认
              </ToggleGroupItem>
            </ToggleGroup>
            {PROMPT_STAGE_KEYS.map((stage) => {
              const state = prompts.stages[stage];
              const savedAt = state.versions[0]?.savedAt;
              return (
                <Controller
                  key={stage}
                  name={`stages.${stage}`}
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid} hidden={shownStage !== stage}>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <FieldLabel htmlFor={`rcp-stage-${stage}`} className="sr-only">
                          {STAGE_LABEL[stage]}提示词
                        </FieldLabel>
                        <span className="text-xs text-muted-foreground tabular-nums">{state.isDefault ? "内置默认" : `已自定义${savedAt ? ` · ${inTz(savedAt, timezone)} 保存` : ""}`}</span>
                        <UnsavedMark show={Boolean(dirtyFields.stages?.[stage])} className="ml-auto text-foreground" />
                      </div>
                      <Textarea {...field} id={`rcp-stage-${stage}`} rows={10} aria-invalid={fieldState.invalid} className="scroll-y max-h-[32rem] min-h-48" />
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-11" disabled={state.isDefault || reset.isPending} onClick={() => setResetStage(stage)}>
                          <RotateCcwIcon />
                          恢复默认
                        </Button>
                        <HistoryButton stage={stage} count={state.versions.length} />
                        <span className="ml-auto">
                          <Counter control={form.control} name={`stages.${stage}`} max={PROMPT_MAX_LENGTH} />
                        </span>
                      </div>
                      {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
                    </Field>
                  )}
                />
              );
            })}
            <div className="flex flex-col gap-2" hidden={shownStage !== "unknown"}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <LockIcon className="size-3.5" />
                  固定正文 · 不可编辑
                </span>
              </div>
              <FixedText text={prompts.unknownStageText} />
              <p className="text-xs text-balance text-muted-foreground">订单接口失败、关键词也判断不了阶段时使用；不套用会断言订单状态的阶段模板。</p>
            </div>
          </div>
        </Panel>

        <Panel className="lg:sticky lg:top-0 lg:col-start-2 lg:row-span-3 lg:row-start-1">
          <PanelHeader title="变量" description="写在阶段提示词里，出稿时按会话所在店铺替换" />
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 text-sm">
            {PROMPT_VARIABLES.map((v) => (
              <div key={v} className="contents">
                <dt>
                  <code className="-ms-1.5 rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs">{v}</code>
                </dt>
                <dd>{VARIABLE_HELP[v]}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-5 border-t border-border pt-5">
            <PanelHeader title="阶段判定" description="AI 从上到下依次判断会话在哪个阶段" />
            <ol role="list" className="flex flex-col gap-2 text-sm">
              {STAGE_RULES.map((rule, i) => (
                <li key={rule} className="flex items-start gap-2.5">
                  <span aria-hidden className="min-w-4 shrink-0 text-muted-foreground tabular-nums">
                    {i + 1}.
                  </span>
                  <span className="min-w-0">{rule}</span>
                </li>
              ))}
            </ol>
          </div>
        </Panel>

        <Panel className="lg:col-start-1">
          <PanelHeader title="护栏（不可编辑）" description="拼在每段提示词末尾，由服务端强制" />
          <FixedText text={prompts.guardrails} className={MEASURE} />
        </Panel>
      </form>

      <Panel className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-4">
        <p className="text-sm">快捷回复在知识库里维护。</p>
        <Button asChild variant="outline" size="sm" className="pointer-coarse:min-h-11">
          <Link href="/knowledge?tab=quick">
            去知识库
            <ArrowRightIcon />
          </Link>
        </Button>
      </Panel>

      <HistoryDialog
        prompts={prompts}
        timezone={timezone}
        onUse={(stage, text) => {
          form.setValue(`stages.${stage}`, text, { shouldDirty: true, shouldValidate: true });
          setShownStage(stage);
          toast.success(`已放回${STAGE_LABEL[stage]}编辑框，点「保存」后生效`);
        }}
      />
      <ConfirmDialog
        open={resetStage !== null}
        onOpenChange={(o) => !o && setResetStage(null)}
        title={resetStage ? `${STAGE_LABEL[resetStage]}提示词恢复为内置默认？` : ""}
        desc="正文换回内置默认，立即生效；已保存过的版本保留在历史版本里，之后可以放回。编辑框里未保存的修改会丢掉。"
        confirmText="恢复默认"
        pending={reset.isPending}
        onConfirm={() => resetStage && reset.mutate(resetStage)}
      />
    </ReceptionFrame>
  );
}

// 历史版本对话框：?dialog=prompt-history&stage=<阶段>，刷新与分享链接时回到同一段
function useHistoryParam() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const stage = PROMPT_STAGE_KEYS.find((s) => s === params.get("stage")) ?? "presale";
  const go = (mutate: (p: URLSearchParams) => void, mode: "push" | "replace") => {
    const next = new URLSearchParams(params.toString());
    mutate(next);
    const qs = next.toString();
    router[mode](qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  return {
    open: params.get("dialog") === "prompt-history",
    stage,
    openFor: (s: PromptStageKey) =>
      go((p) => {
        p.set("dialog", "prompt-history");
        p.set("stage", s);
      }, "push"),
    close: () =>
      go((p) => {
        p.delete("dialog");
        p.delete("stage");
      }, "replace"),
  };
}

function HistoryButton({ stage, count }: { stage: PromptStageKey; count: number }) {
  const { openFor } = useHistoryParam();
  if (count === 0) return <span className="text-xs text-muted-foreground">还没有保存过的版本</span>;
  return (
    <Button type="button" variant="ghost" size="sm" className="tabular-nums pointer-coarse:min-h-11" onClick={() => openFor(stage)}>
      <HistoryIcon />
      历史版本 {count}
    </Button>
  );
}

function HistoryDialog({ prompts, timezone, onUse }: { prompts: ReceptionSettings["prompts"]; timezone: string; onUse: (stage: PromptStageKey, text: string) => void }) {
  const { open, close, stage } = useHistoryParam();
  const state = prompts.stages[stage];
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      {/* 弹窗自身不滚动，只有版本列表滚动；标题留在原位 */}
      <DialogContent className="flex flex-col overflow-clip sm:max-w-2xl">
        <DialogHeader className="pr-8">
          <DialogTitle>{STAGE_LABEL[stage]}提示词 · 历史版本</DialogTitle>
          <DialogDescription>最近保存过的 {state.versions.length} 个版本，新的在前；放回编辑框后点「保存」才生效。</DialogDescription>
        </DialogHeader>
        {/* -mx-1 px-1：给按钮的焦点环留位置，不被滚动区裁掉 */}
        <ol role="list" className="scroll-y -mx-1 flex min-h-0 flex-1 flex-col px-1">
          {state.versions.map((v, i) => (
            <li key={v.savedAt + i} className="border-t border-border pb-4 first:border-0 last:pb-0">
              {/* 一个版本最长 6,000 字：滚动正文时保存时间和「放回编辑框」停在列表顶部 */}
              <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-popover py-2">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium tabular-nums">
                  {inTz(v.savedAt, timezone, "yyyy-MM-dd HH:mm")}
                  {!state.isDefault && i === 0 && <span className={MODULE_TAG}>当前生效</span>}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="pointer-coarse:min-h-11"
                  onClick={() => {
                    onUse(stage, v.text);
                    close();
                  }}
                >
                  放回编辑框
                </Button>
              </div>
              <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{v.text}</p>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}

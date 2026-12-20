"use client";

// 写卡表单的字段（标题、调用条件、步骤与分支及每步问答与话术、沟通提示、产品、阶段、站点）：
// 写卡弹窗（API-KB-030、API-KB-032）与学习任务审核（API-KB-040、API-KB-041）共用；校验只用 card-form 的 cardFormSchema。
// 标签不在表单里编辑，已有标签保存时原样带上。挪动或删掉步骤时，分支里的「跳到第几步」跟着改，跳到被删那步的清空并标红要重选。
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { Controller, useFieldArray, useFormState, useWatch, type Control, type UseFormReturn } from "react-hook-form";
import {
  BRANCH_ACTION_LABEL,
  BRANCH_ACTIONS,
  CARD_BRANCHES_MAX,
  CARD_CONDITIONS_MAX,
  CARD_QA_MAX,
  CARD_SCRIPT_MAX,
  CARD_SCRIPT_VARS,
  CARD_STEPS_MAX,
  CARD_TIPS_MAX,
  CARD_TITLE_MAX,
  CONDITION_MODE_LABEL,
  CONDITION_MODES,
  type BranchAction,
  type CardScript,
} from "@/contracts/cards";
import { TRANSLATE_TARGETS } from "@/contracts/conversations";
import { charCount } from "@/contracts/reception";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { emptyBranch, emptyStep, gotoFixes, movedNo, removedNo, type CardFormValues, type CardStepValues } from "@/lib/card-form";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../../wb/wb-shared";
import { QaPicker } from "./cards-ui";
import { MarketsPicker } from "./knowledge-ui";
import { ProductPicker, STAGE_OPTIONS, stageText, useProducts } from "./qa-ui";

export function CardFields({ form }: { form: UseFormReturn<CardFormValues> }) {
  const products = useProducts();
  const conditions = useFieldArray({ control: form.control, name: "conditions" });
  const steps = useFieldArray({ control: form.control, name: "steps" });
  const errors = form.formState.errors;
  // 步骤挪位或删掉：先把分支里的跳步编号换成新的，再整个数组一次写回（分步 setValue 会被字段数组的更新盖掉）；跳到被删那步的清空并标红
  const applySteps = (next: CardStepValues[], renumber: (n: number) => number | undefined) => {
    const fixes = gotoFixes(next, renumber);
    steps.replace(next.map((s, i) => ({ ...s, branches: s.branches.map((b, j) => { const f = fixes.find((x) => x.step === i && x.branch === j); return f ? { ...b, goto: f.goto } : b; }) })));
    for (const f of fixes) if (f.lost) form.setError(`steps.${f.step}.branches.${f.branch}.goto`, { message: "跳到的那一步删掉了，请重选" });
  };
  return (
      <FieldGroup>
        <Controller
          name="title"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <div className="flex items-end justify-between gap-3">
                <FieldLabel htmlFor="card-title">标题</FieldLabel>
                <span className={cn("text-xs tabular-nums", charCount(field.value) > CARD_TITLE_MAX ? "text-destructive" : "text-muted-foreground")}>
                  {charCount(field.value)} / {CARD_TITLE_MAX}
                </span>
              </div>
              <Input {...field} id="card-title" placeholder="例如 摄像头接上电脑后识别不到：帮买家恢复使用，不行就换货" aria-invalid={fieldState.invalid} />
              {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <FieldDescription>一句话写清这张卡处理什么情况。</FieldDescription>}
            </Field>
          )}
        />

        <Field data-invalid={Boolean(errors.conditions?.message || errors.conditions?.root?.message) || undefined}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <FieldLabel htmlFor="card-c-0">调用条件</FieldLabel>
            <Controller
              name="conditionMode"
              control={form.control}
              render={({ field }) => (
                <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={field.value} onValueChange={(v) => v && field.onChange(v)} aria-label="调用条件怎么算成立">
                  {CONDITION_MODES.map((m) => (
                    <ToggleGroupItem key={m} value={m} className="px-3 whitespace-nowrap data-[state=on]:bg-accent data-[state=on]:font-semibold data-[state=on]:text-(--semantic-color-text-link)">
                      {CONDITION_MODE_LABEL[m]}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )}
            />
          </div>
          <ol className="flex flex-col gap-2">
            {conditions.fields.map((f, i) => (
              <Controller
                key={f.id}
                name={`conditions.${i}.value`}
                control={form.control}
                render={({ field, fieldState }) => (
                  <li className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <Input {...field} id={`card-c-${i}`} placeholder={i === 0 ? "例如 买家说设备已经接上电脑" : "另一条条件"} aria-invalid={fieldState.invalid} aria-label={`调用条件 ${i + 1}`} />
                      {conditions.fields.length > 1 && (
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`删除调用条件 ${i + 1}`} onClick={() => conditions.remove(i)}>
                          <XIcon />
                        </Button>
                      )}
                    </div>
                    {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
                  </li>
                )}
              />
            ))}
          </ol>
          {(errors.conditions?.message || errors.conditions?.root?.message) && <FieldError>{errors.conditions?.message ?? errors.conditions?.root?.message}</FieldError>}
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <FieldDescription className="min-w-0 flex-1 basis-56">AI 逐条判断这些条件对眼前的买家成不成立；标签相似不会触发这张卡。</FieldDescription>
            {conditions.fields.length < CARD_CONDITIONS_MAX && (
              <Button type="button" variant="ghost" size="sm" className="-mr-2 ml-auto shrink-0" onClick={() => conditions.append({ value: "" })}>
                <PlusIcon />
                加一条
              </Button>
            )}
          </div>
        </Field>

        <Field data-invalid={Boolean(errors.steps?.message || errors.steps?.root?.message) || undefined}>
          <div className="flex items-end justify-between gap-3">
            <FieldLabel htmlFor="card-s-0">处理步骤</FieldLabel>
            <span className="text-xs text-muted-foreground tabular-nums">
              {steps.fields.length} / {CARD_STEPS_MAX}
            </span>
          </div>
          <ol className="flex flex-col gap-3">
            {steps.fields.map((f, i) => (
              <StepEditor
                key={f.id}
                form={form}
                index={i}
                count={steps.fields.length}
                onMove={(to) => {
                  const next = form.getValues("steps").slice();
                  next.splice(to, 0, ...next.splice(i, 1));
                  applySteps(next, movedNo(i, to));
                }}
                onRemove={() => applySteps(form.getValues("steps").filter((_, k) => k !== i), removedNo(i))}
              />
            ))}
          </ol>
          {(errors.steps?.message || errors.steps?.root?.message) && <FieldError>{errors.steps?.message ?? errors.steps?.root?.message}</FieldError>}
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <FieldDescription className="min-w-0 flex-1 basis-56">AI 每次回复只推进一步，下一条消息从这一步接着走。挪动或删掉步骤时，分支里的「跳到第几步」会跟着改；跳到被删那步的要重选。</FieldDescription>
            {steps.fields.length < CARD_STEPS_MAX && (
              <Button type="button" variant="ghost" size="sm" className="-mr-2 ml-auto shrink-0" onClick={() => steps.append(emptyStep())}>
                <PlusIcon />
                加一步
              </Button>
            )}
          </div>
        </Field>

        <Controller
          name="tips"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <div className="flex items-end justify-between gap-3">
                <FieldLabel htmlFor="card-tips">沟通提示（选填）</FieldLabel>
                <span className={cn("text-xs tabular-nums", charCount(field.value) > CARD_TIPS_MAX ? "text-destructive" : "text-muted-foreground")}>
                  {charCount(field.value)} / {CARD_TIPS_MAX}
                </span>
              </div>
              <Textarea {...field} id="card-tips" rows={2} className="scroll-y max-h-40" placeholder="例如 每次只让买家做一步，做完再问结果" aria-invalid={fieldState.invalid} />
              {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
            </Field>
          )}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)]">
          <Controller
            name="productIds"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="card-products">产品</FieldLabel>
                <ProductPicker id="card-products" value={field.value} onChange={field.onChange} products={products.data?.items ?? []} invalid={fieldState.invalid} />
                {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <FieldDescription>不选 = 通用，所有产品都可能用上。</FieldDescription>}
              </Field>
            )}
          />
          <Controller
            name="stage"
            control={form.control}
            render={({ field }) => (
              <Field>
                <FieldLabel htmlFor="card-stage">服务阶段</FieldLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="card-stage" className="w-full">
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
      </FieldGroup>
  );
}

/** 一个步骤：正文、上下移动、删除，最多 3 个分支（条件 + 跳到第几步 / 结束 / 转人工 / 建工单）、挂的问答、各语言话术 */
function StepEditor({ form, index, count, onMove, onRemove }: { form: UseFormReturn<CardFormValues>; index: number; count: number; onMove: (to: number) => void; onRemove: () => void }) {
  const branches = useFieldArray({ control: form.control, name: `steps.${index}.branches` });
  const n = index + 1;
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-start gap-2">
        <span className="mt-1.5 w-6 shrink-0 text-sm font-semibold text-muted-foreground tabular-nums">{n}.</span>
        <Controller
          name={`steps.${index}.text`}
          control={form.control}
          render={({ field, fieldState }) => (
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Textarea {...field} id={`card-s-${index}`} rows={2} className="min-h-0" placeholder={index === 0 ? "例如 问清电脑系统和连接方式" : "这一步做什么"} aria-invalid={fieldState.invalid} aria-label={`第 ${n} 步`} />
              {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
            </div>
          )}
        />
        <div className="flex shrink-0 flex-col gap-0.5">
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`第 ${n} 步上移`} aria-disabled={index === 0 || undefined} onClick={() => index > 0 && onMove(index - 1)}>
            <ArrowUpIcon />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`第 ${n} 步下移`} aria-disabled={index === count - 1 || undefined} onClick={() => index < count - 1 && onMove(index + 1)}>
            <ArrowDownIcon />
          </Button>
        </div>
        {count > 1 && (
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`删除第 ${n} 步`} onClick={onRemove}>
            <Trash2Icon />
          </Button>
        )}
      </div>
      {branches.fields.length > 0 && (
        <ul className="flex flex-col gap-2 pl-8">
          {branches.fields.map((b, j) => (
            <BranchRow key={b.id} control={form.control} step={index} index={j} count={count} onRemove={() => branches.remove(j)} />
          ))}
        </ul>
      )}
      {branches.fields.length < CARD_BRANCHES_MAX && (
        <Button type="button" variant="ghost" size="sm" className="ml-6 self-start" onClick={() => branches.append(emptyBranch())}>
          <PlusIcon />
          加分支
        </Button>
      )}
      <StepQa control={form.control} index={index} />
      <StepScripts control={form.control} index={index} />
    </li>
  );
}

/** 这一步调取的问答：出稿推进到这一步时引用；整张卡合计（去重）最多 CARD_QA_MAX 条 */
function StepQa({ control, index }: { control: Control<CardFormValues>; index: number }) {
  const steps = useWatch({ control, name: "steps" });
  const others = new Set(steps.flatMap((st, i) => (i === index ? [] : st.qaIds)));
  return (
    <Controller
      name={`steps.${index}.qaIds`}
      control={control}
      render={({ field, fieldState }) => {
        const used = new Set([...others, ...field.value]).size;
        return (
          <Field data-invalid={fieldState.invalid} className="gap-1.5 pl-8">
            <FieldLabel htmlFor={`card-s-${index}-qa`} className="text-xs font-normal text-muted-foreground">
              这一步调取的问答（选填）
            </FieldLabel>
            <QaPicker id={`card-s-${index}-qa`} value={field.value} onChange={field.onChange} max={field.value.length + Math.max(0, CARD_QA_MAX - used)} />
            {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
          </Field>
        );
      }}
    />
  );
}

function BranchRow({ control, step, index, count, onRemove }: { control: Control<CardFormValues>; step: number; index: number; count: number; onRemove: () => void }) {
  const action = useWatch({ control, name: `steps.${step}.branches.${index}.action` });
  const label = `第 ${step + 1} 步的分支 ${index + 1}`;
  return (
    <li className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="shrink-0 text-sm text-muted-foreground">如果</span>
        <Controller
          name={`steps.${step}.branches.${index}.when`}
          control={control}
          render={({ field, fieldState }) => <Input {...field} className="h-8 min-w-40 flex-1" placeholder="买家说急用" aria-invalid={fieldState.invalid} aria-label={`${label}：条件`} />}
        />
        <Controller
          name={`steps.${step}.branches.${index}.action`}
          control={control}
          render={({ field }) => (
            <Select value={field.value} onValueChange={(v) => field.onChange(v as BranchAction)}>
              <SelectTrigger size="sm" className="w-32" aria-label={`${label}：怎么办`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BRANCH_ACTIONS.map((a) => (
                  <SelectItem key={a} value={a}>
                    {BRANCH_ACTION_LABEL[a]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {action === "goto" && (
          <Controller
            name={`steps.${step}.branches.${index}.goto`}
            control={control}
            render={({ field, fieldState }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger size="sm" className="w-24" aria-label={`${label}：跳到第几步`} aria-invalid={fieldState.invalid || undefined}>
                  <SelectValue placeholder="选步骤" />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: count }, (_, k) => k + 1)
                    .filter((k) => k !== step + 1)
                    .map((k) => (
                      <SelectItem key={k} value={String(k)}>
                        第 {k} 步
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
          />
        )}
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`删除${label}`} onClick={onRemove}>
          <XIcon />
        </Button>
      </div>
      <BranchError control={control} step={step} index={index} />
    </li>
  );
}

function BranchError({ control, step, index }: { control: Control<CardFormValues>; step: number; index: number }) {
  const { errors } = useFormState({ control, name: `steps.${step}.branches.${index}` });
  const e = errors.steps?.[step]?.branches?.[index];
  const msg = e?.when?.message ?? e?.goto?.message ?? e?.message;
  return msg ? <FieldError>{msg}</FieldError> : null;
}

/** 这一步的话术：每种语言一条（选填），发给买家的原话；中文释义保存后由 AI 补 */
function StepScripts({ control, index }: { control: Control<CardFormValues>; index: number }) {
  const scripts = useFieldArray({ control, name: `steps.${index}.scripts` });
  const used = useWatch({ control, name: `steps.${index}.scripts` }).map((x) => x.lang);
  const free = TRANSLATE_TARGETS.filter((l) => !used.includes(l));
  const n = index + 1;
  return (
    <div className="flex flex-col gap-2 pl-8">
      {scripts.fields.map((f, k) => (
        <Controller
          key={f.id}
          name={`steps.${index}.scripts.${k}.text`}
          control={control}
          render={({ field, fieldState }) => (
            <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-start gap-2">
              <span className="pt-2 text-sm">{LANG_LABEL[f.lang]}</span>
              <div className="flex min-w-0 flex-col gap-1">
                <Textarea
                  {...field}
                  lang={f.lang}
                  rows={2}
                  className="min-h-0"
                  placeholder={`发给买家的原话，可以用 ${CARD_SCRIPT_VARS.join(" ")}`}
                  aria-invalid={fieldState.invalid}
                  aria-label={`第 ${n} 步的${LANG_LABEL[f.lang]}话术`}
                />
                <div className="flex items-start justify-between gap-2">
                  {fieldState.error ? <FieldError>{fieldState.error.message}</FieldError> : <span />}
                  <span className={cn("shrink-0 text-xs tabular-nums", charCount(field.value) > CARD_SCRIPT_MAX ? "text-destructive" : "text-muted-foreground")}>
                    {charCount(field.value)} / {CARD_SCRIPT_MAX}
                  </span>
                </div>
              </div>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`删除第 ${n} 步的${LANG_LABEL[f.lang]}话术`} onClick={() => scripts.remove(k)}>
                <XIcon />
              </Button>
            </div>
          )}
        />
      ))}
      {free.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Select value="" onValueChange={(v) => scripts.append({ lang: v as CardScript["lang"], text: "" })}>
            <SelectTrigger size="sm" className="w-40" aria-label={`给第 ${n} 步加一种语言的话术`}>
              <SelectValue placeholder="加话术（选填）" />
            </SelectTrigger>
            <SelectContent>
              {free.map((l) => (
                <SelectItem key={l} value={l}>
                  {LANG_LABEL[l]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {scripts.fields.length > 0 && <span className="text-xs text-muted-foreground">中文释义保存后由 AI 补上。</span>}
        </div>
      )}
    </div>
  );
}

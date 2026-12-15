"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquareTextIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Controller, useFieldArray, useForm, useWatch, type Control } from "react-hook-form";
import { toast } from "sonner";
import {
  QUICK_REPLY_STAGES,
  QUICK_REPLY_TEXT_MAX,
  charCount,
  quickReplyBody,
  type QuickReply,
  type QuickReplyBody,
  type QuickReplyLang,
  type QuickReplyList,
  type QuickReplyStage,
} from "@/contracts/reception";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState, ErrorState, LoadingRows, Panel, PanelHeader } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { keepFocus } from "@/components/ui/overlay-lifecycle";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { cn } from "@/lib/utils";
import { STAGE_LABEL } from "@/server/ai/prompts";
import { LANG_LABEL } from "../../wb/wb-shared";
import { LangVersionTabs } from "../lang-versions";

const QR_STAGE_LABEL: Record<QuickReplyStage, string> = { presale: STAGE_LABEL.presale, insale: STAGE_LABEL.insale, aftersale: STAGE_LABEL.aftersale, any: "通用" };
const DIALOG = "quick-reply";

/** 接待模块色的小标签：阶段、当前生效、步骤号 */
export const MODULE_TAG = "inline-block rounded-sm bg-(--semantic-color-dashboard-cyan-soft) px-1.5 text-xs leading-5 font-medium whitespace-nowrap text-(--semantic-color-dashboard-cyan-text)";
/** 触屏上图标按钮的命中区补到 44px（A11Y-009） */
const TOUCH_ICON = "pointer-coarse:min-h-11 pointer-coarse:min-w-11";

/**
 * 编辑弹窗的外框。顶边锚定：页签条以上的内容高度不变，切换语言版本时弹窗只向下伸缩，页签条留在原位。
 * 顶距随视口高度放宽（高出 42rem 的部分取三分之一），矮屏贴到安全区；内容放不下时只有正文区滚动，标题和按钮不动。
 */
const DIALOG_FRAME =
  "top-(--qr-top) flex max-h-[calc(100dvh_-_var(--qr-top)_-_max(1rem,env(safe-area-inset-bottom)))] translate-y-0 flex-col gap-0 overflow-clip p-0 [--qr-top:max(1rem,env(safe-area-inset-top),(100dvh_-_42rem)_/_3)] sm:max-w-xl";
/** 各语言版本的输入框同高，内容多了在框内滚动：高度跟着内容变的话，切页签时弹窗会伸缩 */
const TEXT_BOX = "scroll-y field-sizing-fixed h-36 resize-none";
/**
 * 页签内容区的最小高度 = 输入框 9rem + 间距 0.5rem + 说明行，切页签时按钮栏和可滚动的高度不变。
 * 说明行按语言版本页最挤的情况留：「删除这个版本」占掉右侧后，说明在 360px 以下折 4 行、640px 以下折 3 行，再宽是按钮自身的高度。
 */
const TAB_PANEL =
  "**:data-[slot=tabs-content]:min-h-[13.5rem] max-[22.5rem]:**:data-[slot=tabs-content]:min-h-[14.75rem] sm:**:data-[slot=tabs-content]:min-h-[11.5rem]";

// 新增：?dialog=quick-reply；编辑：?dialog=quick-reply&reply=<id>
function useReplyDialog() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const go = (mutate: (p: URLSearchParams) => void, mode: "push" | "replace") => {
    const next = new URLSearchParams(params.toString());
    mutate(next);
    const qs = next.toString();
    router[mode](qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  return {
    open: params.get("dialog") === DIALOG,
    replyId: params.get("reply"),
    openFor: (id?: string) =>
      go((p) => {
        p.set("dialog", DIALOG);
        if (id) p.set("reply", id);
        else p.delete("reply");
      }, "push"),
    close: () =>
      go((p) => {
        p.delete("dialog");
        p.delete("reply");
      }, "replace"),
  };
}

/** readOnly：没有 reception.manage 的成员只看列表和全文，不出新增、编辑、删除 */
export function QuickRepliesPanel({ readOnly = false }: { readOnly?: boolean }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["quick-replies"], queryFn: () => api.get<QuickReplyList>("/api/v1/quick-replies") });
  const dialog = useReplyDialog();
  const [deleting, setDeleting] = useState<QuickReply | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/v1/quick-replies/${id}`),
    onSuccess: () => {
      toast.success(`已删除快捷回复「${deleting?.title}」`);
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ["quick-replies"] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 404) qc.invalidateQueries({ queryKey: ["quick-replies"] });
      toast.error(errorText(e));
    },
  });
  const items = list.data?.items ?? [];

  const dialogOpen = !readOnly && dialog.open;
  // 关闭时地址里的 reply 已经删掉：标题、分支和表单按本次打开的那一条渲染，表单的 key 在关闭时不变。
  // session 在每次打开、以及打开着换了对象时加一：退场还没结束就重开，拿到的也是一张新表单
  const [shown, setShown] = useState({ open: dialogOpen, replyId: dialog.replyId, session: 0 });
  if (dialogOpen !== shown.open || (dialogOpen && dialog.replyId !== shown.replyId))
    setShown({ open: dialogOpen, replyId: dialogOpen ? dialog.replyId : shown.replyId, session: shown.session + (dialogOpen ? 1 : 0) });
  const editing = items.find((r) => r.id === shown.replyId);

  return (
    <Panel>
      <PanelHeader title="快捷回复" description={readOnly ? "在工作台的快捷回复弹层里按阶段点选，内容插入输入框，不会直接发送；由管理员维护" : "客服在工作台的快捷回复弹层里按阶段点选，内容插入输入框，不会直接发送"}>
        {!readOnly && (
          <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={() => dialog.openFor()}>
            <PlusIcon />
            新增快捷回复
          </Button>
        )}
      </PanelHeader>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={3} />
      ) : items.length === 0 ? (
        <EmptyState icon={MessageSquareTextIcon} title="还没有快捷回复" description={readOnly ? "管理员添加后会列在这里，工作台的快捷回复弹层里也能点选。" : "按售前、售中、售后或通用分组添加常用回复，客服在工作台点一下就插入输入框。"} />
      ) : (
        // 按面板自身的宽度切换：够宽是表格；不到 42rem 每条一块，第一行标题、阶段和操作，第二行内容
        <div className="@container">
          <Table aria-label="快捷回复" className="@max-2xl:block">
            <TableHeader className="@max-2xl:hidden">
              <TableRow>
                <TableHead scope="col" className="w-56 pl-0">
                  标题
                </TableHead>
                <TableHead scope="col" className="w-20">
                  阶段
                </TableHead>
                <TableHead scope="col" className={cn(readOnly && "pr-0")}>
                  内容
                </TableHead>
                {!readOnly && (
                  <TableHead scope="col" className="w-20 pr-0">
                    <span className="sr-only">操作</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody className="@max-2xl:block">
              {items.map((r) => (
                <TableRow
                  key={r.id}
                  className={cn("@max-2xl:grid @max-2xl:items-center @max-2xl:gap-x-3 @max-2xl:gap-y-1.5 @max-2xl:py-3", readOnly ? "@max-2xl:grid-cols-[minmax(0,1fr)_auto]" : "@max-2xl:grid-cols-[minmax(0,1fr)_auto_auto]")}
                >
                  <TableCell className={cn("max-w-56 pl-0 whitespace-normal [overflow-wrap:anywhere] @max-2xl:max-w-none @max-2xl:p-0", readOnly && "align-top")}>
                    <span className="font-medium">{r.title}</span>
                    {r.variants.length > 0 && <span className="mt-0.5 block text-xs text-muted-foreground">另有{r.variants.map((v) => LANG_LABEL[v.lang]).join("、")}版</span>}
                  </TableCell>
                  <TableCell className={cn("@max-2xl:p-0", readOnly && "align-top")}>
                    <span className={MODULE_TAG}>{QR_STAGE_LABEL[r.stage]}</span>
                  </TableCell>
                  <TableCell className={cn("max-w-0 @max-2xl:col-span-full @max-2xl:row-start-2 @max-2xl:max-w-none @max-2xl:p-0", readOnly && "pr-0 align-top")}>
                    <p className={cn("[overflow-wrap:anywhere]", readOnly ? "whitespace-pre-wrap" : "line-clamp-2 whitespace-normal")}>{r.text}</p>
                  </TableCell>
                  {!readOnly && (
                    <TableCell className="pr-0 @max-2xl:col-start-3 @max-2xl:row-start-1 @max-2xl:p-0">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon-sm" className={TOUCH_ICON} aria-label={`编辑「${r.title}」`} onClick={() => dialog.openFor(r.id)}>
                          <PencilIcon />
                        </Button>
                        <Button variant="ghost" size="icon-sm" className={TOUCH_ICON} aria-label={`删除「${r.title}」`} onClick={() => setDeleting(r)}>
                          <Trash2Icon />
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={(o) => !o && dialog.close()}>
        <DialogContent className={DIALOG_FRAME}>
          <DialogHeader className="gap-1 pt-4 pr-12 pb-3 pl-4">
            <DialogTitle>{shown.replyId ? "编辑快捷回复" : "新增快捷回复"}</DialogTitle>
            <DialogDescription>客服点选后内容插入输入框，可再修改后发送。</DialogDescription>
          </DialogHeader>
          {shown.replyId && !list.data ? (
            <div className="px-4 pb-4">
              <LoadingRows rows={3} />
            </div>
          ) : shown.replyId && !editing ? (
            <p className="px-4 pb-4 text-sm">这条快捷回复不存在或已删除。</p>
          ) : (
            <ReplyForm key={shown.session} reply={editing} close={dialog.close} />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`删除快捷回复「${deleting?.title ?? ""}」？`}
        desc="客服的快捷回复弹层里不再出现这条，删除后不能恢复。"
        confirmText="删除"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </Panel>
  );
}

/** 当前页签的字数；自己订阅输入值，打字时不带着整张表单重渲染 */
function TextCounter({ control, tab }: { control: Control<QuickReplyBody>; tab: string }) {
  const [text, variants] = useWatch({ control, name: ["text", "variants"] });
  const n = charCount((tab === "default" ? text : variants?.find((v) => v.lang === tab)?.text) ?? "");
  return (
    <span className={cn("text-xs tabular-nums", n > QUICK_REPLY_TEXT_MAX ? "text-destructive" : "text-muted-foreground")}>
      {n.toLocaleString("en-US")} / {QUICK_REPLY_TEXT_MAX.toLocaleString("en-US")}
    </span>
  );
}

// 每次打开都是一张新表单（key 带打开序号）。默认值只在挂载时读：保存后列表重新取数，退场中的表单不会被新数据改写
function ReplyForm({ reply, close }: { reply?: QuickReply; close: () => void }) {
  const qc = useQueryClient();
  const [key, setKey] = useState(newKey);
  const form = useForm<QuickReplyBody>({
    resolver: zodResolver(quickReplyBody),
    mode: "onTouched",
    defaultValues: reply ? { title: reply.title, stage: reply.stage, text: reply.text, variants: reply.variants } : { title: "", stage: "any", text: "", variants: [] },
  });
  const variants = useFieldArray({ control: form.control, name: "variants" });
  // 当前编辑的版本：default 或语言代码
  const [tab, setTab] = useState<string>("default");
  const errors = form.formState.errors;
  const tabError = (t: string) => (t === "default" ? !!errors.text : !!errors.variants?.[variants.fields.findIndex((f) => f.lang === t)]?.text);

  const save = useMutation({
    mutationFn: (v: QuickReplyBody) => (reply ? api.patch<QuickReply>(`/api/v1/quick-replies/${reply.id}`, v) : api.post<QuickReply>("/api/v1/quick-replies", v, key)),
    onSuccess: (r) => {
      toast.success(reply ? `已保存「${r.title}」` : `已新增「${r.title}」`);
      // 先把保存结果写进列表缓存：重新取数回来之前就重开这一条，表单拿到的也是刚保存的内容
      if (reply) qc.setQueryData<QuickReplyList>(["quick-replies"], (old) => old && { ...old, items: old.items.map((x) => (x.id === r.id ? r : x)) });
      qc.invalidateQueries({ queryKey: ["quick-replies"] });
      close();
    },
    onError: (e) => {
      const fields = e instanceof ApiError ? (e.problem.extra?.fields as Record<string, string> | undefined) : undefined;
      for (const [path, message] of Object.entries(fields ?? {})) form.setError(path as keyof QuickReplyBody, { message });
      toast.error(errorText(e));
      setKey(newKey());
    },
  });

  // 校验没过：切到第一个出错的版本，免得错误藏在没打开的页签里
  const onInvalid = (errs: typeof errors) => {
    if (errs.text) return setTab("default");
    const i = Array.isArray(errs.variants) ? errs.variants.findIndex((v) => v?.text) : -1;
    if (i >= 0) setTab(variants.fields[i].lang);
  };

  const addLang = (lang: QuickReplyLang) => {
    variants.append({ lang, text: "" });
    setTab(lang);
  };
  const removeLang = (lang: QuickReplyLang) => {
    variants.remove(variants.fields.findIndex((f) => f.lang === lang));
    setTab("default");
  };

  return (
    <form noValidate onSubmit={form.handleSubmit((v) => save.mutate(v), onInvalid)} className="flex min-h-0 flex-1 flex-col">
      {/* pt-1 给第一行输入框的焦点环留位置，不被滚动区裁掉 */}
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-4 [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin]">
        <FieldGroup className="gap-4">
          {/* 标题和阶段并排：阶段只有两个字，窄屏也放得下，省出的高度留给回复内容 */}
          <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3 sm:grid-cols-[minmax(0,1fr)_10rem] sm:gap-4">
            <Controller
              name="title"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="qr-title">标题</FieldLabel>
                  <Input {...field} id="qr-title" placeholder="例如 发货时间" aria-invalid={fieldState.invalid} />
                  {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
                </Field>
              )}
            />
            <Controller
              name="stage"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="qr-stage">阶段</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="qr-stage" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {QUICK_REPLY_STAGES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {QR_STAGE_LABEL[s]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
            />
          </div>
          <Field className={TAB_PANEL}>
            <div className="flex items-baseline justify-between gap-3">
              <FieldLabel htmlFor={tab === "default" ? "qr-text" : `qr-text-${tab}`}>回复内容</FieldLabel>
              <TextCounter control={form.control} tab={tab} />
            </div>
            <LangVersionTabs
              tab={tab}
              onTabChange={setTab}
              langs={variants.fields.map((f) => f.lang)}
              onAdd={addLang}
              onRemove={removeLang}
              hasError={tabError}
              defaultContent={
                <>
                  <Controller
                    name="text"
                    control={form.control}
                    render={({ field, fieldState }) => (
                      <>
                        <Textarea {...field} id="qr-text" placeholder="例如：订单会在 1–2 个工作日内发出。" aria-invalid={fieldState.invalid} className={TEXT_BOX} />
                        {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
                      </>
                    )}
                  />
                  <FieldDescription>会话的发送目标语言没有对应版本时插入默认版本，发送前照常翻译。</FieldDescription>
                </>
              }
              renderVariant={(lang, i) => (
                <Controller
                  name={`variants.${i}.text`}
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <>
                      <Textarea {...field} id={`qr-text-${lang}`} placeholder={`${LANG_LABEL[lang]}的回复内容`} aria-invalid={fieldState.invalid} className={TEXT_BOX} />
                      {fieldState.error && <FieldError>{fieldState.error.message}</FieldError>}
                    </>
                  )}
                />
              )}
              variantNote={(lang) => `会话的发送目标语言是${LANG_LABEL[lang]}时插入这一版，发送时不再翻译。`}
            />
            {errors.variants?.root?.message && <FieldError>{errors.variants.root.message}</FieldError>}
          </Field>
        </FieldGroup>
      </div>
      {/* 窄屏两个按钮并排等宽，省一行高度；sm 起靠右、按内容宽 */}
      <DialogFooter className="mx-0 mb-0 flex-row p-3 sm:p-4">
        <Button type="button" variant="outline" className="flex-1 pointer-coarse:min-h-11 sm:flex-none" onMouseDown={keepFocus} onClick={close}>
          取消
        </Button>
        <Button type="submit" className="flex-1 pointer-coarse:min-h-11 sm:flex-none" disabled={save.isPending}>
          {save.isPending && <Spinner />}
          保存
        </Button>
      </DialogFooter>
    </form>
  );
}

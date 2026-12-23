"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Controller, useFieldArray, useForm, useWatch, type Control, type Resolver } from "react-hook-form";
import { toast } from "sonner";
import { QUICK_REPLY_IDLE_WEEKS, QUICK_REPLY_TEAM_SOFT_LIMIT } from "@/contracts/kb-policy";
import {
  QUICK_REPLY_SCOPE_LABEL,
  QUICK_REPLY_STAGES,
  QUICK_REPLY_TEXT_MAX,
  charCount,
  quickReplyBody,
  quickReplyPatch,
  type QuickReply,
  type QuickReplyBody,
  type QuickReplyLang,
  type QuickReplyList,
  type QuickReplyScope,
  type QuickReplyStage,
} from "@/contracts/reception";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { TagList } from "@/components/common/overflow-list";
import { ErrorState, LoadingRows, Panel, PanelHeader } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { keepFocus } from "@/components/ui/overlay-lifecycle";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/hooks/use-me";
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

/** 本人能加哪些范围（RULE-KB-012）：都能加给自己；能看全部会话的人还能加给全组；管理员能加给全商户 */
type Who = "admin" | "group" | "self";
const whoOf = (permissions: readonly string[]): Who => (permissions.includes("reception.manage") ? "admin" : permissions.includes("wb.team") ? "group" : "self");
function scopesFor(who: Who): QuickReplyScope[] {
  // 「组」按加的人的负责店铺划分，管理员没有负责店铺，不给选全组
  return who === "admin" ? ["merchant", "personal"] : who === "group" ? ["team", "personal"] : ["personal"];
}
const SCOPE_HINT: Record<QuickReplyScope, string> = {
  personal: "只有你自己在工作台里能选到。",
  team: "和你负责店铺有交集的成员都能用。",
  merchant: "商户里所有客服都能用。",
};
const SECTIONS: QuickReplyScope[] = ["merchant", "team", "personal"];

/** 知识库「快捷回复」页签（REQ-KB-019）：按范围分三段；全部成员都能手写，改、删只限自己加的（管理员全部） */
export function QuickRepliesPanel() {
  const qc = useQueryClient();
  const me = useMe();
  const who = whoOf(me.data?.active.permissions ?? []);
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

  const dialogOpen = dialog.open && Boolean(me.data);
  // 关闭时地址里的 reply 已经删掉：标题、分支和表单按本次打开的那一条渲染，表单的 key 在关闭时不变。
  // session 在每次打开、以及打开着换了对象时加一：退场还没结束就重开，拿到的也是一张新表单
  const [shown, setShown] = useState({ open: dialogOpen, replyId: dialog.replyId, session: 0 });
  if (dialogOpen !== shown.open || (dialogOpen && dialog.replyId !== shown.replyId))
    setShown({ open: dialogOpen, replyId: dialogOpen ? dialog.replyId : shown.replyId, session: shown.session + (dialogOpen ? 1 : 0) });
  const editing = items.find((r) => r.id === shown.replyId);

  return (
    <Panel>
      <PanelHeader hideTitle title="快捷回复" description="工作台输入框打「/」就能选" hint="先列全商户和全组的，再列你自己加的。点选后插入输入框，不会直接发送。">
        <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" disabled={!me.data} onClick={() => dialog.openFor()}>
          <PlusIcon />
          手写一条
        </Button>
      </PanelHeader>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data ? (
        <LoadingRows rows={3} />
      ) : (
        <div className="flex flex-col gap-6">
          {SECTIONS.map((scope) => (
            <ReplySection key={scope} scope={scope} who={who} rows={items.filter((r) => r.scope === scope)} onEdit={(r) => dialog.openFor(r.id)} onDelete={setDeleting} />
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={(o) => !o && dialog.close()}>
        <DialogContent className={DIALOG_FRAME}>
          <DialogHeader className="gap-1 pt-4 pr-12 pb-3 pl-4">
            <DialogTitle>{shown.replyId ? "编辑快捷回复" : "手写一条快捷回复"}</DialogTitle>
            <DialogDescription>{who === "self" ? "只有你自己能用。" : ""}客服点选后内容插入输入框，可再修改后发送。</DialogDescription>
          </DialogHeader>
          {shown.replyId && !list.data ? (
            <div className="px-4 pb-4">
              <LoadingRows rows={3} />
            </div>
          ) : shown.replyId && !editing?.canEdit ? (
            <p className="px-4 pb-4 text-sm">{editing ? "这条快捷回复不是你加的，不能修改。" : "这条快捷回复不存在或已删除。"}</p>
          ) : (
            <ReplyForm key={shown.session} reply={editing} scopes={scopesFor(who)} close={dialog.close} />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`删除快捷回复「${deleting?.title ?? ""}」？`}
        desc="工作台的快捷回复里不再出现这条，删除后不能恢复。"
        confirmText="删除"
        destructive
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </Panel>
  );
}

const SECTION_EMPTY: Record<QuickReplyScope, string> = {
  merchant: "管理员加的全商户快捷回复会列在这里，所有客服都能用。",
  team: "组长加的全组快捷回复会列在这里，组里的客服都能用。",
  personal: "在问答或经验卡的话术上加给自己，或者手写一条，只有你自己能用。",
};

function ReplySection({ scope, who, rows, onEdit, onDelete }: { scope: QuickReplyScope; who: Who; rows: QuickReply[]; onEdit: (r: QuickReply) => void; onDelete: (r: QuickReply) => void }) {
  const id = `qr-section-${scope}`;
  const title = scope === "merchant" ? "全商户" : scope === "team" ? "全组" : who === "admin" ? "成员自己用的" : "我自己的";
  const over = scope === "team" && rows.length > QUICK_REPLY_TEAM_SOFT_LIMIT;
  const editable = rows.some((r) => r.canEdit);
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id={id} className="text-sm font-semibold">
          {title} <span className="font-normal text-muted-foreground tabular-nums">{rows.length} 条</span>
        </h3>
        {scope === "team" && who === "group" && (
          <span className={cn("text-xs", over ? "text-(--console-text-warning)" : "text-muted-foreground")}>
            全组建议不超过 {QUICK_REPLY_TEAM_SOFT_LIMIT} 条{over && "，可以先取消近期没人用的"}
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{SECTION_EMPTY[scope]}</p>
      ) : (
        <div className="@container">
          <Table aria-labelledby={id}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="pl-0">
                  快捷回复
                </TableHead>
                <TableHead scope="col" className="hidden w-44 @3xl:table-cell">
                  出处
                </TableHead>
                <TableHead scope="col" className="hidden w-40 @3xl:table-cell">
                  语言
                </TableHead>
                <TableHead scope="col" numeric className="w-20">
                  本周用了
                </TableHead>
                <TableHead scope="col" className={cn("hidden w-32 @2xl:table-cell", !editable && "pr-0")}>
                  谁加的
                </TableHead>
                {editable && (
                  <TableHead scope="col" className="w-20 pr-0">
                    <span className="sr-only">操作</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <ReplyRow key={r.id} r={r} editable={editable} onEdit={() => onEdit(r)} onDelete={() => onDelete(r)} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

/** 出处：手写的写「手写」；来源被删了（label 为空）写明已删除 */
const sourceText = (r: QuickReply) => (r.source.kind === "own" ? "手写" : (r.source.label ?? "出处已删除"));
const langs = (r: QuickReply) => ["默认", ...r.variants.map((v) => LANG_LABEL[v.lang])];

function ReplyRow({ r, editable, onEdit, onDelete }: { r: QuickReply; editable: boolean; onEdit: () => void; onDelete: () => void }) {
  const owner = (
    <>
      <span className="[overflow-wrap:anywhere]">{r.ownerName ?? "—"}</span>
      <span className="block text-xs text-muted-foreground">{QUICK_REPLY_SCOPE_LABEL[r.scope]}</span>
    </>
  );
  return (
    <TableRow className="align-top">
      <TableCell className="pl-0 whitespace-normal">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium [overflow-wrap:anywhere]">{r.title}</span>
          <span className={MODULE_TAG}>{QR_STAGE_LABEL[r.stage]}</span>
        </span>
        <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{r.text || "（出处已没有内容，工作台里不再出现）"}</p>
        {/* 窄屏不留出处、语言、谁加的三列，写在标题下面 */}
        <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground @3xl:hidden">
          <span className="[overflow-wrap:anywhere]">{sourceText(r)}</span>
          <span>{langs(r).join("、")}</span>
          <span className="@2xl:hidden">
            {r.ownerName ?? "—"} 加的 · {QUICK_REPLY_SCOPE_LABEL[r.scope]}
          </span>
        </p>
        {r.idle && <p className="mt-1 text-xs text-(--console-text-warning)">近 {QUICK_REPLY_IDLE_WEEKS} 周没人用，可以取消</p>}
      </TableCell>
      <TableCell className="hidden text-sm whitespace-normal [overflow-wrap:anywhere] @3xl:table-cell">{sourceText(r)}</TableCell>
      <TableCell className="hidden text-sm whitespace-normal @3xl:table-cell">
        <TagList items={langs(r)} max={3} className="flex-nowrap" />
      </TableCell>
      <TableCell numeric>{r.weekUses}</TableCell>
      <TableCell className={cn("hidden text-sm whitespace-normal @2xl:table-cell", !editable && "pr-0")}>{owner}</TableCell>
      {editable && (
        <TableCell className="pr-0">
          {r.canEdit && (
            <div className="flex justify-end gap-1">
              <Button variant="ghost" size="icon-sm" className={TOUCH_ICON} aria-label={`编辑「${r.title}」`} onClick={onEdit}>
                <PencilIcon />
              </Button>
              <Button variant="ghost" size="icon-sm" className={TOUCH_ICON} aria-label={`删除「${r.title}」`} onClick={onDelete}>
                <Trash2Icon />
              </Button>
            </div>
          )}
        </TableCell>
      )}
    </TableRow>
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
function ReplyForm({ reply, scopes, close }: { reply?: QuickReply; scopes: QuickReplyScope[]; close: () => void }) {
  const qc = useQueryClient();
  const [key, setKey] = useState(newKey);
  // 从问答、经验卡加来的：内容跟着出处走，只能改标题、阶段和范围
  const linked = Boolean(reply && reply.source.kind !== "own");
  const form = useForm<QuickReplyBody>({
    resolver: (linked ? zodResolver(quickReplyPatch) : zodResolver(quickReplyBody)) as Resolver<QuickReplyBody>,
    mode: "onTouched",
    defaultValues: reply
      ? { title: reply.title, stage: reply.stage, scope: reply.scope, ...(linked ? {} : { text: reply.text, variants: reply.variants }) }
      : { title: "", stage: "any", text: "", variants: [], scope: scopes[0] },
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
          {scopes.length > 1 && (
            <Controller
              name="scope"
              control={form.control}
              render={({ field }) => (
                <Field>
                  <FieldLabel htmlFor="qr-scope">谁能用</FieldLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="qr-scope" className="w-full sm:w-48">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {/* 管理员改别人加的条目时，原范围不在自己能加的范围里也照样列出 */}
                      {[...new Set([...scopes, ...(reply ? [reply.scope] : [])])].map((s) => (
                        <SelectItem key={s} value={s}>
                          {QUICK_REPLY_SCOPE_LABEL[s]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>{SCOPE_HINT[field.value ?? scopes[0]]}</FieldDescription>
                </Field>
              )}
            />
          )}
          {linked && reply ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">回复内容</p>
              <p className="scroll-y max-h-36 rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{reply.text || "（出处已没有内容）"}</p>
              <FieldDescription>内容跟着出处走（{sourceText(reply)}），要改内容请改出处。</FieldDescription>
            </div>
          ) : (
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
          )}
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

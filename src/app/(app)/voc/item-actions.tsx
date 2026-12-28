"use client";

// 一件事的操作（voc2 方案 §7.5，API-VOC-032、033）：认领、转给别人、改团队与对接人、写备注、标已解决、不处理、重新打开。
// 一个主按钮按状态给（待认领 → 认领，处理中 → 标已解决，已解决 → 写备注，已复盘与不处理 → 重新打开），其余收进「更多」。
// 转交、改团队、标已解决、不处理要是负责人或管理员（item.can.edit）；写备注、重新打开，能看到这件事的组长和管理员都能做。
// 表单按契约 vocItemPatch、vocItemNote 校验，错误写在字段下面；状态被别人改了（409）时提示并按最新的重取。
import { useQueryClient } from "@tanstack/react-query";
import { BanIcon, CheckIcon, MessageSquarePlusIcon, RotateCcwIcon, UserCheckIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import type { z } from "zod";
import { MoreMenu, type MoreAction } from "@/components/common/more-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { VOC_TEAMS, VOC_TEAM_LABEL, type VocTeam } from "@/contracts/voc";
import { VOC_CONTACT_MAX, VOC_DISMISS_LABEL, VOC_DISMISS_REASONS, VOC_ITEM_NOTE_MAX, VOC_REVIEW, vocItemNote, vocItemPatch, type VocItem } from "@/contracts/voc-v2";
import { ApiError, errorText } from "@/lib/api";
import { ROLE_LABEL } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import type { VocCtx } from "./voc-ctx";
import { useAssignees, useItemAction, useItemNote } from "./voc-data";
import { todayIn } from "./voc-range";

type PatchBody = z.input<typeof vocItemPatch>;
type Errors = Record<string, string>;
const ANNOTATION_MAX = 30;

const MESSAGES: Errors = {
  assigneeId: "选一个人",
  contact: `对接人最多 ${VOC_CONTACT_MAX} 个字`,
  resolution: `写一下做了什么，1 至 ${VOC_ITEM_NOTE_MAX} 个字`,
  reason: "选一个理由",
  note: `说明最多 ${VOC_ITEM_NOTE_MAX} 个字`,
  "annotate.day": "选一个日期",
  "annotate.label": `标注名称填 1 至 ${ANNOTATION_MAX} 个字`,
  text: `备注填 1 至 ${VOC_ITEM_NOTE_MAX} 个字`,
};

/** 按契约校验一次改动；各动作的必填项在契约里是可选字段，这里按动作补上。返回「字段 → 提示」，没问题时是空对象 */
export function checkPatch(body: PatchBody): Errors {
  const errors: Errors = {};
  const r = vocItemPatch.safeParse(body);
  if (!r.success)
    for (const i of r.error.issues) {
      const k = i.path.join(".");
      errors[k] ??= MESSAGES[k] ?? i.message;
    }
  if (body.action === "assign" && !body.assigneeId) errors.assigneeId ??= MESSAGES.assigneeId;
  if (body.action === "resolve" && !body.resolution?.trim()) errors.resolution ??= MESSAGES.resolution;
  if (body.action === "dismiss" && !body.reason) errors.reason ??= MESSAGES.reason;
  if (body.action === "dismiss" && body.reason === "other" && !body.note?.trim()) errors.note ??= "选「其他」时写一句为什么";
  return errors;
}

/** 服务端按字段退回的错误（422 的 fields） */
const fieldErrors = (e: unknown): Errors | null => (e instanceof ApiError ? ((e.problem.extra?.fields as Errors | undefined) ?? null) : null);

/** 改事项：失败时提示；状态已被别人改掉（409）或事项不在了（404）时按最新的重取 */
function useAct() {
  const qc = useQueryClient();
  const act = useItemAction();
  const failed = (e: unknown) => {
    toast.error(errorText(e));
    if (e instanceof ApiError && (e.status === 409 || e.status === 404)) for (const k of ["items", "item", "brief"]) void qc.invalidateQueries({ queryKey: ["voc", k] });
  };
  return { act, failed };
}

/** 认领一件事：成功后提示「已认领，状态改成处理中。」 */
export function useClaim() {
  const { act, failed } = useAct();
  return {
    pending: act.isPending,
    claim: (item: VocItem) => {
      if (act.isPending) return;
      act.mutate({ id: item.id, action: "claim" }, { onSuccess: () => toast.success("已认领，状态改成处理中。"), onError: failed });
    },
  };
}

/** 认领：待认领的事项一步改成处理中，成功后提示「已认领，状态改成处理中。」；不能认领时不渲染 */
export function ClaimButton({ item, size, variant, className }: { item: VocItem; size?: "sm" | "default"; variant?: "secondary"; className?: string }) {
  const { claim, pending } = useClaim();
  if (!item.can.claim || item.status !== "new") return null;
  return (
    <Button
      size={size}
      variant={variant}
      className={cn("pointer-coarse:min-h-11", className)}
      aria-disabled={pending || undefined}
      aria-label={`认领「${item.title}」`}
      onClick={(e) => {
        e.stopPropagation();
        claim(item);
      }}
    >
      {pending ? <Spinner /> : <UserCheckIcon />}
      认领
    </Button>
  );
}

type Mode = "assign" | "edit" | "note" | "resolve" | "dismiss";

/** 一件事能做的全部操作：认领、转给别人、改团队与对接人、写备注、标已解决、不处理、重新打开（按状态和权限给） */
export function ItemActions({ item, ctx, className }: { item: VocItem; ctx: VocCtx; className?: string }) {
  const [dialog, setDialog] = useState<{ mode: Mode; open: boolean; key: number } | null>(null);
  const { act, failed } = useAct();
  const show = (mode: Mode) => setDialog((d) => ({ mode, open: true, key: (d?.key ?? 0) + 1 }));
  const close = () => setDialog((d) => d && { ...d, open: false });
  const reopen = () => {
    if (act.isPending) return;
    act.mutate({ id: item.id, action: "reopen" }, { onSuccess: () => toast.success("已重新打开，状态改成处理中。"), onError: failed });
  };
  const open = item.status === "new" || item.status === "doing";
  const canEdit = item.can.edit;
  const primary: "claim" | "resolve" | "note" | "reopen" | null =
    item.status === "new" ? (item.can.claim ? "claim" : null) : item.status === "doing" ? (canEdit ? "resolve" : "note") : item.status === "resolved" ? "note" : "reopen";
  const more: MoreAction[] = [
    ...(open && canEdit ? [{ label: "转给别人", icon: UserPlusIcon, run: () => show("assign") }, { label: "改团队与对接人", icon: UsersIcon, run: () => show("edit") }] : []),
    ...(primary !== "note" ? [{ label: "写备注", icon: MessageSquarePlusIcon, run: () => show("note") }] : []),
    ...(item.status === "resolved" ? [{ label: "重新打开", icon: RotateCcwIcon, run: reopen }] : []),
    ...(open && canEdit ? [{ label: "不处理", icon: BanIcon, run: () => show("dismiss") }] : []),
  ];

  return (
    <div className={cn("flex flex-wrap items-center gap-item", className)}>
      {primary === "claim" && <ClaimButton item={item} size="sm" />}
      {primary === "resolve" && (
        <Button size="sm" onClick={() => show("resolve")}>
          <CheckIcon />
          标已解决
        </Button>
      )}
      {primary === "note" && (
        <Button size="sm" variant="outline" onClick={() => show("note")}>
          <MessageSquarePlusIcon />
          写备注
        </Button>
      )}
      {primary === "reopen" && (
        <Button size="sm" variant="outline" aria-disabled={act.isPending || undefined} onClick={reopen}>
          {act.isPending ? <Spinner /> : <RotateCcwIcon />}
          重新打开
        </Button>
      )}
      {more.length > 0 && <MoreMenu label={`「${item.title}」更多操作`} actions={more} variant="outline" />}
      {dialog && (
        <Dialog open={dialog.open} onOpenChange={(o) => !o && close()}>
          <DialogContent className="sm:max-w-md">
            {dialog.mode === "assign" && <AssignForm key={dialog.key} item={item} close={close} />}
            {dialog.mode === "edit" && <EditForm key={dialog.key} item={item} close={close} />}
            {dialog.mode === "note" && <NoteForm key={dialog.key} item={item} close={close} />}
            {dialog.mode === "resolve" && <ResolveForm key={dialog.key} item={item} tz={ctx.tz} close={close} />}
            {dialog.mode === "dismiss" && <DismissForm key={dialog.key} item={item} close={close} />}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

type FormProps = { item: VocItem; close: () => void };

/** 表单的外壳：标题、一句说明、字段、取消与提交；提交中按钮转圈且不重复提交 */
function FormShell({ title, description, submit, pending, onSubmit, close, children }: { title: string; description: React.ReactNode; submit: string; pending: boolean; onSubmit: () => void; close: () => void; children: React.ReactNode }) {
  const id = useId();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="text-pretty [overflow-wrap:anywhere]">{description}</DialogDescription>
      </DialogHeader>
      <form
        id={id}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!pending) onSubmit();
        }}
      >
        {children}
      </form>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" form={id} aria-disabled={pending || undefined}>
          {pending && <Spinner />}
          {submit}
        </Button>
      </DialogFooter>
    </>
  );
}

/** 提交一次改动：先按契约校验，过了再发；服务端按字段退回的错误写回字段下面 */
function usePatchForm(item: VocItem, close: () => void, done: string | ((body: PatchBody) => string)) {
  const { act, failed } = useAct();
  const [errors, setErrors] = useState<Errors>({});
  const submit = (body: PatchBody) => {
    const found = checkPatch(body);
    setErrors(found);
    if (Object.keys(found).length) return;
    act.mutate(
      { id: item.id, ...body },
      {
        onSuccess: () => {
          toast.success(typeof done === "string" ? done : done(body));
          close();
        },
        onError: (e) => {
          const fields = fieldErrors(e);
          if (fields) setErrors(fields);
          else failed(e);
        },
      },
    );
  };
  /** 改了某个字段：这个字段的旧提示先去掉 */
  const touch = (...keys: string[]) => setErrors((x) => (keys.some((k) => x[k]) ? Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k))) : x));
  return { errors, submit, touch, pending: act.isPending };
}

function AssignForm({ item, close }: FormProps) {
  const people = useAssignees();
  const [assigneeId, setAssigneeId] = useState("");
  const options = (people.data ?? []).filter((m) => m.membershipId !== item.assignee?.id);
  const f = usePatchForm(item, close, () => `已转给${options.find((m) => m.membershipId === assigneeId)?.name ?? "对方"}，对方会收到通知。`);
  const none = people.data && options.length === 0;
  return (
    <FormShell title="转给别人" description={`「${item.title}」${item.assignee ? `现在是${item.assignee.name}负责` : "还没人认领"}。转过去后对方会收到通知。`} submit="转交" pending={f.pending} onSubmit={() => f.submit({ action: "assign", assigneeId: assigneeId || undefined })} close={close}>
      <Field data-invalid={Boolean(f.errors.assigneeId) || undefined}>
        <FieldLabel htmlFor="voc-item-assignee">新负责人</FieldLabel>
        <Select
          value={assigneeId}
          onValueChange={(v) => {
            setAssigneeId(v);
            f.touch("assigneeId");
          }}
          disabled={!people.data || none}
        >
          <SelectTrigger id="voc-item-assignee" className="w-full" aria-invalid={Boolean(f.errors.assigneeId) || undefined} aria-describedby="voc-item-assignee-msg">
            <SelectValue placeholder={people.isError ? "成员没读到" : !people.data ? "正在读取成员…" : "选一位能看买家之声的人"} />
          </SelectTrigger>
          <SelectContent>
            {options.map((m) => (
              <SelectItem key={m.membershipId} value={m.membershipId}>
                {m.name}
                <span className="text-muted-foreground">{ROLE_LABEL[m.role]}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {f.errors.assigneeId ? (
          <FieldError id="voc-item-assignee-msg">{f.errors.assigneeId}</FieldError>
        ) : people.isError ? (
          <FieldError id="voc-item-assignee-msg">
            成员清单没读到。
            <button type="button" className="focus-ring rounded-sm underline underline-offset-4" onClick={() => people.refetch()}>
              再读一次
            </button>
          </FieldError>
        ) : (
          <FieldDescription id="voc-item-assignee-msg">{none ? "本商户没有别人能看买家之声。" : "只列能看买家之声的人。"}</FieldDescription>
        )}
      </Field>
    </FormShell>
  );
}

function EditForm({ item, close }: FormProps) {
  const [team, setTeam] = useState<VocTeam>(item.team);
  const [contact, setContact] = useState(item.contact ?? "");
  const f = usePatchForm(item, close, (b) => `已改成交给${VOC_TEAM_LABEL[b.team ?? item.team]}${b.contact ? `（${b.contact}）` : ""}`);
  return (
    <FormShell title="改团队与对接人" description="只改这一件事。这类问题以后默认交给谁，在「报告与分享」的「团队与对接人」里改。" submit="保存" pending={f.pending} onSubmit={() => f.submit({ action: "edit", team, contact: contact.trim() || null })} close={close}>
      <Field>
        <FieldLabel htmlFor="voc-item-team">交给哪个团队</FieldLabel>
        <Select value={team} onValueChange={(v) => setTeam(v as VocTeam)}>
          <SelectTrigger id="voc-item-team" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {VOC_TEAMS.map((t) => (
              <SelectItem key={t} value={t}>
                {VOC_TEAM_LABEL[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field data-invalid={Boolean(f.errors.contact) || undefined}>
        <FieldLabel htmlFor="voc-item-contact">对接人</FieldLabel>
        <Input
          id="voc-item-contact"
          value={contact}
          autoComplete="off"
          placeholder="例如：张工"
          aria-invalid={Boolean(f.errors.contact) || undefined}
          aria-describedby="voc-item-contact-msg"
          onChange={(e) => {
            setContact(e.target.value);
            f.touch("contact");
          }}
        />
        {f.errors.contact ? <FieldError id="voc-item-contact-msg">{f.errors.contact}</FieldError> : <FieldDescription id="voc-item-contact-msg">品牌方那边跟这件事的人，可以不填；最多 {VOC_CONTACT_MAX} 个字。</FieldDescription>}
      </Field>
    </FormShell>
  );
}

function NoteForm({ item, close }: FormProps) {
  const note = useItemNote();
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const submit = () => {
    const r = vocItemNote.safeParse({ text });
    setError(r.success ? undefined : MESSAGES.text);
    if (!r.success) return;
    note.mutate(
      { id: item.id, text: r.data.text },
      {
        onSuccess: () => {
          toast.success("备注已记进处理记录");
          close();
        },
        onError: (e) => {
          const fields = fieldErrors(e);
          if (fields?.text) setError(fields.text);
          else toast.error(errorText(e));
        },
      },
    );
  };
  return (
    <FormShell title="写备注" description={`记在「${item.title}」的处理记录里，本商户能看买家之声的成员都看得到。`} submit="记下" pending={note.isPending} onSubmit={submit} close={close}>
      <Field data-invalid={Boolean(error) || undefined}>
        <FieldLabel htmlFor="voc-item-note">备注</FieldLabel>
        <Textarea
          id="voc-item-note"
          value={text}
          rows={4}
          placeholder="例如：已经把 5 段原话发给张工，等他回复"
          aria-invalid={Boolean(error) || undefined}
          aria-describedby="voc-item-note-msg"
          onChange={(e) => {
            setText(e.target.value);
            if (error) setError(undefined);
          }}
        />
        {error ? <FieldError id="voc-item-note-msg">{error}</FieldError> : <Count id="voc-item-note-msg" value={text} />}
      </Field>
    </FormShell>
  );
}

function ResolveForm({ item, tz, close }: FormProps & { tz: string }) {
  const today = todayIn(tz);
  const [resolution, setResolution] = useState("");
  const [mark, setMark] = useState(false);
  const [day, setDay] = useState(today);
  const [label, setLabel] = useState("");
  // 突增和持续偏高的事项解决后还要回看；需求、功能、顾虑这类解决后直接是已复盘
  const reviewed = item.kind !== "spike" && item.kind !== "high";
  const f = usePatchForm(item, close, reviewed ? "已标为已解决。" : `已标为已解决，满 ${VOC_REVIEW.weeks} 个整周后自动回看有没有用。`);
  return (
    <FormShell
      title="标已解决"
      description={reviewed ? `写下为「${item.title}」做了什么，记进处理记录。` : `写下为「${item.title}」做了什么。满 ${VOC_REVIEW.weeks} 个整周后会自动回看这类问题有没有回到平时水平。`}
      submit="标已解决"
      pending={f.pending}
      onSubmit={() => f.submit({ action: "resolve", resolution: resolution.trim() || undefined, ...(mark ? { annotate: { day, label } } : {}) })}
      close={close}
    >
      <Field data-invalid={Boolean(f.errors.resolution) || undefined}>
        <FieldLabel htmlFor="voc-item-resolution">做了什么</FieldLabel>
        <Textarea
          id="voc-item-resolution"
          value={resolution}
          rows={3}
          required
          placeholder="例如「12-18 推了固件 1.2.4」"
          aria-invalid={Boolean(f.errors.resolution) || undefined}
          aria-describedby="voc-item-resolution-msg"
          onChange={(e) => {
            setResolution(e.target.value);
            f.touch("resolution");
          }}
        />
        {f.errors.resolution ? <FieldError id="voc-item-resolution-msg">{f.errors.resolution}</FieldError> : <Count id="voc-item-resolution-msg" value={resolution} prefix="必填，" />}
      </Field>
      <Field orientation="horizontal">
        <Checkbox
          id="voc-item-mark"
          checked={mark}
          onCheckedChange={(v) => {
            setMark(v === true);
            // 标注名称先带上「做了什么」的开头，省得再打一遍
            if (v === true && !label.trim()) setLabel(Array.from(resolution.trim()).slice(0, ANNOTATION_MAX).join(""));
          }}
        />
        <FieldLabel htmlFor="voc-item-mark" className="font-normal">
          在趋势图上标一下这一天
        </FieldLabel>
      </Field>
      {mark && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <Field data-invalid={Boolean(f.errors["annotate.day"]) || undefined}>
            <FieldLabel htmlFor="voc-item-mark-day">哪一天</FieldLabel>
            <Input
              id="voc-item-mark-day"
              type="date"
              value={day}
              max={today}
              aria-invalid={Boolean(f.errors["annotate.day"]) || undefined}
              aria-describedby={f.errors["annotate.day"] ? "voc-item-mark-day-msg" : undefined}
              onChange={(e) => {
                setDay(e.target.value);
                f.touch("annotate.day");
              }}
            />
            {f.errors["annotate.day"] && <FieldError id="voc-item-mark-day-msg">{f.errors["annotate.day"]}</FieldError>}
          </Field>
          <Field data-invalid={Boolean(f.errors["annotate.label"]) || undefined}>
            <FieldLabel htmlFor="voc-item-mark-label">图上显示的名称</FieldLabel>
            <Input
              id="voc-item-mark-label"
              value={label}
              autoComplete="off"
              placeholder="例如：固件 1.2.4"
              aria-invalid={Boolean(f.errors["annotate.label"]) || undefined}
              aria-describedby="voc-item-mark-label-msg"
              onChange={(e) => {
                setLabel(e.target.value);
                f.touch("annotate.label");
              }}
            />
            {f.errors["annotate.label"] ? <FieldError id="voc-item-mark-label-msg">{f.errors["annotate.label"]}</FieldError> : <FieldDescription id="voc-item-mark-label-msg">最多 {ANNOTATION_MAX} 个字，趋势图在这一周画一条竖虚线。</FieldDescription>}
          </Field>
        </div>
      )}
    </FormShell>
  );
}

function DismissForm({ item, close }: FormProps) {
  const [reason, setReason] = useState<(typeof VOC_DISMISS_REASONS)[number] | "">("");
  const [note, setNote] = useState("");
  const f = usePatchForm(item, close, "已标为不处理。之后要处理可以重新打开。");
  return (
    <FormShell title="不处理" description={`「${item.title}」不再出现在未关闭的事项里；同一个问题以后再次突增会新建一件。`} submit="不处理" pending={f.pending} onSubmit={() => f.submit({ action: "dismiss", reason: reason || undefined, note: note.trim() || undefined })} close={close}>
      <Field data-invalid={Boolean(f.errors.reason) || undefined}>
        <FieldTitle id="voc-item-reason-label">为什么不处理</FieldTitle>
        <RadioGroup
          value={reason}
          aria-labelledby="voc-item-reason-label"
          aria-describedby={f.errors.reason ? "voc-item-reason-msg" : undefined}
          onValueChange={(v) => {
            setReason(v as (typeof VOC_DISMISS_REASONS)[number]);
            f.touch("reason", "note");
          }}
          className="gap-1"
        >
          {VOC_DISMISS_REASONS.map((r) => (
            <label key={r} className="state-layer -mx-2 flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm">
              <RadioGroupItem value={r} />
              {VOC_DISMISS_LABEL[r]}
            </label>
          ))}
        </RadioGroup>
        {f.errors.reason && <FieldError id="voc-item-reason-msg">{f.errors.reason}</FieldError>}
      </Field>
      <Field data-invalid={Boolean(f.errors.note) || undefined}>
        <FieldLabel htmlFor="voc-item-dismiss-note">说明{reason === "other" ? "" : "（可以不填）"}</FieldLabel>
        <Textarea
          id="voc-item-dismiss-note"
          value={note}
          rows={2}
          required={reason === "other"}
          aria-invalid={Boolean(f.errors.note) || undefined}
          aria-describedby="voc-item-dismiss-note-msg"
          onChange={(e) => {
            setNote(e.target.value);
            f.touch("note");
          }}
        />
        {f.errors.note ? <FieldError id="voc-item-dismiss-note-msg">{f.errors.note}</FieldError> : <Count id="voc-item-dismiss-note-msg" value={note} />}
      </Field>
    </FormShell>
  );
}

/** 字数：「必填，已填 12 / 500 个字」 */
function Count({ id, value, prefix = "" }: { id: string; value: string; prefix?: string }) {
  return (
    <FieldDescription id={id} className="tabular-nums">
      {prefix}已填 {value.trim().length} / {VOC_ITEM_NOTE_MAX} 个字
    </FieldDescription>
  );
}

"use client";

// 提交来的修改（API-KB-065，REQ-KB-022）：「待审核 › 提交来的修改」审别人交的，「我提交的」看自己交的结果与退回原因
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, InboxIcon, UndoIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { KB_NOTE_MAX, type KbChangeList, type KbChangeView, type KbOp, type KbReviewBody } from "@/contracts/kb-check";
import { charCount } from "@/contracts/reception";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PersonAvatar } from "@/components/common/person-avatar";
import { EmptyState, ErrorState, LoadingRows, Panel, SkeletonFade } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/hooks/use-me";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useUrlParams } from "../knowledge-ui";
import { ChangedLines } from "./lines";
import { changesKey, CopyLink, HIT, loc, NOTE, Reach, refreshKb, useKbScope, useReveal, useUndo } from "./shared";

export function useChanges(box: "review" | "mine") {
  return useQuery({ queryKey: [...changesKey, box], queryFn: () => api.get<KbChangeList>(`/api/v1/knowledge/check/changes?box=${box}`) });
}

function useReview() {
  const qc = useQueryClient();
  const undo = useUndo();
  return useMutation({
    mutationFn: ({ c, body }: { c: KbChangeView; body: Omit<KbReviewBody, "version"> }) => api.patch<{ change: KbChangeView; op: KbOp | null }>(`/api/v1/knowledge/check/changes/${c.id}`, { ...body, version: c.version }),
    onSuccess: (r, { body }) => {
      const op = r.op;
      toast.success({ pass: "已通过，马上生效", return: "已退回，提交人会收到通知", withdraw: "已撤回" }[body.action], op ? { action: { label: "撤销", onClick: () => undo.mutate(op.id) } } : undefined);
      void refreshKb(qc);
    },
    onError: (e) => {
      toast.error(errorText(e));
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) void refreshKb(qc);
    },
  });
}

const STATUS = { open: ["等人审", "warning"], passed: ["已通过", "success"], returned: ["已退回", "neutral"], withdrawn: ["已撤回", "neutral"] } as const;

export function ModsLane() {
  const { params } = useUrlParams();
  const list = useChanges("review");
  const mine = useChanges("mine");
  const item = params.get("item");
  useReveal(item, !!list.data);
  const [returning, setReturning] = useState<KbChangeView | null>(null);
  const [confirming, setConfirming] = useState<KbChangeView | null>(null);
  const [why, setWhy] = useState("");
  const act = useReview();
  // 确认时列表可能已经刷新：用最新的那份核对
  const stale = confirming && (list.data?.items.find((x) => x.id === confirming.id) ?? confirming);
  const pass = (c: KbChangeView, confirmed?: boolean) => {
    if (act.isPending) return;
    if (c.stale && !confirmed) return setConfirming(c);
    act.mutate({ c, body: { action: "pass", versions: c.versions, ...(confirmed ? { confirmed: true } : {}) } }, { onSuccess: () => setConfirming(null) });
  };
  const tooLong = charCount(why.trim()) > KB_NOTE_MAX;
  const items = list.data?.items ?? [];
  return (
    <>
      <Panel className="max-md:p-4">
        <h2 className="type-section-title">提交来的修改</h2>
        <p className={cn(NOTE, "max-w-prose")}>没有权限直接改的同事提交来的。通过后马上生效；退回要写原因，提交人看得到。</p>
        {list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data ? (
          <SkeletonFade>
            <LoadingRows rows={3} />
          </SkeletonFade>
        ) : (
          <>
            {item && !items.some((x) => x.id === item) && !mine.data?.items.some((x) => x.id === item) && <p className="mt-3 rounded-md bg-muted px-3 py-2 text-sm">链接指到的那条已经处理过，或者不归你审。</p>}
            {items.length === 0 ? (
              <EmptyState icon={InboxIcon} title="没有等着审的提交" />
            ) : (
              <ul className="mt-3 border-t border-line">
                {items.map((c) => (
                  <ChangeRow key={c.id} c={c} hit={c.id === item} busy={act.isPending && act.variables?.c.id === c.id} onPass={() => pass(c)} onReturn={() => (setWhy(""), setReturning(c))} />
                ))}
              </ul>
            )}
          </>
        )}
      </Panel>
      <MyChanges />
      <ConfirmDialog
        open={!!returning}
        onOpenChange={(o) => !o && setReturning(null)}
        title="退回这条修改？"
        desc="现在的内容不变。提交人会看到你写的原因，可以改了再提交。"
        confirmText="退回"
        confirmDisabled={!why.trim() || tooLong}
        pending={act.isPending}
        onConfirm={() => returning && act.mutate({ c: returning, body: { action: "return", reason: why.trim() } }, { onSettled: () => setReturning(null) })}
      >
        <Field data-invalid={tooLong || undefined}>
          <FieldLabel htmlFor="kb-return-why">退回原因</FieldLabel>
          <Textarea id="kb-return-why" rows={3} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="哪里要改，改成什么样能通过" aria-invalid={tooLong || undefined} />
          {tooLong && <FieldError>原因最多 {KB_NOTE_MAX} 个字</FieldError>}
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={!!confirming}
        onOpenChange={(o) => !o && setConfirming(null)}
        title="提交之后，原内容又改过"
        confirmText="看过了，仍然通过"
        confirmDisabled={!!stale?.gone}
        pending={act.isPending}
        desc={
          stale && (
            <div className="grid gap-3 text-left text-foreground">
              {stale.gone ? (
                <p>{stale.gone}</p>
              ) : stale.lines.some((l) => l.changed) ? (
                <>
                  <p>下面几项别人也改过，通过会用提交来的内容换掉现在的：</p>
                  {stale.lines
                    .filter((l) => l.changed)
                    .map((l) => (
                      <ChangedLines key={l.label} {...l} />
                    ))}
                </>
              ) : (
                <p>别人改的是其他几项，那些会保留；这次只改提交里列出的内容。</p>
              )}
            </div>
          )
        }
        onConfirm={() => stale && pass(stale, true)}
      />
    </>
  );
}

function ChangeRow({ c, hit, busy, onPass, onReturn }: { c: KbChangeView; hit: boolean; busy: boolean; onPass: () => void; onReturn: () => void }) {
  const scope = useKbScope();
  const tz = useMe().data?.active.timezone ?? "Asia/Shanghai";
  return (
    <li data-loc={c.id} tabIndex={-1} className={cn("grid min-w-0 gap-3 border-b border-line py-4 outline-none last:border-0", hit && cn(HIT, "-mx-2 rounded-sm px-2"))}>
      <div className="flex items-start gap-3">
        <PersonAvatar name={c.byName ?? "?"} />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">
            {c.link ? (
              <Link href={c.link} className="focus-ring rounded-sm underline-offset-4 hover:underline">
                {c.title}
              </Link>
            ) : (
              c.title
            )}
          </h3>
          <p className={cn(NOTE, "tabular-nums")}>
            {c.byName ?? "（已离开）"} 提交 · {inTz(c.at, tz)}
          </p>
        </div>
        <CopyLink to={loc.mods(c.id)} what="这条提交" />
      </div>
      {c.lines.map((l) => (
        <ChangedLines key={l.label} {...l} />
      ))}
      {c.note && (
        <p className="text-sm [overflow-wrap:anywhere]">
          <span className="text-muted-foreground">提交理由：</span>
          {c.note}
        </p>
      )}
      {c.gone && <p className="rounded-md bg-muted px-3 py-2 text-sm">{c.gone}</p>}
      {c.stale && <p className="rounded-md bg-(--semantic-color-feedback-warning)/10 px-3 py-2 text-sm">提交之后，原内容又改过。通过前会让你再核对一次。</p>}
      {!c.gone && <Reach markets={c.t === "distinct" ? [] : (c.markets ?? ["ALL"])} scope={scope.data} after />}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="pointer-coarse:h-11" disabled={!!c.gone} aria-disabled={busy || undefined} onClick={() => !busy && onPass()}>
          {busy ? <Spinner /> : <CheckIcon />}
          通过
        </Button>
        <Button size="sm" variant="outline" className="pointer-coarse:h-11" aria-disabled={busy || undefined} onClick={() => !busy && onReturn()}>
          <UndoIcon />
          退回
        </Button>
      </div>
    </li>
  );
}

/** 我提交的：等审的能撤回，退回的看得到原因。没提交过就不占地方；通知链接 ?mine=<id> 指到某一条 */
export function MyChanges() {
  const { params } = useUrlParams();
  const list = useChanges("mine");
  const tz = useMe().data?.active.timezone ?? "Asia/Shanghai";
  const act = useReview();
  const item = params.get("mine");
  useReveal(item, !!list.data);
  const items = list.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <Panel className="max-md:p-4">
      <h2 className="type-section-title">
        我提交的 <span className="font-normal text-muted-foreground tabular-nums">{items.length}</span>
      </h2>
      <p className={NOTE}>还在等审的，和近 30 天处理过的。</p>
      <ul className="scroll-y mt-1 max-h-[27rem]">
        {items.map((c) => {
          const [text, tone] = STATUS[c.status];
          const busy = act.isPending && act.variables?.c.id === c.id;
          return (
            <li key={c.id} data-loc={c.id} tabIndex={-1} className={cn("grid gap-1 border-b border-line py-2.5 text-sm outline-none last:border-0", c.id === item && "rounded-sm bg-(--nav-soft) px-2")}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
                  {c.title}
                  <span className={cn(NOTE, "block tabular-nums")}>{inTz(c.at, tz)} 提交</span>
                </span>
                <Badge size="md" tone={tone}>
                  {text}
                </Badge>
                {c.status === "open" && (
                  <Button variant="ghost" size="sm" className="pointer-coarse:h-11" aria-disabled={busy || undefined} onClick={() => !busy && act.mutate({ c, body: { action: "withdraw" } })}>
                    {busy && <Spinner />}
                    撤回
                  </Button>
                )}
              </div>
              {c.status === "returned" && c.reason && <p className="[overflow-wrap:anywhere]">退回原因：{c.reason}</p>}
              <details>
                <summary className="focus-ring inline-block cursor-pointer rounded-sm py-0.5 text-xs/5 text-(--semantic-color-text-link) pointer-coarse:py-2">看改了什么</summary>
                <div className="mt-1 grid gap-3">
                  {c.lines.length ? c.lines.map((l) => <ChangedLines key={l.label} {...l} />) : <p className="text-muted-foreground">和现在的内容一样。</p>}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

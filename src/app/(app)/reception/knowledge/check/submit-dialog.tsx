"use client";

// 没有权限直接改时，把这一步交给有权限的人（API-KB-064，REQ-KB-022）：通过前现在的内容照常使用
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SendIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { KB_NOTE_MAX, type KbChange, type KbVersions } from "@/contracts/kb-check";
import type { KnowledgeMarket } from "@/contracts/knowledge";
import { charCount } from "@/contracts/reception";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { Reach, refreshKb, useKbScope } from "./shared";

/** markets：影响哪些国家，空 = 只动检查页的提示；detail：改了什么 */
export type Ask = { change: KbChange; versions: KbVersions; title: string; markets: KnowledgeMarket[]; detail?: React.ReactNode };

export function SubmitDialog({ ask, onClose, onSubmitted }: { ask: Ask | null; onClose: () => void; onSubmitted?: () => void }) {
  // 关闭动画期间还显示刚才那条
  const [last, setLast] = useState(ask);
  if (ask && ask !== last) setLast(ask);
  return (
    <Dialog open={!!ask} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        {last && (
          <SubmitForm
            key={JSON.stringify(last.change)}
            ask={last}
            onClose={onClose}
            onSubmitted={() => {
              onClose();
              onSubmitted?.();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SubmitForm({ ask, onClose, onSubmitted }: { ask: Ask; onClose: () => void; onSubmitted: () => void }) {
  const qc = useQueryClient();
  const scope = useKbScope();
  const [note, setNote] = useState("");
  const [key] = useState(newKey);
  const tooLong = charCount(note.trim()) > KB_NOTE_MAX;
  const shared = ask.markets.length === 0 || ask.markets.includes("ALL");
  const send = useMutation({
    mutationFn: () => api.post<{ id: string }>("/api/v1/knowledge/check/changes", { change: ask.change, versions: ask.versions, ...(note.trim() ? { note: note.trim() } : {}) }, key),
    onSuccess: () => {
      toast.success("已提交，等有权限的人审", { description: "通过或退回时你会收到通知。" });
      void refreshKb(qc);
      onSubmitted();
    },
    onError: (e) => {
      toast.error(errorText(e));
      if (e instanceof ApiError && e.status === 409) {
        void refreshKb(qc);
        onClose();
      }
    },
  });
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        // 弹窗经 portal 挂在别的表单里时，提交事件会沿组件树冒上去
        e.stopPropagation();
        if (!send.isPending && !tooLong) send.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle>提交修改</DialogTitle>
        <DialogDescription>
          {shared ? "由管理员，或知识库权限是「能改共用内容」的人通过。" : "由管理员，或能改这些国家内容的人通过。"}通过前，现在的内容照常使用。
        </DialogDescription>
      </DialogHeader>
      <div className="grid min-w-0 gap-3">
        <h3 className="font-semibold [overflow-wrap:anywhere]">{ask.title}</h3>
        {ask.detail}
      </div>
      <Reach markets={ask.markets} scope={scope.data} after />
      <Field data-invalid={tooLong || undefined}>
        <FieldLabel htmlFor="kb-submit-note">为什么要改（选填）</FieldLabel>
        <Textarea id="kb-submit-note" rows={2} className="min-h-0" value={note} onChange={(e) => setNote(e.target.value)} placeholder="比如买家怎么问的、现在的回复差在哪" aria-invalid={tooLong || undefined} />
        {tooLong && <FieldError>最多 {KB_NOTE_MAX} 个字</FieldError>}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="submit" aria-disabled={send.isPending || tooLong || undefined}>
          {send.isPending ? <Spinner /> : <SendIcon />}
          提交修改
        </Button>
      </DialogFooter>
    </form>
  );
}

"use client";

// 工作台「提交学习」（API-CONV-018、API-CONV-019）：勾选本会话的消息（最多 20 条，买家和客服的都可以），可附一句备注；
// 提交后由 AI 分析，新卡交提交人在知识库「待我确认」里确认，冲突、改已有卡等交组长。三种角色都能提交。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GraduationCapIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { LEARNING_MESSAGES_MAX, LEARNING_NOTE_MAX, LEARNING_RESULT_LABEL, LEARNING_STATUS_LABEL, type ConversationLearning, type LearningTaskResult } from "@/contracts/cards";
import { charCount } from "@/contracts/reception";
import { HintIcon } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText, newKey } from "@/lib/api";
import { cn } from "@/lib/utils";
import { PANE_MEASURE } from "./wb-shared";

export const conversationLearningKey = (id: string) => ["conversation-learning", id] as const;

/** 本会话被提交过学习的消息 → 最近一次提交的进度或结论（有结论写结论，没有写状态，如「待审核」「新建了经验卡」） */
export function useLearnedMessages(conversationId: string): ReadonlyMap<string, string> {
  const q = useQuery({ queryKey: conversationLearningKey(conversationId), queryFn: () => api.get<ConversationLearning>(`/api/v1/conversations/${conversationId}/learning`) });
  const marks = new Map<string, string>();
  // 接口按提交时间倒序：同一条消息被提交过多次时取最近一次
  for (const t of q.data?.items ?? []) for (const id of t.messageIds) if (!marks.has(id)) marks.set(id, t.result ? LEARNING_RESULT_LABEL[t.result] : LEARNING_STATUS_LABEL[t.status]);
  return marks;
}

/** 选择模式下替换输入框的底部条：已选数、备注、提交、取消 */
export function LearningBar({ conversationId, picked, onCancel, onDone }: { conversationId: string; picked: ReadonlySet<string>; onCancel: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [key] = useState(newKey);
  const n = charCount(note);
  const over = n > LEARNING_NOTE_MAX;
  const submit = useMutation({
    mutationFn: () => api.post<LearningTaskResult>(`/api/v1/conversations/${conversationId}/learning`, { messageIds: [...picked], ...(note.trim() ? { note: note.trim() } : {}) }, key),
    onSuccess: () => {
      toast.success("已提交学习", { description: "AI 分析完，新卡会交给你在知识库里确认；涉及已有卡的交组长。" });
      qc.invalidateQueries({ queryKey: conversationLearningKey(conversationId) });
      onDone();
    },
    onError: (e) => toast.error("没有提交成功", { description: errorText(e) }),
  });
  const blocked = picked.size === 0 || over || submit.isPending;
  return (
    <form
      noValidate
      aria-label="提交学习"
      data-guide-avoid
      className="shrink-0 border-t border-border bg-card py-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) submit.mutate();
      }}
    >
      {/* 内容和时间线、输入框同宽同边（PANE_MEASURE），宽屏上备注框不横贯整栏 */}
      <div className={PANE_MEASURE}>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-6">
          <span className="grid size-6 shrink-0 place-items-center rounded-sm bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)">
            <GraduationCapIcon className="size-3.5" aria-hidden />
          </span>
          <span className="font-medium">提交学习</span>
          <HintIcon label="提交学习说明">勾选能说明这次怎么处理的消息，买家和客服的都可以；AI 会连同前后几条对话一起分析。</HintIcon>
          <span role="status" className="text-xs text-muted-foreground tabular-nums">
            已选 {picked.size} / {LEARNING_MESSAGES_MAX} 条{picked.size >= LEARNING_MESSAGES_MAX ? "，已选满" : ""}
          </span>
        </p>
        <div className="mt-2 flex flex-wrap items-start gap-2">
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <label htmlFor="learning-note" className="sr-only">
              备注（选填）
            </label>
            <Input id="learning-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="备注（选填），例如 这次换货流程要记下来" aria-invalid={over || undefined} aria-describedby="learning-note-count" className="max-md:h-11" />
            <span id="learning-note-count" className={cn("text-xs tabular-nums", over ? "font-medium text-destructive" : "text-muted-foreground")}>
              {n} / {LEARNING_NOTE_MAX}
            </span>
          </div>
          {/* 窄屏两颗按钮换到备注框下面时靠右排，提交留在最右 */}
          <Button type="button" variant="outline" onClick={onCancel} className="ms-auto max-md:min-h-11">
            取消
          </Button>
          {/* aria-disabled：没选消息时仍能被读屏发现，按下后不失焦（A11Y-007、A11Y-013） */}
          <Button type="submit" aria-disabled={blocked || undefined} className="max-md:min-h-11">
            {submit.isPending && <Spinner />}
            提交
          </Button>
        </div>
      </div>
    </form>
  );
}

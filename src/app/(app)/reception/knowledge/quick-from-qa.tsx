"use client";

// 问答「加成快捷回复」（API-RCP-008，来源是这条问答，内容跟着问答走）：范围按角色由服务端定，员工自己的、组长全组、管理员全商户；已经加过时服务端 422
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageSquarePlusIcon } from "lucide-react";
import { toast } from "sonner";
import type { QaStage } from "@/contracts/knowledge";
import { QUICK_REPLY_SCOPE_LABEL, QUICK_REPLY_TITLE_MAX, type QuickReply } from "@/contracts/reception";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/api";

export function QuickFromQa({ qa }: { qa: { id: string; questions: string[]; stage: QaStage } }) {
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: () => api.post<QuickReply>("/api/v1/quick-replies", { title: Array.from(qa.questions[0] ?? "").slice(0, QUICK_REPLY_TITLE_MAX).join(""), stage: qa.stage, sourceQaId: qa.id }),
    onSuccess: (r) => {
      toast.success("已加成快捷回复", { description: `范围：${QUICK_REPLY_SCOPE_LABEL[r.scope]}；内容跟着这条问答走，工作台打「/」就能用。` });
      qc.invalidateQueries({ queryKey: ["quick-replies"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <Button type="button" variant="outline" size="sm" aria-disabled={add.isPending || undefined} onClick={() => !add.isPending && add.mutate()}>
      {add.isPending ? <Spinner /> : <MessageSquarePlusIcon />}
      加成快捷回复
    </Button>
  );
}

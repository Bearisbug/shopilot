"use client";

// 经验卡详情里流程图下面的文字版步骤（REQ-KB-011）：每一步的正文、分支去向、挂的问答、各语言话术与中文释义。
// 有话术的步骤能「加成快捷回复」（API-RCP-008，来源是这张卡的第 n 步；范围按角色由服务端定：员工自己的、组长全组、管理员全商户）。
// 管理视图（card-drawer）与员工只读视图（library-cards）共用
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageSquarePlusIcon } from "lucide-react";
import { toast } from "sonner";
import type { CardStep } from "@/contracts/cards";
import type { QaStage } from "@/contracts/knowledge";
import { QUICK_REPLY_SCOPE_LABEL, QUICK_REPLY_TITLE_MAX, type QuickReply } from "@/contracts/reception";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/api";
import { LANG_LABEL } from "../../wb/wb-shared";
import { branchText } from "./card-diff";
import type { FlowQa } from "./card-flow";

/** 快捷回复标题：卡标题 + 第 n 步，超长时截短卡标题 */
function quickTitle(title: string, n: number) {
  const suffix = ` 第 ${n} 步`;
  const chars = Array.from(title.trim());
  const room = QUICK_REPLY_TITLE_MAX - Array.from(suffix).length;
  return `${chars.length > room ? `${chars.slice(0, room - 1).join("")}…` : chars.join("")}${suffix}`;
}

export function CardSteps({
  card,
  qa,
  onOpenQa,
  readOnly,
}: {
  card: { id: string; title: string; stage: QaStage; steps: CardStep[] };
  qa: (id: string) => FlowQa | undefined;
  onOpenQa: (id: string) => void;
  /** 员工只读：底部提示去工作台提交学习 */
  readOnly?: boolean;
}) {
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: (n: number) => api.post<QuickReply>("/api/v1/quick-replies", { title: quickTitle(card.title, n), stage: card.stage, sourceCardId: card.id, sourceStep: n }),
    onSuccess: (r, n) => {
      toast.success(`第 ${n} 步的话术已加成快捷回复`, { description: `范围：${QUICK_REPLY_SCOPE_LABEL[r.scope]}；工作台打「/」就能用。` });
      qc.invalidateQueries({ queryKey: ["quick-replies"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <section aria-labelledby="card-steps-title" className="grid gap-3">
      <h3 id="card-steps-title" className="font-semibold">
        处理步骤
      </h3>
      <ol className="grid gap-4">
        {card.steps.map((s, i) => {
          const n = i + 1;
          const items = s.qaIds.map(qa).filter((q): q is FlowQa => Boolean(q));
          const scripts = s.scripts ?? [];
          return (
            <li key={i} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-2">
              <span className="grid size-6 place-items-center rounded-full bg-muted text-xs font-semibold tabular-nums">{n}</span>
              <div className="grid min-w-0 gap-1.5 pt-0.5">
                <p className="[overflow-wrap:anywhere]">{s.text}</p>
                {s.branches.map((b, j) => (
                  <p key={j} className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {branchText(b)}
                  </p>
                ))}
                {items.length > 0 && (
                  <p className="text-sm [overflow-wrap:anywhere]">
                    <span className="text-muted-foreground">挂的问答：</span>
                    {items.map((q, k) => (
                      <span key={q.id}>
                        {k > 0 && "、"}
                        <button type="button" onClick={() => onOpenQa(q.id)} className="focus-ring rounded-sm text-left text-(--semantic-color-text-link) underline-offset-4 hover:underline">
                          {q.question}
                        </button>
                      </span>
                    ))}
                  </p>
                )}
                {scripts.length > 0 && (
                  <div className="grid gap-2 rounded-(--semantic-radius-md) bg-(--semantic-color-surface-sunken) p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-muted-foreground tabular-nums">话术 {scripts.length} 条</span>
                      <Button type="button" variant="outline" size="sm" className="bg-(--semantic-color-surface-raised)" aria-disabled={add.isPending || undefined} onClick={() => !add.isPending && add.mutate(n)}>
                        {add.isPending && add.variables === n ? <Spinner /> : <MessageSquarePlusIcon />}
                        加成快捷回复
                      </Button>
                    </div>
                    <ul className="grid gap-2">
                      {scripts.map((x) => (
                        <li key={x.lang} className="grid gap-0.5 text-sm [overflow-wrap:anywhere]">
                          <p>
                            <span className="mr-2 text-xs text-muted-foreground">{LANG_LABEL[x.lang]}</span>
                            <span lang={x.lang}>{x.text}</span>
                          </p>
                          {x.lang !== "zh" && <p className="text-xs text-muted-foreground">{x.zh ? `中文释义：${x.zh}` : "中文释义稍后补上"}</p>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {readOnly && <p className="text-sm text-muted-foreground">觉得这张卡不对？在工作台会话里点『提交学习』</p>}
    </section>
  );
}

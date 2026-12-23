"use client";

// 下架一条问答或一张经验卡：能直接改的先确认影响范围再下架（可撤销），改不了的交给有权限的人
import { useState } from "react";
import type { DupKind } from "@/contracts/kb-check";
import type { KnowledgeMarket } from "@/contracts/knowledge";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { canDirect, Reach, short, useKbAction, useKbScope } from "./shared";
import { SubmitDialog } from "./submit-dialog";

export type Archiving = { kind: DupKind; id: string; version: number; name: string; markets: KnowledgeMarket[]; /** 下架前要知道的 */ hint?: string };

export function ArchiveDialogs({ target, onClose }: { target: Archiving | null; onClose: () => void }) {
  const scope = useKbScope().data;
  const act = useKbAction();
  const [last, setLast] = useState(target);
  if (target && target !== last) setLast(target);
  if (!last) return null;
  const direct = canDirect(scope, last.markets);
  const what = last.kind === "qa" ? "问答" : "经验卡";
  const body = { change: { t: "archive" as const, kind: last.kind, id: last.id }, versions: { [last.id]: last.version } };
  return (
    <>
      <ConfirmDialog
        open={!!target && direct}
        onOpenChange={(o) => !o && onClose()}
        title={last.kind === "qa" ? "下架这条问答？" : "下架这张经验卡？"}
        confirmText="下架"
        destructive
        pending={act.isPending}
        desc={
          <div className="grid gap-2 text-left [overflow-wrap:anywhere]">
            <p>{last.name}</p>
            {last.hint && <p className="text-foreground">{last.hint}</p>}
            <Reach markets={last.markets} scope={scope} />
            <p>下架后 AI 出稿不再用它。它留在「{what} › 已下架」，随时能恢复。</p>
          </div>
        }
        onConfirm={() => act.mutate(body, { onSettled: onClose })}
      />
      <SubmitDialog ask={target && !direct ? { ...body, title: `下架${what}「${short(last.name)}」`, markets: last.markets } : null} onClose={onClose} />
    </>
  );
}

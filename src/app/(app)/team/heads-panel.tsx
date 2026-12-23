"use client";

// 主负责人表（REQ-TEAM-007）：每个国家 × 平台最多一位，点格子换人
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { MarketHeadBody, MembersResponse } from "@/contracts/team";
import { PersonAvatar } from "@/components/common/person-avatar";
import { Panel } from "@/components/shell/page";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api, errorText } from "@/lib/api";
import { ROLE_LABEL } from "@/lib/permissions";
import { canHead, cellName, cellOf, isLive, marketName, marketsOf, PLATFORM_LABEL, SCOPE_PLATFORMS, type Cell } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { NOTE } from "./team-access";

export function HeadsPanel({ team }: { team: MembersResponse }) {
  const markets = marketsOf(team.shops);
  if (markets.length === 0) return null;
  return (
    <Panel data-tour="team-heads" aria-labelledby="team-heads-title" className="max-lg:order-first">
      <h2 id="team-heads-title" className="type-section-title">
        主负责人
      </h2>
      <p className={cn(NOTE, "text-pretty")}>没指定负责人、要升级，或原负责人被停用的工单，自动转给这一格的主负责人；范围内其他有权限的人照样能看、能接手。会话仍是先认领先处理。</p>
      <table className="mt-2 w-full table-fixed border-t border-border text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="w-18 py-2 font-medium">
              国家
            </th>
            {SCOPE_PLATFORMS.map((p) => (
              <th key={p} scope="col" className="px-2 py-2 font-medium">
                {PLATFORM_LABEL[p]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {markets.map((x) => (
            <tr key={x} className="border-t border-line">
              <th scope="row" className="py-1 text-left font-medium">
                {marketName(x)}
              </th>
              {SCOPE_PLATFORMS.map((p) => (
                <td key={p} className="py-1">
                  <HeadCell cell={`${x}:${p}`} team={team} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

const ROW = "state-layer focus-ring relative flex min-h-9 w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left pointer-coarse:min-h-11";

function HeadCell({ cell, team }: { cell: Cell; team: MembersResponse }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const save = useMutation({
    mutationFn: (body: MarketHeadBody) => api.put("/api/v1/market-heads", body),
    onSuccess: async (_r, v) => {
      const to = team.members.find((m) => m.membershipId === v.membershipId);
      toast.success(to ? `${cellName(cell)} 的主负责人改为 ${to.name}` : `${cellName(cell)} 不设主负责人，暂由所有者接`);
      await qc.invalidateQueries({ queryKey: ["members"] });
    },
    onError: (e) => toast.error("没有改成", { description: errorText(e) }),
  });
  if (!team.shops.some((s) => isLive(s) && cellOf(s) === cell)) return <span className="px-2 text-muted-foreground">没有店</span>;
  const set = team.heads.find((h) => h.cell === cell && h.ok);
  const head = set && team.members.find((m) => m.membershipId === set.membershipId);
  const able = team.members
    .filter((m) => m.status === "active" && canHead({ role: m.role, shopIds: m.shopIds, tickets: m.levels.tickets }, cell, team.shops))
    .sort((a, b) => Number(a.role === "admin") - Number(b.role === "admin"));
  const pick = (membershipId: string | null) => {
    setOpen(false);
    if (membershipId !== (head?.membershipId ?? null)) save.mutate({ cell, membershipId });
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" disabled={save.isPending} aria-label={`${cellName(cell)} 的主负责人：${head?.name ?? "未设，暂由所有者接"}，点开换人`} className={cn(ROW, "disabled:opacity-60")}>
          {head ? (
            <>
              <PersonAvatar name={head.name} className="size-5" />
              <span className="min-w-0 truncate">{head.name}</span>
            </>
          ) : (
            <span className="text-xs leading-4 text-(--console-text-warning)">未设，暂由所有者接</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-1 p-2 text-sm">
        <p className="px-2 pt-1 font-semibold">{cellName(cell)} 的主负责人</p>
        <ul className="scroll-y max-h-72">
          {able.map((m) => (
            <li key={m.membershipId}>
              <button type="button" className={ROW} onClick={() => pick(m.membershipId)}>
                <PersonAvatar name={m.name} className="size-5" />
                <span className="flex-1">
                  {m.name} <span className="text-xs text-muted-foreground">{ROLE_LABEL[m.role]}</span>
                </span>
                {m === head && <CheckIcon className="size-4" aria-label="现在是 TA" />}
              </button>
            </li>
          ))}
          <li>
            <button type="button" className={ROW} onClick={() => pick(null)}>
              <span className="flex-1">不设，暂由所有者接</span>
              {!head && <CheckIcon className="size-4" aria-label="现在没设" />}
            </button>
          </li>
        </ul>
        <p className={cn(NOTE, "border-t border-line px-2 pt-2")}>只列管理员，和管这一格全部店、又能管全部工单的人。</p>
      </PopoverContent>
    </Popover>
  );
}

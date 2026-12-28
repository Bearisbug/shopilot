"use client";

// 按人统计（API-DASH-011）：和看板「团队 › 本月」同一组指标，另加转化率、未结工单数；显示哪些由看的人选，管理员可按角色筛
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ErrorState } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { MIN_SAMPLE } from "@/contracts/dashboard";
import { dashboardPeopleStorageKey, type DashboardPeople, type DashboardPeopleRow } from "@/contracts/today";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useDisplayItems } from "../today/today-metrics";
import { CREDIT_STANDARD } from "../today/today-panels";
import { FIGURE_COLUMNS } from "../today/today-team";
import { Block, STACK_BELOW_LG, stackLabels } from "./board-parts";
import { num, pct } from "./dashboard-lib";

type Column = { key: string; label: string; defaultVisible: boolean; cell: (p: DashboardPeopleRow) => React.ReactNode };

const ADDED: Column[] = [
  {
    key: "conversion",
    label: "转化率",
    defaultVisible: true,
    cell: ({ conversion: c }) => (
      <>
        <span className="block">{pct(c) === null ? <span className="text-xs text-muted-foreground">数据不足</span> : `${pct(c)}%`}</span>
        <span className="block text-xs whitespace-nowrap text-muted-foreground">
          {num(c.num)} / {num(c.den)} 人
        </span>
      </>
    ),
  },
  {
    key: "open_tickets",
    label: "未结工单数",
    defaultVisible: true,
    cell: (p) => (
      <>
        <span className="block">{num(p.openTickets)}</span>
        {p.overdueTickets > 0 && <span className="block text-xs font-medium whitespace-nowrap text-destructive">已超时 {p.overdueTickets}</span>}
      </>
    ),
  },
];
const ORDER = ["assessment", "segments", "first_reply", "replied_12h", "conversion", "sales", "open_tickets", "knowledge", "quality", "tickets", "transfer"];
const COLUMNS: Column[] = ORDER.map((k) => [...FIGURE_COLUMNS, ...ADDED].find((c) => c.key === k)!);
const ROLES = [["all", "全部"], ["lead", "组长"], ["agent", "客服"]] as const;

/** all：看得到全部店铺的人（管理员），默认只列组长；还没有组长时列全部 */
export function PeoplePanel({ qs, all, canSeeTeam }: { qs: string; all: boolean; canSeeTeam: boolean }) {
  const q = useQuery({ queryKey: ["dashboard-people", qs], queryFn: () => api.get<DashboardPeople>(`/api/v1/dashboard/people${qs ? `?${qs}` : ""}`), placeholderData: keepPreviousData });
  const [picked, setPicked] = useState<string | null>(null);
  const { shown, menu } = useDisplayItems(dashboardPeopleStorageKey, COLUMNS);
  const people = q.data?.people ?? [];
  const role = !all ? "all" : (picked ?? (q.data && !people.some((p) => p.role === "lead") ? "all" : "lead"));
  const rows = people.filter((p) => role === "all" || p.role === role);
  return (
    <Block
      title="按人统计"
      description={all ? "接待过买家或手上有工单的人，按会话段从多到少" : "负责店铺里接待过买家或手上有工单的人，按会话段从多到少"}
      hint={`转化率 = 所选时间里由本人人工回复过的买家中，回复后 7 天内下单并付款的人数占比；同一单只算给下单前最后回复的那位。AI 自动回复的不算，最近 7 天的数之后还会涨。未结工单数是现在还没解决、指派给本人的工单，不随所选时间变。考核结果按所选时间对照目标线，正式考核看本月。比率的样本满 ${MIN_SAMPLE} 才计算。${CREDIT_STANDARD}`}
      actions={
        <>
          {all && (
            <ToggleGroup type="single" variant="segment" size="sm" value={role} onValueChange={(v) => v && setPicked(v)} aria-label="按角色筛选">
              {ROLES.map(([v, l]) => (
                <ToggleGroupItem key={v} value={v}>
                  {l}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          {menu}
          {canSeeTeam && (
            <Button asChild variant="outline" size="sm">
              <Link href="/team">
                <ArrowRightIcon />
                团队与权限
              </Link>
            </Button>
          )}
        </>
      }
    >
      {q.isError && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-56 w-full" />
      ) : rows.length === 0 ? (
        <p className="text-sm leading-6 text-muted-foreground">这个范围内没有接待过买家的{role === "lead" ? "组长" : role === "agent" ? "客服" : "人"}，手上也没有未结工单。</p>
      ) : (
        <div className={cn("@container -mx-2", q.isPlaceholderData && "opacity-70")}>
          <Table className={STACK_BELOW_LG} style={stackLabels(shown.map((c) => c.label))}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">姓名</TableHead>
                {shown.map((c) => (
                  <TableHead key={c.key} scope="col" numeric>
                    {c.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.membershipId}>
                  <TableCell className="min-w-32 font-medium whitespace-normal [overflow-wrap:anywhere]">
                    {p.name}
                    {p.role === "lead" && <span className="block text-xs font-normal text-muted-foreground">组长</span>}
                  </TableCell>
                  {shown.map((c) => (
                    <TableCell key={c.key} numeric className={c.key === "assessment" ? "@lg:max-w-44" : undefined}>
                      {c.cell(p)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Block>
  );
}

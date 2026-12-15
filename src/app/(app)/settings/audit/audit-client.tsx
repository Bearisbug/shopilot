"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { DownloadIcon, ScrollTextIcon } from "lucide-react";
import type { Me } from "@/contracts/auth";
import { AUDIT_MODULE_LABEL, AUDIT_MODULES, AUDIT_SOURCE_LABEL, type AuditList } from "@/contracts/settings";
import type { MembersResponse } from "@/contracts/team";
import { PageActions } from "@/components/shell/app-shell";
import { EmptyState, ErrorState, LoadingRows, Panel, PanelHeader } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SettingsFrame, useQueryParam } from "../settings-frame";

const RANGES = [
  { value: "7d", label: "近 7 天" },
  { value: "30d", label: "近 30 天" },
  { value: "90d", label: "近 90 天" },
] as const;

/** 胶囊下拉筛选（同工单数据页）：选了非默认值时用选中色 */
function FilterSelect({ label, value, onChange, active, className, children }: { label: string; value: string; onChange: (v: string) => void; active: boolean; className?: string; children: React.ReactNode }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        size="sm"
        aria-label={label}
        className={cn("rounded-full px-3 data-[size=sm]:rounded-full", active && "border-(--semantic-color-text-link) bg-accent font-semibold text-(--semantic-color-text-link)", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>{children}</SelectContent>
    </Select>
  );
}

export function AuditClient({ me }: { me: Me }) {
  const [actorRaw, setActor] = useQueryParam("actor", "all");
  const [moduleRaw, setModule] = useQueryParam("module", "all");
  const [rangeRaw, setRange] = useQueryParam("range", "30d");
  // URL 里的非法值回退默认（INT-020）
  const moduleId = moduleRaw === "all" || (AUDIT_MODULES as string[]).includes(moduleRaw) ? moduleRaw : "all";
  const range = RANGES.some((r) => r.value === rangeRaw) ? rangeRaw : "30d";
  const actor = actorRaw === "all" || actorRaw === "system" || actorRaw === "webhook" || /^[0-9a-f-]{36}$/i.test(actorRaw) ? actorRaw : "all";

  const members = useQuery({
    queryKey: ["members", "week", "all", "all"],
    queryFn: () => api.get<MembersResponse>("/api/v1/members?period=week&role=all&status=all"),
  });
  const qs = new URLSearchParams({ range, ...(moduleId !== "all" ? { module: moduleId } : {}), ...(actor !== "all" ? { actor } : {}) });
  const logs = useInfiniteQuery({
    queryKey: ["audit-logs", qs.toString()],
    queryFn: ({ pageParam }) => api.get<AuditList>(`/api/v1/audit-logs?${qs.toString()}&limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = logs.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = moduleId !== "all" || actor !== "all";
  const rangeLabel = RANGES.find((r) => r.value === range)?.label;

  return (
    <SettingsFrame me={me} wide facts={`${rangeLabel} · ${moduleId === "all" ? "全部模块" : AUDIT_MODULE_LABEL[moduleId as keyof typeof AUDIT_MODULE_LABEL]} · 审计日志不随保存期限删除`}>
      <PageActions>
        <Button asChild variant="outline">
          <a href={`/api/v1/audit-logs?${qs.toString()}&format=csv`} download>
            <DownloadIcon />
            导出 CSV
          </a>
        </Button>
      </PageActions>
      <Panel>
        <PanelHeader title="审计日志" description="配置、成员、店铺、工单、订单与售后等操作都会记录；系统任务与平台推送也会留痕" />
        <div className="flex flex-wrap items-center gap-2 border-t border-border py-3">
          <FilterSelect label="按操作人筛选" value={actor} onChange={setActor} active={actor !== "all"} className="max-w-44">
            <SelectItem value="all">全部操作人</SelectItem>
            {(members.data?.members ?? []).map((m) => (
              <SelectItem key={m.membershipId} value={m.membershipId}>
                {m.name}
                {m.status === "disabled" ? "（已停用）" : ""}
              </SelectItem>
            ))}
            <SelectItem value="system">系统</SelectItem>
            <SelectItem value="webhook">平台</SelectItem>
          </FilterSelect>
          <FilterSelect label="按模块筛选" value={moduleId} onChange={setModule} active={moduleId !== "all"}>
            <SelectItem value="all">全部模块</SelectItem>
            {AUDIT_MODULES.map((m) => (
              <SelectItem key={m} value={m}>
                {AUDIT_MODULE_LABEL[m]}
              </SelectItem>
            ))}
          </FilterSelect>
          <FilterSelect label="时间范围" value={range} onChange={setRange} active={range !== "30d"}>
            {RANGES.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.label}
              </SelectItem>
            ))}
          </FilterSelect>
          {filtered && (
            <Button
              variant="ghost"
              size="sm"
              className="rounded-full text-(--semantic-color-text-link)"
              onClick={() => {
                setActor("all");
                setModule("all");
              }}
            >
              清除筛选
            </Button>
          )}
        </div>
        {logs.isError ? (
          <ErrorState error={logs.error} onRetry={() => logs.refetch()} />
        ) : logs.isPending ? (
          <LoadingRows rows={8} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={ScrollTextIcon}
            title="没有符合筛选条件的记录"
            description={filtered ? "换个操作人或模块，或放宽时间范围。" : `${rangeLabel}没有操作记录。`}
            action={
              filtered ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setActor("all");
                    setModule("all");
                  }}
                >
                  清除筛选
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table scrollLabel="审计日志" className="border-t border-border">
              <TableHeader>
                <TableRow>
                  {/* 手机上时间列只占时间本身的宽度，其余都给「操作」列 */}
                  <TableHead className="w-24 pl-0 sm:w-32">时间</TableHead>
                  <TableHead className="hidden w-32 md:table-cell">操作人</TableHead>
                  <TableHead className="hidden w-16 lg:table-cell">来源</TableHead>
                  <TableHead className="hidden w-28 lg:table-cell">模块</TableHead>
                  <TableHead className="pr-0">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="py-3 pl-0 align-top text-foreground/70 tabular-nums">
                      {inTz(r.createdAt, me.active.timezone)}
                      <span className="mt-0.5 block max-w-32 text-xs whitespace-normal text-foreground [overflow-wrap:anywhere] md:hidden">{r.actorName ?? "—"}</span>
                    </TableCell>
                    <TableCell className="hidden max-w-32 py-3 align-top whitespace-normal [overflow-wrap:anywhere] md:table-cell">{r.actorName ?? "—"}</TableCell>
                    <TableCell className={cn("hidden py-3 align-top text-xs lg:table-cell", r.actorSource === "page" ? "text-muted-foreground" : "text-foreground")}>{AUDIT_SOURCE_LABEL[r.actorSource] ?? `未知（${r.actorSource}）`}</TableCell>
                    <TableCell className="hidden py-3 align-top text-xs text-foreground/70 lg:table-cell">{AUDIT_MODULE_LABEL[r.module] ?? `未知（${r.module}）`}</TableCell>
                    {/*
                      单号、邮箱这类不能断行的长串比手机上的列宽还长，允许在串内折行，表格才不会横向溢出；各行匀开，末行不单剩右括号或一两位数字。
                      带 12 位以上连续数字（平台订单号）的记录再加 break-all：只靠 overflow-wrap 时整串数字是一个断点都没有的词，匀行挪不动它，末行还会单剩括号；
                      其余记录和下面的来源、模块一行保持按词断行
                    */}
                    <TableCell className={cn("py-3 pr-0 align-top whitespace-normal text-balance [overflow-wrap:anywhere]", /\d{12,}/.test(r.summary) && "break-all")}>
                      {r.summary}
                      <span className="mt-0.5 block text-xs [word-break:normal] text-muted-foreground lg:hidden">
                        {AUDIT_SOURCE_LABEL[r.actorSource] ?? `未知（${r.actorSource}）`} · {AUDIT_MODULE_LABEL[r.module] ?? `未知（${r.module}）`}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between gap-3 border-t border-border pt-3 text-sm text-muted-foreground">
              <span className="tabular-nums">已显示 {items.length} 条</span>
              {logs.hasNextPage ? (
                <Button variant="outline" size="sm" disabled={logs.isFetchingNextPage} onClick={() => logs.fetchNextPage()}>
                  {logs.isFetchingNextPage && <Spinner />}
                  加载更多
                </Button>
              ) : (
                <span>没有更早的记录了</span>
              )}
            </div>
          </>
        )}
      </Panel>
    </SettingsFrame>
  );
}

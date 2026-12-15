"use client";

import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { HeadsetIcon, LogInIcon, MoreHorizontalIcon, ShieldIcon, StoreIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { MemberRow, MembersResponse } from "@/contracts/team";
import { BrandChart, stripes, useBrandColors } from "@/components/charts/chart";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PageActions } from "@/components/shell/app-shell";
import { EmptyState, ErrorState, LoadingRows, PageHeader, PageScroll, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, errorText } from "@/lib/api";
import { pushDialog } from "@/lib/dialog-history";
import { duration, inTz, relative } from "@/lib/format";
import { ROLE_LABEL, type Role } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { AssignDialog, InviteDialog, LoginsDialog, PermissionsDialog } from "./team-dialogs";

const PERIODS = [
  { value: "week", label: "本周" },
  { value: "last_week", label: "上周" },
  { value: "30d", label: "近 30 天" },
] as const;

function useQueryParam(name: string, fallback: string) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = params.get(name) ?? fallback;
  const set = (v: string, mode: "push" | "replace" = "replace") => {
    const next = new URLSearchParams(params.toString());
    if (v === fallback) next.delete(name);
    else next.set(name, v);
    const url = next.toString() ? `${pathname}?${next.toString()}` : pathname;
    if (mode === "push") router.push(url, { scroll: false });
    else router.replace(url, { scroll: false });
  };
  return [value, set] as const;
}

export function useOpenDialog() {
  const params = useSearchParams();
  const pathname = usePathname();
  return (dialog: string, extra: Record<string, string> = {}) => {
    const next = new URLSearchParams(params.toString());
    next.set("dialog", dialog);
    // 地址里留着的 member 是上一次的预选：分配店铺只按这次入口给的成员预选
    if (dialog === "assign") next.delete("member");
    for (const [k, v] of Object.entries(extra)) next.set(k, v);
    pushDialog(`${pathname}?${next.toString()}`);
  };
}

function shopsText(m: MemberRow, me: Me) {
  if (m.role === "admin") return "全部店铺";
  if (m.shopIds.length === 0) return "未分配";
  const names = me.active.shops.filter((s) => m.shopIds.includes(s.id)).map((s) => s.name);
  return names.length <= 2 ? names.join("、") : `${names.length} 家`;
}

/** 图表横轴放不下全名时截断（CJK 按 12px、其余按 7px 估宽），tooltip 里仍是全名 */
function fitLabel(name: string, room: number) {
  const w = (c: string) => (/[\u2e80-\uffff]/.test(c) ? 12 : 7);
  if ([...name].reduce((n, c) => n + w(c), 0) <= room) return name;
  let out = "";
  let used = 12;
  for (const c of name) {
    if (used + w(c) > room) break;
    out += c;
    used += w(c);
  }
  return `${out.trimEnd()}…`;
}

function statusText(m: MemberRow) {
  if (m.status === "disabled") return <span className="text-muted-foreground">已停用</span>;
  if (m.online)
    return (
      <span className="inline-flex items-center gap-1.5 text-(--console-text-success)">
        <span className="size-1.5 rounded-full bg-current" aria-hidden />
        在线
      </span>
    );
  return m.lastSeenAt ? <span>{relative(m.lastSeenAt)}</span> : <span className="text-muted-foreground">未登录过</span>;
}

const STATUS_FILTER_LABEL: Record<string, string> = { all: "全部状态", active: "已启用", invited: "待接受", disabled: "已停用" };

/** 胶囊下拉筛选（同工单页）：选了非默认值时用选中色 */
function FilterSelect({ label, value, fallback, onChange, options }: { label: string; value: string; fallback: string; onChange: (v: string) => void; options: ReadonlyArray<{ value: string; label: string }> }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        size="sm"
        aria-label={label}
        className={cn("rounded-full px-3 data-[size=sm]:rounded-full", value !== fallback && "border-(--semantic-color-text-link) bg-accent font-semibold text-(--semantic-color-text-link)")}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type ConfirmTarget = { kind: "disable" | "reset" | "revoke"; id: string; name: string };

const CONFIRM_COPY: Record<ConfirmTarget["kind"], { title: (name: string) => string; desc: string; action: string; destructive: boolean }> = {
  disable: {
    title: (name) => `停用 ${name}？`,
    desc: "立即退出 TA 在本商户的全部设备；TA 处理中的会话退回待认领，名下未结工单退回该店组长，没有组长时给账号所有者；不再占用席位。之后可以重新启用。",
    action: "停用",
    destructive: true,
  },
  reset: { title: (name) => `给 ${name} 发重置密码链接？`, desc: "发送一封 30 分钟有效的重置链接到对方邮箱，已登录的会话保持。", action: "发送链接", destructive: false },
  revoke: { title: (name) => `撤销给 ${name} 的邀请？`, desc: "邀请链接立即失效。需要时可以重新邀请。", action: "撤销邀请", destructive: true },
};

const ROLE_CARDS = [
  { role: "admin", icon: ShieldIcon, desc: "全部店铺与配置 · 含账号所有者" },
  { role: "lead", icon: UsersIcon, desc: "负责店铺的会话、工单、看板" },
  { role: "agent", icon: HeadsetIcon, desc: "负责店铺的会话与指派的工单" },
] as const;

type MenuAction = { label: string; destructive?: boolean; run: () => void };

/**
 * 行内「更多」菜单。选中一项时先把焦点交还触发按钮，再执行动作：
 * 随后打开的确认框、对话框记下的打开前焦点就是这个按钮，关闭时焦点回到它，不落到 body。
 */
function RowMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="outline" size="icon-sm" className="rounded-full" aria-label={label}>
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((a) => (
          <DropdownMenuItem
            key={a.label}
            variant={a.destructive ? "destructive" : "default"}
            onSelect={() => {
              trigger.current?.focus();
              a.run();
            }}
          >
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// 窄屏（< sm）每位成员排两行：姓名与更多操作一行，角色一行，不横向滚动
const ROW = "h-14 max-sm:grid max-sm:h-auto max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-start max-sm:gap-x-3 max-sm:gap-y-2 max-sm:py-3";
const CELL_MAIN = "pl-0 whitespace-normal max-sm:block max-sm:p-0";
const CELL_ROLE = "max-sm:col-span-2 max-sm:row-start-2 max-sm:block max-sm:p-0 max-sm:pl-11";
const CELL_ACTION = "sticky right-0 bg-card pr-0 text-right max-sm:col-start-2 max-sm:row-start-1 max-sm:block max-sm:p-0";
const AVATAR = "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold";

export function TeamClient({ me }: { me: Me }) {
  const [period, setPeriod] = useQueryParam("period", "week");
  const [role, setRole] = useQueryParam("role", "all");
  const [status, setStatus] = useQueryParam("status", "all");
  const openDialog = useOpenDialog();
  const qc = useQueryClient();
  const colors = useBrandColors();
  // 关闭只收起，对象留到下次打开：退场期间标题、说明和动作仍是本次确认的那一条
  const [confirm, setConfirm] = useState<{ open: boolean; target: ConfirmTarget | null }>({ open: false, target: null });
  const askConfirm = (target: ConfirmTarget) => setConfirm({ open: true, target });
  const closeConfirm = () => setConfirm((c) => ({ ...c, open: false }));

  // 只按周期取全量；角色、状态筛选只作用于成员表，页头、角色卡、图表始终是全局值
  const data = useQuery({
    queryKey: ["members", period],
    queryFn: () => api.get<MembersResponse>(`/api/v1/members?period=${period}`),
  });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["members"] });
    qc.invalidateQueries({ queryKey: ["me"] });
  };
  // 乐观写入新角色，只禁用正在保存的那一行；失败回滚
  const changeRole = useMutation({
    mutationKey: ["member-role"],
    mutationFn: (v: { id: string; name: string; role: Role }) => api.patch(`/api/v1/members/${v.id}`, { role: v.role }),
    onMutate: async (v) => {
      const key = ["members", period];
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<MembersResponse>(key);
      if (prev) qc.setQueryData<MembersResponse>(key, { ...prev, members: prev.members.map((m) => (m.membershipId === v.id ? { ...m, role: v.role } : m)) });
      return { key, prev };
    },
    onSuccess: (_r, v) => {
      toast.success(`已把 ${v.name} 改为${ROLE_LABEL[v.role]}，立即生效`);
      invalidate();
    },
    onError: (e, _v, c) => {
      if (c?.prev) qc.setQueryData(c.key, c.prev);
      toast.error(errorText(e));
    },
  });
  const savingRoles = useMutationState({ filters: { mutationKey: ["member-role"], status: "pending" }, select: (m) => (m.state.variables as { id: string }).id });
  const act = useMutation({
    mutationFn: async (v: { kind: "disable" | "enable" | "reset" | "resend" | "revoke"; id: string }) => {
      if (v.kind === "disable") return api.post<{ releasedConversations: number; returnedTickets: number }>(`/api/v1/members/${v.id}/disable`);
      if (v.kind === "enable") return api.post(`/api/v1/members/${v.id}/enable`);
      if (v.kind === "reset") return api.post(`/api/v1/members/${v.id}/reset-password`);
      if (v.kind === "resend") return api.post<{ link: string }>(`/api/v1/invitations/${v.id}/resend`);
      return api.post(`/api/v1/invitations/${v.id}/revoke`);
    },
    onSuccess: (res, v) => {
      const r = res as { releasedConversations?: number; returnedTickets?: number; link?: string };
      if (v.kind === "disable") toast.success(`已停用：${r.releasedConversations ?? 0} 个会话退回待认领，${r.returnedTickets ?? 0} 张工单退回该店组长，没有组长时给账号所有者`);
      if (v.kind === "enable") toast.success("已重新启用，负责店铺保持不变");
      if (v.kind === "reset") toast.success("重置密码链接已发到对方邮箱，30 分钟内有效");
      if (v.kind === "resend") {
        void navigator.clipboard?.writeText(r.link ?? "").catch(() => undefined);
        toast.success("已重发邀请，新链接已复制；旧链接作废");
      }
      if (v.kind === "revoke") toast.success("邀请已撤销");
      closeConfirm();
      invalidate();
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const d = data.data;
  const people = (d?.members ?? []).filter((m) => m.status === "active" && m.role !== "admin" ? true : m.handled.segments > 0).slice(0, 10);
  const roleCounts = { admin: 0, lead: 0, agent: 0 };
  d?.members.forEach((m) => m.status === "active" && (roleCounts[m.role] += 1));
  const pendingInvites = d?.invitations.filter((i) => i.status === "pending").length ?? 0;
  const total = d?.members.reduce((acc, m) => acc + m.handled.segments, 0) ?? 0;
  const shownMembers = (d?.members ?? []).filter((m) => (role === "all" || m.role === role) && (status === "all" || m.status === status));
  const shownInvites = status === "all" || status === "invited" ? (d?.invitations ?? []).filter((i) => role === "all" || i.role === role) : [];
  const periodLabel = PERIODS.find((p) => p.value === period)?.label;

  const memberActions = (m: MemberRow) => {
    const list: MenuAction[] = [];
    if (m.role !== "admin" && m.status === "active") list.push({ label: "分配店铺", run: () => openDialog("assign", { member: m.membershipId }) });
    list.push({ label: "重置密码", run: () => askConfirm({ kind: "reset", id: m.membershipId, name: m.name }) });
    if (m.status !== "active") list.push({ label: "重新启用", run: () => act.mutate({ kind: "enable", id: m.membershipId }) });
    else if (m.membershipId !== me.active.membershipId) list.push({ label: "停用", destructive: true, run: () => askConfirm({ kind: "disable", id: m.membershipId, name: m.name }) });
    return list;
  };

  const filtered = role !== "all" || status !== "all";
  const clearFilters = () => {
    setRole("all");
    setStatus("all");
  };

  return (
    <PageScroll>
      <PageActions>
        <Button onClick={() => openDialog("invite")}>
          <UserPlusIcon />
          邀请成员
        </Button>
      </PageActions>
      <PageHeader title="团队与权限" facts={d ? `${d.stats.activeCount} 名成员 · ${pendingInvites} 个邀请待接受 · 席位 ${d.seats.used} / ${d.seats.limit}` : " "}>
        <Button variant="outline" size="sm" className="rounded-full" onClick={() => openDialog("assign")}>
          <StoreIcon />
          分配店铺
        </Button>
        <Button variant="outline" size="sm" className="rounded-full" onClick={() => openDialog("logins")}>
          <LogInIcon />
          登录记录
        </Button>
        <Button variant="outline" size="sm" className="rounded-full" onClick={() => openDialog("permissions")}>
          <ShieldIcon />
          权限表
        </Button>
      </PageHeader>
      {data.isError ? (
        <Panel>
          <ErrorState error={data.error} onRetry={() => data.refetch()} />
        </Panel>
      ) : !d ? (
        <Panel>
          <LoadingRows />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 min-[1440px]:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Panel aria-label="处理量与响应">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[1.875rem] leading-tight font-semibold tabular-nums">{total}</p>
                  <p className="text-sm text-muted-foreground">{periodLabel}人工处理会话段 · {inTz(d.stats.periodStart, me.active.timezone, "MM-dd")} 起</p>
                </div>
                <FilterSelect label="统计周期" value={period} fallback="week" onChange={setPeriod} options={PERIODS} />
              </div>
              <dl className="mt-4 grid grid-cols-1 border-t border-border sm:grid-cols-3 sm:divide-x sm:divide-border">
                <div className="border-b border-border py-3 sm:border-b-0 sm:pr-4">
                  <dt className="text-sm text-muted-foreground">在线</dt>
                  <dd className="text-xl font-semibold tabular-nums">
                    {d.stats.onlineCount} / {d.stats.activeCount} <span className="text-sm font-medium">人</span>
                  </dd>
                  <dd className="text-xs text-muted-foreground">
                    已启用 {d.stats.activeCount} 人{d.stats.disabledCount ? ` · ${d.stats.disabledCount} 人停用` : ""}
                  </dd>
                </div>
                <div className="border-b border-border py-3 sm:border-b-0 sm:px-4">
                  <dt className="text-sm text-muted-foreground">人工首响中位</dt>
                  <dd className="text-xl font-semibold tabular-nums">{duration(d.stats.firstReplyMedianSec)}</dd>
                  <dd className="text-xs text-balance text-muted-foreground">买家等人工到首次人工回复，含平台后台回复，只累计工作时段</dd>
                </div>
                <div className="py-3 sm:pl-4">
                  <dt className="text-sm text-muted-foreground">最长待认领</dt>
                  <dd className="text-xl font-semibold tabular-nums">{d.stats.longestWaitingSec === null ? "—" : duration(d.stats.longestWaitingSec)}</dd>
                  <dd className="text-xs text-muted-foreground">当前排队最久的会话</dd>
                </div>
              </dl>
              {people.length === 0 ? (
                <div className="border-t border-border">
                  <EmptyState icon={HeadsetIcon} title="这个周期还没有人工处理的会话" description="成员认领并回复会话后，这里按人显示处理量。" />
                </div>
              ) : (
                colors && (
                  <div className="border-t border-border pt-4">
                    <BrandChart
                      type="bar"
                      label={`按人统计的人工处理会话段：${people.map((p) => `${p.name} ${p.handled.segments}`).join("，")}`}
                      height={220}
                      data={{
                        labels: people.map((p) => p.name),
                        datasets: [
                          { label: "认领后处理完", data: people.map((p) => Math.max(0, p.handled.segments - p.handled.transferred)), backgroundColor: stripes(colors.link, colors.surface), borderRadius: 6, stack: "s" },
                          { label: "转交他人", data: people.map((p) => p.handled.transferred), backgroundColor: colors.decorative, borderRadius: 6, stack: "s" },
                        ],
                      }}
                      options={{
                        plugins: { legend: { display: true, position: "top", align: "end" } },
                        scales: {
                          x: {
                            stacked: true,
                            grid: { display: false },
                            border: { display: false },
                            ticks: {
                              color: colors.muted,
                              font: { size: 12 },
                              autoSkip: false,
                              maxRotation: 0,
                              callback(_v, i) {
                                return fitLabel(people[i]?.name ?? "", (this.chart.chartArea?.width ?? this.chart.width) / people.length - 8);
                              },
                            },
                          },
                          y: { stacked: true, beginAtZero: true, grid: { color: colors.border }, border: { display: false }, ticks: { color: colors.muted, font: { size: 12 }, precision: 0 } },
                        },
                      }}
                    />
                  </div>
                )
              )}
            </Panel>

            <Panel aria-labelledby="team-members-title" className="pb-2">
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pb-4">
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <h2 id="team-members-title" className="text-lg font-semibold">
                      成员
                    </h2>
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {shownMembers.length} 人{shownInvites.length ? ` · ${shownInvites.length} 个邀请` : ""}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-balance text-muted-foreground">负责店铺决定组长和员工能看到哪些会话与工单</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <FilterSelect
                    label="按角色筛选"
                    value={role}
                    fallback="all"
                    onChange={setRole}
                    options={[
                      { value: "all", label: "全部角色" },
                      { value: "admin", label: "管理员" },
                      { value: "lead", label: "组长" },
                      { value: "agent", label: "员工" },
                    ]}
                  />
                  <FilterSelect
                    label="按状态筛选"
                    value={status}
                    fallback="all"
                    onChange={setStatus}
                    options={[
                      { value: "all", label: "全部状态" },
                      { value: "active", label: "已启用" },
                      { value: "invited", label: "待接受" },
                      { value: "disabled", label: "已停用" },
                    ]}
                  />
                  {filtered && (
                    <Button variant="ghost" size="sm" className="rounded-full" onClick={clearFilters}>
                      清除筛选
                    </Button>
                  )}
                </div>
              </div>
              {shownMembers.length + shownInvites.length === 0 ? (
                <div className="border-t border-border">
                  <EmptyState
                    icon={UsersIcon}
                    title="没有符合筛选的成员"
                    description={`当前只看${role === "all" ? "全部角色" : ROLE_LABEL[role as Role]}、${STATUS_FILTER_LABEL[status] ?? "全部状态"}。`}
                    action={
                      <Button variant="outline" onClick={clearFilters}>
                        清除筛选
                      </Button>
                    }
                  />
                </div>
              ) : (
                <Table className="border-t border-border max-sm:block">
                  <TableHeader className="max-sm:hidden">
                    <TableRow>
                      <TableHead className="pl-0">成员</TableHead>
                      <TableHead className="w-32">角色</TableHead>
                      <TableHead className="hidden md:table-cell">负责店铺</TableHead>
                      <TableHead className="hidden pr-6 text-right lg:table-cell">{periodLabel}处理</TableHead>
                      <TableHead className="hidden sm:table-cell">状态</TableHead>
                      <TableHead className="sticky right-0 w-10 bg-card pr-0">
                        <span className="sr-only">操作</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="max-sm:block">
                    {shownMembers.map((m) => (
                      <TableRow key={m.membershipId} className={ROW}>
                        <TableCell className={CELL_MAIN}>
                          <div className="flex items-start gap-3 sm:items-center">
                            <span
                              aria-hidden
                              className={cn(AVATAR, m.status === "disabled" ? "bg-muted text-muted-foreground" : "bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)")}
                            >
                              {m.name.slice(0, 1)}
                            </span>
                            <div className="min-w-0 sm:max-w-64">
                              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium">
                                <span className="min-w-0 [overflow-wrap:anywhere]">{m.name}</span>
                                {m.isOwner && <Badge className="bg-(--semantic-color-dashboard-blue-soft) text-(--console-text-blue)">账号所有者</Badge>}
                              </p>
                              <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground">{m.email}</p>
                              <p className="text-xs text-muted-foreground tabular-nums lg:hidden">
                                {periodLabel}处理 {m.handled.segments || "—"}
                                <span className="md:hidden"> · {shopsText(m, me)}</span>
                              </p>
                              <p className="text-xs text-muted-foreground sm:hidden">{statusText(m)}</p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className={CELL_ROLE}>
                          {m.isOwner || m.status === "disabled" ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span tabIndex={0} className="focus-ring rounded-sm">
                                  {ROLE_LABEL[m.role]}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>{m.isOwner ? "账号所有者不能改角色、不能停用；要先在商户设置里转让所有权" : "已停用的成员先重新启用再改角色"}</TooltipContent>
                            </Tooltip>
                          ) : (
                            <Select value={m.role} onValueChange={(v) => changeRole.mutate({ id: m.membershipId, name: m.name, role: v as Role })} disabled={savingRoles.includes(m.membershipId)}>
                              <SelectTrigger size="sm" aria-label={`${m.name} 的角色`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="admin">管理员</SelectItem>
                                <SelectItem value="lead">组长</SelectItem>
                                <SelectItem value="agent">员工</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        </TableCell>
                        {/* 店铺名放不下时折行，不截断 */}
                        <TableCell className="hidden max-w-44 whitespace-normal md:table-cell xl:max-w-64">{shopsText(m, me)}</TableCell>
                        <TableCell className="hidden pr-6 text-right tabular-nums lg:table-cell">{m.handled.segments || "—"}</TableCell>
                        <TableCell className="hidden whitespace-nowrap sm:table-cell">{statusText(m)}</TableCell>
                        <TableCell className={CELL_ACTION}>
                          {m.isOwner ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button variant="outline" size="icon-sm" aria-disabled="true" className="rounded-full text-muted-foreground" aria-label={`${m.name} 更多操作（不可用：账号所有者不能改角色、不能停用）`}>
                                  <MoreHorizontalIcon />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>账号所有者不能改角色、不能停用；要先在商户设置里转让所有权</TooltipContent>
                            </Tooltip>
                          ) : (
                            <RowMenu label={`${m.name} 更多操作`} actions={memberActions(m)} />
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    {shownInvites.map((inv) => {
                      const invStatus = inv.status === "expired" || new Date(inv.expiresAt) < new Date() ? "邀请已过期" : `待接受 · ${inTz(inv.expiresAt, me.active.timezone, "MM-dd")} 到期`;
                      const invShops = inv.role === "admin" ? "全部店铺" : inv.shopIds.length ? `${inv.shopIds.length} 家` : "未分配";
                      return (
                        <TableRow key={inv.id} className={ROW}>
                          <TableCell className={CELL_MAIN}>
                            <div className="flex items-start gap-3 sm:items-center">
                              <span aria-hidden className={cn(AVATAR, "border border-dashed border-input font-normal text-muted-foreground")}>
                                {inv.email.slice(0, 1)}
                              </span>
                              <div className="min-w-0 sm:max-w-64">
                                <p className="font-medium [overflow-wrap:anywhere]">{inv.email}</p>
                                <p className="text-xs text-muted-foreground">
                                  {inv.invitedByName ? `${inv.invitedByName} 邀请` : "邀请"} · {relative(inv.createdAt)}
                                  <span className="md:hidden"> · {invShops}</span>
                                </p>
                                <p className="text-xs text-muted-foreground sm:hidden">{invStatus}</p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className={CELL_ROLE}>{ROLE_LABEL[inv.role]}</TableCell>
                          <TableCell className="hidden md:table-cell">{invShops}</TableCell>
                          <TableCell className="hidden lg:table-cell" />
                          <TableCell className="hidden sm:table-cell">{invStatus}</TableCell>
                          <TableCell className={CELL_ACTION}>
                            <RowMenu
                              label={`${inv.email} 邀请操作`}
                              actions={[
                                { label: "重发邀请", run: () => act.mutate({ kind: "resend", id: inv.id }) },
                                { label: "撤销邀请", destructive: true, run: () => askConfirm({ kind: "revoke", id: inv.id, name: inv.email }) },
                              ]}
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </Panel>
          </div>

          <Panel as="div" className="flex min-w-0 flex-col min-[1440px]:sticky min-[1440px]:top-0">
            <section aria-labelledby="team-roles-title">
              <h2 id="team-roles-title" className="text-lg font-semibold">
                角色
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{`${d.stats.activeCount} 人 + ${pendingInvites} 个邀请 · 改角色立即生效并留痕`}</p>
              <ul className="mt-3 flex flex-col border-t border-border">
                {ROLE_CARDS.map((r) => (
                  <li key={r.role} className="flex items-center gap-3 border-b border-border py-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)">
                      <r.icon className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{ROLE_LABEL[r.role]}</span>
                      <span className="block text-xs text-muted-foreground">{r.desc}</span>
                    </span>
                    <span className="shrink-0 text-sm font-medium tabular-nums">{roleCounts[r.role]} 人</span>
                  </li>
                ))}
              </ul>
            </section>
            <section aria-labelledby="team-recent-title" className="mt-5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 id="team-recent-title" className="text-lg font-semibold">
                    最近操作
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">团队与权限相关的审计记录</p>
                </div>
                <Button asChild variant="link" size="sm">
                  <Link href="/settings/audit?module=team">全部</Link>
                </Button>
              </div>
              {d.recent.length === 0 ? (
                <p className="mt-3 border-t border-border pt-3 text-sm text-muted-foreground">还没有团队操作。</p>
              ) : (
                <ul className="mt-3 flex flex-col border-t border-border">
                  {d.recent.map((r) => (
                    <li key={r.id} className="border-b border-border py-2.5 text-sm last:border-0">
                      <p>{r.summary}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {r.actorName ?? "系统"} · {inTz(r.createdAt, me.active.timezone)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </Panel>
        </div>
      )}
      <InviteDialog me={me} />
      <AssignDialog me={me} members={d?.members} />
      <PermissionsDialog />
      <LoginsDialog me={me} />
      {confirm.target && (
        <ConfirmDialog
          open={confirm.open}
          onOpenChange={(o) => !o && closeConfirm()}
          title={CONFIRM_COPY[confirm.target.kind].title(confirm.target.name)}
          desc={CONFIRM_COPY[confirm.target.kind].desc}
          confirmText={CONFIRM_COPY[confirm.target.kind].action}
          destructive={CONFIRM_COPY[confirm.target.kind].destructive}
          pending={act.isPending}
          onConfirm={() => confirm.open && confirm.target && act.mutate({ kind: confirm.target.kind, id: confirm.target.id })}
        />
      )}
    </PageScroll>
  );
}

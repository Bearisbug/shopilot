"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HeadsetIcon, LogInIcon, ShieldIcon, TableIcon, UserPlusIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import type { MemberRow, MembersResponse } from "@/contracts/team";
import { PersonAvatar } from "@/components/common/person-avatar";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Facts } from "@/components/common/facts";
import { Prop, PropGrid } from "@/components/common/prop-grid";
import { PageActions } from "@/components/shell/app-shell";
import { EmptyState, ErrorState, HintIcon, LoadingRows, PageHeader, PageScroll, Panel } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge-clean";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, errorText } from "@/lib/api";
import { pushDialog } from "@/lib/dialog-history";
import { duration, inTz, relative } from "@/lib/format";
import { adjustedModules, ROLE_LABEL, type Role } from "@/lib/permissions";
import { isLive, rangeText } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { HeadsPanel } from "./heads-panel";
import { NOTE } from "./team-access";
import { InviteDialog, LoginsDialog, PermissionsDialog } from "./team-dialogs";
import { MoreMenu, type MoreAction } from "@/components/common/more-menu";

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

/** 按人的处理量：一人一行的横条。条粗 8px，长度按最多的那个人折算；「认领后处理完」和「转交他人」接在同一条上，数字写在条尾 */
function HandledBars({ people }: { people: MemberRow[] }) {
  const max = Math.max(1, ...people.map((p) => p.handled.segments));
  return (
    <div className="mt-group border-t border-line pt-group">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-[13px] leading-5 font-medium text-muted-foreground">按人</h3>
        <ul aria-label="图例" className="flex items-center gap-4 text-xs leading-5">
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[3px] bg-(--viz-1)" />
            认领后处理完
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[3px] bg-(--viz-2)" />
            转交他人
          </li>
        </ul>
      </div>
      <ul className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 text-sm">
        {people.map((p) => {
          const done = Math.max(0, p.handled.segments - p.handled.transferred);
          return (
            <li key={p.userId} className="col-span-3 grid grid-cols-subgrid items-center" title={`${p.name}：认领后处理完 ${done} 段，转交他人 ${p.handled.transferred} 段`}>
              <span className="truncate">{p.name}</span>
              <span aria-hidden className="flex h-2 gap-0.5">
                {done > 0 && <span className="h-full min-w-1 rounded-full bg-(--viz-1)" style={{ width: `${(done / max) * 100}%` }} />}
                {p.handled.transferred > 0 && <span className="h-full min-w-1 rounded-full bg-(--viz-2)" style={{ width: `${(p.handled.transferred / max) * 100}%` }} />}
              </span>
              <span className={cn("min-w-6 text-right font-medium tabular-nums", p.handled.segments === 0 && "font-normal text-muted-foreground")}>{p.handled.segments}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function useOpenDialog() {
  const params = useSearchParams();
  const pathname = usePathname();
  return (dialog: string, extra: Record<string, string> = {}) => {
    const next = new URLSearchParams(params.toString());
    next.set("dialog", dialog);
    for (const [k, v] of Object.entries(extra)) next.set(k, v);
    pushDialog(`${pathname}?${next.toString()}`);
  };
}

function permText(m: Pick<MemberRow, "role" | "levels" | "legacyLead">) {
  if (m.role === "admin") return { main: "全部权限", sub: "" };
  const list = adjustedModules(m.role, m.levels, m.legacyLead);
  return list.length ? { main: `调整过 ${list.length} 项`, sub: list.map((x) => x.name).join("、") } : { main: `按${ROLE_LABEL[m.role]}默认`, sub: "" };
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
    desc: "立即退出 TA 在本商户的全部设备；TA 处理中的会话退回待认领，名下未结工单转给该店的主负责人，没设时给账号所有者；不再占用席位。之后可以重新启用。",
    action: "停用",
    destructive: true,
  },
  reset: { title: (name) => `给 ${name} 发重置密码链接？`, desc: "发送一封 30 分钟有效的重置链接到对方邮箱，已登录的会话保持。", action: "发送链接", destructive: false },
  revoke: { title: (name) => `撤销给 ${name} 的邀请？`, desc: "邀请链接立即失效。需要时可以重新邀请。", action: "撤销邀请", destructive: true },
};

const ROLE_CARDS = [
  { role: "admin", icon: ShieldIcon, desc: "全部店铺，全部权限" },
  { role: "lead", icon: UsersIcon, desc: "按组长默认，可逐项调" },
  { role: "agent", icon: HeadsetIcon, desc: "按员工默认，可逐项调" },
] as const;

// 窄屏（< sm）每位成员排成几行：姓名与更多操作一行，角色、范围、权限各一行，不横向滚动
const ROW = "h-14 max-sm:grid max-sm:h-auto max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-start max-sm:gap-x-3 max-sm:gap-y-0.5 max-sm:py-3";
const CELL_MAIN = "pl-0 whitespace-normal max-sm:block max-sm:p-0";
const CELL_LINE = "whitespace-normal max-sm:col-span-2 max-sm:block max-sm:p-0 max-sm:pl-11";
const CELL_ACTION = "pr-0 text-right max-sm:col-start-2 max-sm:row-start-1 max-sm:block max-sm:p-0";
const AVATAR = "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold";

export function TeamClient({ me }: { me: Me }) {
  const router = useRouter();
  const [period, setPeriod] = useQueryParam("period", "week");
  const [role, setRole] = useQueryParam("role", "all");
  const [status, setStatus] = useQueryParam("status", "all");
  const openDialog = useOpenDialog();
  const qc = useQueryClient();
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
      if (v.kind === "disable") toast.success(`已停用：${r.releasedConversations ?? 0} 个会话退回待认领，${r.returnedTickets ?? 0} 张工单转给主负责人，没设时给账号所有者`);
      if (v.kind === "enable") toast.success("已重新启用，管哪些店、权限保持不变");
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
  const people = (d?.members ?? []).filter((m) => m.status === "active" && m.role !== "admin" ? true : m.handled.segments > 0);
  const roleCounts = { admin: 0, lead: 0, agent: 0 };
  d?.members.forEach((m) => m.status === "active" && (roleCounts[m.role] += 1));
  const pendingInvites = d?.invitations.filter((i) => i.status === "pending").length ?? 0;
  const total = d?.members.reduce((acc, m) => acc + m.handled.segments, 0) ?? 0;
  const shownMembers = (d?.members ?? []).filter((m) => (role === "all" || m.role === role) && (status === "all" || m.status === status));
  const shownInvites = status === "all" || status === "invited" ? (d?.invitations ?? []).filter((i) => role === "all" || i.role === role) : [];
  const periodLabel = PERIODS.find((p) => p.value === period)?.label;

  const memberActions = (m: MemberRow) => {
    const list: MoreAction[] = [{ label: "改店铺和权限", run: () => router.push(`/team/${m.membershipId}`) }];
    list.push({ label: "重置密码", run: () => askConfirm({ kind: "reset", id: m.membershipId, name: m.name }) });
    if (m.status !== "active") list.push({ label: "重新启用", run: () => act.mutate({ kind: "enable", id: m.membershipId }) });
    else if (m.membershipId !== me.active.membershipId) list.push({ label: "停用", destructive: true, run: () => askConfirm({ kind: "disable", id: m.membershipId, name: m.name }) });
    return list;
  };

  const firstMember = shownMembers.find((m) => m.role !== "admin");
  const filtered = role !== "all" || status !== "all";
  const clearFilters = () => {
    setRole("all");
    setStatus("all");
  };

  return (
    <PageScroll>
      <PageActions>
        <Button data-tour="team-invite" onClick={() => openDialog("invite")}>
          <UserPlusIcon />
          邀请成员
        </Button>
      </PageActions>
      <PageHeader title="团队与权限" facts={d ? <Facts items={[`${d.stats.activeCount} 名成员`, `${pendingInvites} 个邀请待接受`, `席位 ${d.seats.used} / ${d.seats.limit}`]} /> : " "}>
        <Button variant="outline" size="sm" className="rounded-full pointer-coarse:h-11" onClick={() => openDialog("permissions")}>
          <TableIcon />
          权限表
        </Button>
        <MoreMenu variant="outline" className="rounded-full" label="团队更多操作" actions={[{ label: "登录记录", icon: LogInIcon, run: () => openDialog("logins") }]} />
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
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Panel aria-labelledby="team-members-title" className="pb-2">
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pb-4">
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <h2 id="team-members-title" className="type-section-title">
                      成员
                    </h2>
                    <span className="text-sm text-muted-foreground tabular-nums">
                      {shownMembers.length} 人{shownInvites.length ? ` · ${shownInvites.length} 个邀请` : ""}
                    </span>
                  </div>
                  <p className={NOTE}>点一个人，改 TA 管哪些店、每个模块能做什么。</p>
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
                      <TableHead className="w-20">角色</TableHead>
                      <TableHead>管哪些店</TableHead>
                      <TableHead>权限</TableHead>
                      <TableHead className="w-24">状态</TableHead>
                      <TableHead className="w-10 pr-0">
                        <span className="sr-only">操作</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="max-sm:block">
                    {shownMembers.map((m) => {
                      const p = permText(m);
                      return (
                        <TableRow key={m.membershipId} className={cn(ROW, "state-layer cursor-pointer")} onClick={() => router.push(`/team/${m.membershipId}`)}>
                          <TableCell className={CELL_MAIN}>
                            <div className="flex items-start gap-3 sm:items-center">
                              <PersonAvatar name={m.name} className={cn(m.status === "disabled" && "opacity-50 grayscale")} />
                              <div className="min-w-0 sm:min-w-44 sm:max-w-64">
                                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium">
                                  <Link href={`/team/${m.membershipId}`} data-tour={m === firstMember ? "team-member" : undefined} className="focus-ring min-w-0 rounded-sm [overflow-wrap:anywhere]" onClick={(e) => e.stopPropagation()}>
                                    {m.name}
                                  </Link>
                                  {m.isOwner && <Badge tone="info">账号所有者</Badge>}
                                </p>
                                <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground">{m.email}</p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className={CELL_LINE}>{ROLE_LABEL[m.role]}</TableCell>
                          <TableCell className={CELL_LINE}>
                            {rangeText(m.role, m, d.shops)}
                            <span className="text-xs text-muted-foreground tabular-nums sm:block"> {m.role === "admin" ? d.shops.filter(isLive).length : d.shops.filter((s) => isLive(s) && m.shopIds.includes(s.id)).length} 家店</span>
                          </TableCell>
                          <TableCell className={CELL_LINE}>
                            <span className={cn(p.sub && "font-medium text-(--semantic-color-text-link)")}>{p.main}</span>
                            {p.sub && <span className="text-xs text-muted-foreground sm:block"> {p.sub}</span>}
                          </TableCell>
                          <TableCell className={cn(CELL_LINE, "sm:whitespace-nowrap")}>{statusText(m)}</TableCell>
                          <TableCell className={CELL_ACTION} onClick={(e) => e.stopPropagation()}>
                            {!m.isOwner && <MoreMenu label={`${m.name} 更多操作`} actions={memberActions(m)} />}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {shownInvites.map((inv) => {
                      const invStatus = inv.status === "expired" || new Date(inv.expiresAt) < new Date() ? "邀请已过期" : `待接受 · ${inTz(inv.expiresAt, me.active.timezone, "MM-dd")} 到期`;
                      const invPerm = permText({ ...inv, legacyLead: false });
                      return (
                        <TableRow key={inv.id} className={ROW}>
                          <TableCell className={CELL_MAIN}>
                            <div className="flex items-start gap-3 sm:items-center">
                              <span aria-hidden className={cn(AVATAR, "bg-well font-normal text-muted-foreground")}>
                                {inv.email.slice(0, 1)}
                              </span>
                              <div className="min-w-0 sm:min-w-44 sm:max-w-64">
                                <p className="font-medium [overflow-wrap:anywhere]">{inv.email}</p>
                                <p className="text-xs text-muted-foreground">
                                  {inv.invitedByName ? `${inv.invitedByName} 邀请` : "邀请"} · {relative(inv.createdAt)}
                                </p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className={CELL_LINE}>{ROLE_LABEL[inv.role]}</TableCell>
                          <TableCell className={CELL_LINE}>{rangeText(inv.role, inv, d.shops)}</TableCell>
                          <TableCell className={CELL_LINE}>
                            {invPerm.main}
                            {invPerm.sub && <span className="text-xs text-muted-foreground sm:block"> {invPerm.sub}</span>}
                          </TableCell>
                          <TableCell className={CELL_LINE}>{invStatus}</TableCell>
                          <TableCell className={CELL_ACTION}>
                            <MoreMenu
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

            <Panel aria-label="处理量与响应">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[1.875rem] leading-tight font-semibold tabular-nums">{total}</p>
                  <p className="text-sm text-muted-foreground">{periodLabel}人工处理会话段 · {inTz(d.stats.periodStart, me.active.timezone, "MM-dd")} 起</p>
                </div>
                <FilterSelect label="统计周期" value={period} fallback="week" onChange={setPeriod} options={PERIODS} />
              </div>
              {/* 三项统计并成一个属性块：标签在上、数在下，列之间只靠留白 */}
              <PropGrid cols={3} className="mt-group border-t border-line pt-group">
                <Prop label="在线" numeric>
                  <span className="text-xl font-semibold">
                    {d.stats.onlineCount} / {d.stats.activeCount}
                  </span>{" "}
                  <span className="font-medium">人</span>
                  <span className="mt-0.5 block type-note">
                    <Facts items={[`已启用 ${d.stats.activeCount} 人`, d.stats.disabledCount ? `${d.stats.disabledCount} 人停用` : null]} />
                  </span>
                </Prop>
                <Prop
                  label={
                    <span className="inline-flex items-center gap-1">
                      人工首响中位
                      <HintIcon label="人工首响中位的口径">买家等人工到首次人工回复，含平台后台回复，只累计工作时段</HintIcon>
                    </span>
                  }
                  numeric
                >
                  <span className="text-xl font-semibold">{duration(d.stats.firstReplyMedianSec)}</span>
                </Prop>
                <Prop label="最长待认领" numeric hint="当前排队最久的会话">
                  <span className="text-xl font-semibold">{d.stats.longestWaitingSec === null ? "—" : duration(d.stats.longestWaitingSec)}</span>
                </Prop>
              </PropGrid>
              {people.length === 0 ? (
                <div className="mt-group border-t border-line pt-group">
                  <EmptyState icon={HeadsetIcon} title="这个周期还没有人工处理的会话" description="成员认领并回复会话后，这里按人显示处理量。" />
                </div>
              ) : (
                <HandledBars people={people} />
              )}
            </Panel>
          </div>

          <div className="contents lg:grid lg:gap-4">
            <HeadsPanel team={d} />
            <Panel as="div" className="flex min-w-0 flex-col">
              <section aria-labelledby="team-roles-title">
                <h2 id="team-roles-title" className="type-section-title">
                  角色
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">{`${d.stats.activeCount} 人 + ${pendingInvites} 个邀请 · 角色只给默认权限，每个人可以再单独调`}</p>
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
                    <h2 id="team-recent-title" className="type-section-title">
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
        </div>
      )}
      <InviteDialog me={me} shops={d?.shops} />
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

"use client";

// 成员编辑页（PAGE-TEAM-MEMBER）：最上面管哪些店，下面十个模块一行一档，右边（手机在最下面）实时列保存后的变化
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckIcon, RotateCcwIcon, TriangleAlertIcon, UserXIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/contracts/auth";
import { ownLangs } from "@/contracts/reception";
import type { MemberRow, MembersResponse, UpdateMemberBody } from "@/contracts/team";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { PersonAvatar } from "@/components/common/person-avatar";
import { EmptyState, ErrorState, LoadingRows, PageHeader, PageScroll, Panel } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { api, errorText } from "@/lib/api";
import { adjustedModules, defaultLevels, MODULES, ROLE_LABEL, type Levels, type Role } from "@/lib/permissions";
import { canHead, cellName, isLive, marketName, PLATFORM_LABEL, shopIdsOf, type Cell, type ScopeShop } from "@/lib/scope";
import { cn } from "@/lib/utils";
import { useLeaveGuard } from "../../reception/reception-frame";
import { LANG_LABEL } from "../../wb/wb-shared";
import { FixedList, LevelsEditor, NOTE, ScopeEditor, scopeDraft, type ScopeDraft } from "../team-access";

const NOBODY = "none";
const BACK = { href: "/team", label: "团队与权限" };

export function MemberClient({ me, id }: { me: Me; id: string }) {
  const data = useQuery({ queryKey: ["members", "week"], queryFn: () => api.get<MembersResponse>("/api/v1/members?period=week"), refetchOnWindowFocus: false });
  const m = data.data?.members.find((x) => x.membershipId === id);
  if (data.data && m) return <MemberEditor key={m.membershipId} me={me} m={m} team={data.data} />;
  return (
    <PageScroll>
      <PageHeader title="成员" back={BACK} />
      <Panel>
        {data.isError ? (
          <ErrorState error={data.error} onRetry={() => data.refetch()} />
        ) : data.isPending ? (
          <LoadingRows />
        ) : (
          <EmptyState
            icon={UserXIcon}
            title="没有这位成员"
            description="TA 可能已离开这个商户。"
            action={
              <Button asChild variant="outline">
                <Link href="/team">回团队与权限</Link>
              </Button>
            }
          />
        )}
      </Panel>
    </PageScroll>
  );
}

type Draft = { role: Role; legacyLead: boolean; scope: ScopeDraft; levels: Levels };

function MemberEditor({ me, m, team }: { me: Me; m: MemberRow; team: MembersResponse }) {
  const qc = useQueryClient();
  const router = useRouter();
  const { shops, heads, members } = team;
  const live = shops.filter(isLive);
  const [saved] = useState<Draft>(() => ({ role: m.role, legacyLead: m.legacyLead, scope: scopeDraft(m, shops), levels: m.levels }));
  const [d, setD] = useState(saved);
  const [heirs, setHeirs] = useState<Partial<Record<Cell, string>>>({});
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<Role>("lead");
  const changesRef = useRef<HTMLElement>(null);
  const locked = m.isOwner || m.membershipId === me.active.membershipId;
  const fixed = d.role === "admin";
  const custom = adjustedModules(d.role, d.levels, d.legacyLead);

  const withRole = (role: Role): Draft => {
    const back = role === m.role;
    return { ...d, role, legacyLead: back && m.legacyLead, levels: back ? m.levels : defaultLevels(role) };
  };
  /** 单独调过、换角色后值会变的项 */
  const resetsFor = (role: Role) => {
    const to = withRole(role).levels;
    return custom.filter((x) => to[x.id] !== d.levels[x.id]).map((x) => ({ x, to: x.levels[to[x.id] - 1].name }));
  };
  const pickRole = (role: Role) => {
    if (role === d.role) return;
    if (!fixed && resetsFor(role).length > 0) return setAsked(role), setAsking(true);
    setD(withRole(role));
  };

  // 保存后有什么变化
  const idsOf = (x: Draft) => (x.role === "admin" ? shops.map((s) => s.id) : shopIdsOf(x.scope, shops));
  const [wasIds, nowIds] = [idsOf(saved), idsOf(d)];
  const was = live.filter((s) => wasIds.includes(s.id));
  const now = live.filter((s) => nowIds.includes(s.id));
  const gained = now.filter((s) => !was.includes(s));
  const lost = was.filter((s) => !now.includes(s));
  const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
  const roleChanged = d.role !== m.role;
  const rangeChanged = gained.length + lost.length > 0 || (!fixed && (!same(d.scope.cells, saved.scope.cells) || !same(d.scope.plus, saved.scope.plus) || !same(d.scope.minus, saved.scope.minus)));
  const moved = MODULES.filter((x) => d.levels[x.id] !== saved.levels[x.id]);
  const langs = (list: ScopeShop[]) => ownLangs([...new Set(list.map((s) => s.market))]);
  const headCells = heads.filter((h) => h.membershipId === m.membershipId && h.ok).map((h) => h.cell);
  const vacant = headCells.filter((c) => !canHead({ role: d.role, shopIds: nowIds, tickets: d.levels.tickets }, c, shops));
  const count = Number(roleChanged) + Number(rangeChanged) + moved.length;
  const heirsOf = (c: Cell) =>
    members
      .filter((x) => x.membershipId !== m.membershipId && x.status === "active" && canHead({ role: x.role, shopIds: x.shopIds, tickets: x.levels.tickets }, c, shops))
      .sort((a, b) => Number(a.role === "admin") - Number(b.role === "admin"));

  const save = useMutation({
    mutationFn: () => {
      const picked = Object.fromEntries(vacant.flatMap((c) => (heirs[c] ? [[c, heirs[c]]] : [])));
      const body: UpdateMemberBody = { role: d.role, ...(fixed ? {} : { scope: d.scope, levels: d.levels }), heirs: picked };
      return api.patch(`/api/v1/members/${m.membershipId}`, body);
    },
    onSuccess: async () => {
      toast.success(`已保存 ${m.name} 的改动，立即生效`);
      await Promise.all([qc.invalidateQueries({ queryKey: ["members"] }), qc.invalidateQueries({ queryKey: ["me"] })]);
      router.push("/team");
    },
    onError: (e) => toast.error("没有保存", { description: errorText(e) }),
  });
  const guard = useLeaveGuard(count > 0 && !save.isSuccess);
  const shopList = (list: ScopeShop[]) => list.map((s) => `${s.name}（${marketName(s.market)} ${PLATFORM_LABEL[s.platform]}）`).join("、");
  const resets = resetsFor(asked);
  const why = m.isOwner ? "账号所有者固定是管理员；要改，先在商户设置里转让所有权。" : locked ? "这是你自己的账号，不能给自己改权限，要改请另一位管理员操作。" : "要限制，先把角色改成组长或员工。";

  return (
    <PageScroll>
      <PageHeader
        title={m.name}
        back={BACK}
        facts={[m.email, m.status === "disabled" && "已停用，重新启用后按这里的设置生效"].filter(Boolean).join(" · ")}
      >
        {locked ? (
          <span className="text-sm">
            {ROLE_LABEL[m.role]}
            {m.isOwner && "（账号所有者）"}
          </span>
        ) : (
          <label className="flex items-center gap-2 text-sm">
            <PersonAvatar name={m.name} />
            角色
            <Select value={d.role} onValueChange={(v) => pickRole(v as Role)}>
              <SelectTrigger className="w-28 pointer-coarse:h-11" aria-label="角色">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["admin", "lead", "agent"] as const).map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        )}
      </PageHeader>

      <div className={cn("grid grid-cols-1 items-start gap-4", !locked && "lg:grid-cols-[minmax(0,1fr)_20rem]")}>
        <div className="grid min-w-0 gap-4">
          {fixed ? (
            <Panel>
              <h2 className="type-section-title">全部店铺，全部权限</h2>
              <p className="mt-1 max-w-prose text-sm text-pretty">
                管理员固定管全部 {live.length} 家店，以后新接的也包括在内；每个模块都是最高档，不能逐项调。{why}
              </p>
              {headCells.length > 0 && <p className="mt-2 text-sm">主负责人：{headCells.map(cellName).join("、")}</p>}
              <FixedList className="mt-4 border-t border-line pt-3" />
            </Panel>
          ) : (
            <>
              <Panel aria-labelledby="member-scope">
                <h2 id="member-scope" className="type-section-title">
                  管哪些店
                </h2>
                <p className={cn(NOTE, "mb-2 text-pretty")}>对下面所有模块生效。勾一格，就包含那个国家、那个平台的店，以后在那里新接的店自动归进来。</p>
                <ScopeEditor value={d.scope} onChange={(scope) => setD({ ...d, scope })} shops={shops} headCells={headCells} />
              </Panel>

              <Panel aria-labelledby="member-levels" className="@container">
                <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <div className="min-w-0">
                    <h2 id="member-levels" className="type-section-title">
                      每个模块能做什么
                    </h2>
                    <p className={NOTE}>{custom.length ? `${custom.length} 项和${ROLE_LABEL[d.role]}默认不同` : `现在都是${ROLE_LABEL[d.role]}默认`}</p>
                  </div>
                  {custom.length > 0 && (
                    <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => setD({ ...d, levels: defaultLevels(d.role, d.legacyLead) })}>
                      <RotateCcwIcon />
                      全部恢复默认
                    </Button>
                  )}
                </div>
                <LevelsEditor role={d.role} legacyLead={d.legacyLead} levels={d.levels} onChange={(levels) => setD({ ...d, levels })} />
                <FixedList className="border-t border-border pt-3" />
              </Panel>
            </>
          )}
        </div>

        {!locked && (
          <section ref={changesRef} aria-label="保存后有什么变化" className="min-w-0 lg:sticky lg:top-0">
            <Panel as="div" aria-live="polite" className="grid gap-4">
              <h2 className="type-section-title">保存后有什么变化</h2>
              {count === 0 && <p className="text-sm text-muted-foreground">还没有改动。</p>}
              {roleChanged && (
                <Item name="角色">
                  {ROLE_LABEL[m.role]} → {ROLE_LABEL[d.role]}
                </Item>
              )}
              {rangeChanged && (
                <Item name="管哪些店">
                  <p className="tabular-nums">
                    {was.length} 家 → {now.length} 家{now.length === 0 && "。没有店，会话、工单和数据都会是空的"}
                  </p>
                  {gained.length > 0 && <p>多看到：{gained.length === live.length ? "全部店铺" : shopList(gained)}</p>}
                  {lost.length > 0 && <p>少看到：{shopList(lost)}。手上没处理完的会话和工单仍能打开、处理完</p>}
                  {gained.length + lost.length === 0 && <p>能看的店不变，只是归入方式变了</p>}
                  {!same(langs(was), langs(now)) && <p>知识库语种：{langs(now).map((l) => LANG_LABEL[l] ?? l).join("、") || "没有"}</p>}
                </Item>
              )}
              {moved.map((x) => {
                const [a, b] = [saved.levels[x.id], d.levels[x.id]];
                const ops = x.levels.slice(Math.min(a, b), Math.max(a, b)).flatMap((l) => l.adds);
                return (
                  <Item key={x.id} name={x.name}>
                    <p>
                      {x.levels[a - 1].name} → {x.levels[b - 1].name}
                    </p>
                    <p className="text-muted-foreground">
                      {b > a ? "多出：" : "收走："}
                      {ops.join("；")}
                    </p>
                  </Item>
                );
              })}
              {vacant.length > 0 && (
                <div className="grid gap-2.5 rounded-md bg-(--semantic-color-feedback-warning-soft) p-3 text-sm">
                  <p className="flex items-start gap-2 font-medium">
                    <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-(--semantic-color-feedback-warning)" aria-hidden />
                    {vacant.length} 格会没有主负责人，可以现在选人接替
                  </p>
                  {vacant.map((c) => (
                    <label key={c} className="grid gap-1">
                      {cellName(c)}
                      <Select value={heirs[c] ?? NOBODY} onValueChange={(v) => setHeirs({ ...heirs, [c]: v === NOBODY ? undefined : v })}>
                        <SelectTrigger size="sm" className="w-full bg-card pointer-coarse:h-11" aria-label={`${cellName(c)}由谁接替`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NOBODY}>先不设，暂由所有者接</SelectItem>
                          {heirsOf(c).map((h) => (
                            <SelectItem key={h.membershipId} value={h.membershipId}>
                              {h.name}（{ROLE_LABEL[h.role]}）
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </label>
                  ))}
                </div>
              )}
              <div className="flex gap-2 border-t border-line pt-4">
                <Button className="flex-1 pointer-coarse:h-11" disabled={count === 0 || save.isPending} onClick={() => save.mutate()}>
                  {save.isPending ? <Spinner /> : <CheckIcon />}
                  保存
                </Button>
                <Button variant="outline" className="pointer-coarse:h-11" disabled={count === 0 || save.isPending} onClick={() => (setD(saved), setHeirs({}))}>
                  撤回改动
                </Button>
              </div>
            </Panel>
          </section>
        )}
      </div>
      {!locked && count > 0 && (
        <div className="sticky -bottom-18 z-10 mt-3 flex items-center gap-2 rounded-md border border-border bg-popover p-2 pl-4 shadow-float max-md:mr-16 lg:hidden">
          <span className="flex-1 text-sm">
            改了 {count} 处{vacant.length > 0 && `，${vacant.length} 格要换人`}
          </span>
          <Button size="sm" className="pointer-coarse:h-11" onClick={() => changesRef.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}>
            看变化并保存
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`改成${ROLE_LABEL[asked]}，会重置 ${resets.length} 项单独调过的权限`}
        confirmText={`改成${ROLE_LABEL[asked]}`}
        desc={
          <div className="grid gap-2">
            <ul className="grid gap-1 text-foreground">
              {resets.map(({ x, to }) => (
                <li key={x.id}>
                  {x.name}：{x.levels[d.levels[x.id] - 1].name} → {to}
                </li>
              ))}
            </ul>
            <p>
              其他模块也换成{ROLE_LABEL[asked]}的默认值，管哪些店{asked === "admin" ? "变成全部" : "不变"}。点保存前都不生效。
            </p>
          </div>
        }
        onConfirm={() => {
          setD(withRole(asked));
          setAsking(false);
        }}
      />
      {guard.dialog}
    </PageScroll>
  );
}

const Item = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div className="grid gap-0.5 text-sm [overflow-wrap:anywhere]">
    <h3 className="font-semibold">{name}</h3>
    {children}
  </div>
);

"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, DownloadIcon, LogInIcon, SendIcon } from "lucide-react";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import type { Me } from "@/contracts/auth";
import type { InviteBody, InviteResult, LoginEventRow } from "@/contracts/team";
import { MiddleTruncate } from "@/components/common/truncate";
import { useDialogParam } from "@/components/shell/global-dialogs";
import { EmptyState, ErrorState, LoadingRows } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api, errorText, newKey } from "@/lib/api";
import { inTz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { adjustedModules, defaultLevels, MODULES, type Levels } from "@/lib/permissions";
import { shopIdsOf, type ScopeShop } from "@/lib/scope";
import { FixedList, LevelsEditor, NOTE, ScopeEditor, type ScopeDraft } from "./team-access";

const ROLE_HELP = "角色给出每个模块的默认权限，下面可以再单独调。管理员固定全部店铺、全部权限。";

const EMAIL_SEP = /[\s,，;；]+/;

/** 逐行指出不合法的邮箱，如「第 1 行 abc 不是邮箱」 */
function badEmails(v: string) {
  return v.split("\n").flatMap((line, i) =>
    line
      .split(EMAIL_SEP)
      .filter(Boolean)
      .filter((e) => !z.string().email().safeParse(e).success)
      .map((e) => `第 ${i + 1} 行 ${e} 不是邮箱`),
  );
}

const inviteSchema = z.object({
  emails: z
    .string()
    .trim()
    .min(1, "至少填一个邮箱")
    .superRefine((v, ctx) => {
      const bad = badEmails(v);
      if (bad.length) ctx.addIssue({ code: "custom", message: bad.join("\n") });
    }),
  role: z.enum(["admin", "lead", "agent"]),
});
type InviteValues = z.infer<typeof inviteSchema>;

export function InviteDialog({ me, shops }: { me: Me; shops: ScopeShop[] | undefined }) {
  const { open, close } = useDialogParam("invite");
  return (
    <Dialog open={open && !!shops} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>邀请成员</DialogTitle>
          <DialogDescription>每人一条 7 天有效的邀请链接，可复制给对方，同时发到对方邮箱。</DialogDescription>
        </DialogHeader>
        <InviteForm me={me} shops={shops ?? []} close={close} />
      </DialogContent>
    </Dialog>
  );
}

// 对话框关闭时内容卸载，重新打开即全新表单
function InviteForm({ me, shops, close }: { me: Me; shops: ScopeShop[]; close: () => void }) {
  const qc = useQueryClient();
  const [result, setResult] = useState<InviteResult | null>(null);
  const [key, setKey] = useState(newKey);
  // 首次提交后才校验，之后随输入实时更新
  const form = useForm<InviteValues>({ resolver: zodResolver(inviteSchema), mode: "onSubmit", reValidateMode: "onChange", defaultValues: { emails: "", role: "agent" } });
  const role = useWatch({ control: form.control, name: "role" });
  const [scope, setScope] = useState<ScopeDraft>({ cells: [], plus: [], minus: [] });
  const [levels, setLevels] = useState<Levels>(() => defaultLevels("agent"));
  const adjusted = adjustedModules(role, levels).length;

  const send = useMutation({
    mutationFn: (v: InviteValues) =>
      api.post<InviteResult>("/api/v1/invitations", { emails: v.emails.split(EMAIL_SEP).filter(Boolean), role: v.role, ...(v.role === "admin" ? {} : { scope, levels }) } satisfies Partial<InviteBody>, key),
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ["members"] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.type === "duplicate") form.setError("emails", { message: e.problem.detail });
      else toast.error(errorText(e));
      setKey(newKey());
    },
  });

  return (
    <>
        {result ? (
          <div className="flex min-w-0 flex-col gap-3">
            <p className="text-sm">已生成 {result.items.length} 条邀请：</p>
            <ul className="flex min-w-0 flex-col divide-y divide-line border-y border-line">
              {result.items.map((i) => (
                <li key={i.id} className="flex items-center gap-2 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium [overflow-wrap:anywhere]">{i.email}</span>
                    <MiddleTruncate text={i.link} tail={10} className="text-xs text-muted-foreground" />
                    <span className="block text-xs text-muted-foreground">{inTz(i.expiresAt, me.active.timezone, "yyyy-MM-dd HH:mm")} 到期</span>
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() =>
                      navigator.clipboard
                        .writeText(i.link)
                        .then(() => toast.success(`已复制给 ${i.email} 的链接`))
                        .catch(() => toast.error("复制没有成功，请手动选中链接复制"))
                    }
                  >
                    <CopyIcon />
                    复制链接
                  </Button>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button onClick={close}>完成</Button>
            </DialogFooter>
          </div>
        ) : (
          <form id="invite-form" noValidate onSubmit={form.handleSubmit((v) => send.mutate(v))} className="flex min-h-0 flex-col gap-4">
            <FieldGroup className="scroll-y -mx-1 max-h-[62dvh] px-1">
              <Controller
                name="emails"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="invite-emails">邮箱</FieldLabel>
                    <Textarea {...field} id="invite-emails" rows={3} placeholder="一行一个，例如 dewi.p@example.com" aria-invalid={fieldState.invalid} />
                    <FieldDescription>一次最多 20 人</FieldDescription>
                    {fieldState.error && <FieldError className="whitespace-pre-line">{fieldState.error.message}</FieldError>}
                  </Field>
                )}
              />
              <Controller
                name="role"
                control={form.control}
                render={({ field }) => (
                  <Field>
                    <FieldLabel htmlFor="invite-role">角色</FieldLabel>
                    <Select value={field.value} onValueChange={(v) => {
                        field.onChange(v);
                        setLevels(defaultLevels(v as InviteValues["role"]));
                      }}
                    >
                      <SelectTrigger id="invite-role" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="agent">员工</SelectItem>
                        <SelectItem value="lead">组长</SelectItem>
                        <SelectItem value="admin">管理员</SelectItem>
                      </SelectContent>
                    </Select>
                    <FieldDescription>{ROLE_HELP}</FieldDescription>
                  </Field>
                )}
              />
              {role !== "admin" && (
                <>
                  <section aria-labelledby="invite-scope">
                    <h3 id="invite-scope" className="text-sm font-medium">
                      管哪些店 <span className="font-normal text-muted-foreground tabular-nums">已选 {shopIdsOf(scope, shops).length} 家</span>
                    </h3>
                    <p className={cn(NOTE, "mb-2")}>勾一格，就包含那个国家、那个平台的店，以后在那里新接的店自动归进来。不勾也能先邀请，之后再分配。</p>
                    <ScopeEditor value={scope} onChange={setScope} shops={shops} />
                  </section>
                  <details className="@container">
                    <summary className="focus-ring inline-block cursor-pointer rounded-sm py-1 text-sm text-(--semantic-color-text-link) pointer-coarse:py-2.5">单独调每个模块能做什么{adjusted > 0 && `（已调 ${adjusted} 项）`}</summary>
                    <LevelsEditor role={role} legacyLead={false} levels={levels} onChange={setLevels} />
                  </details>
                </>
              )}
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={close}>
                取消
              </Button>
              <Button type="submit" disabled={send.isPending}>
                {send.isPending ? <Spinner /> : <SendIcon />}
                发送邀请
              </Button>
            </DialogFooter>
          </form>
        )}
    </>
  );
}

export function PermissionsDialog() {
  const { open, close } = useDialogParam("permissions");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>权限表</DialogTitle>
          <DialogDescription>两种角色在每个模块的默认档位，每个人可以再单独调。管理员固定全部店铺、全部权限。组长和员工只对自己管的店生效。</DialogDescription>
        </DialogHeader>
        <div className="scroll-y max-h-[65dvh]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-0">模块</TableHead>
                <TableHead>组长默认</TableHead>
                <TableHead>员工默认</TableHead>
                <TableHead className="pr-0 max-md:hidden">可以调成</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {MODULES.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="pl-0 font-medium whitespace-normal">
                    {m.name}
                    {m.note && <span className="block text-xs font-normal text-muted-foreground">{m.note}</span>}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {m.levels[m.lead - 1].name}
                    {m.id === "kb" && <span className="block text-xs text-muted-foreground">按模块分权限之前就是组长的：{m.levels[2].name}</span>}
                  </TableCell>
                  <TableCell className="whitespace-normal">{m.levels[m.agent - 1].name}</TableCell>
                  <TableCell className="pr-0 whitespace-normal text-muted-foreground max-md:hidden">{m.levels.map((l) => l.name).join(" / ")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <FixedList className="mt-4" />
        </div>
      </DialogContent>
    </Dialog>
  );
}

const REASON: Record<string, string> = { bad_password: "密码错误", unknown_email: "账号不存在", locked: "已锁定", ip_blocked: "IP 不允许", disabled: "账号已停用", two_factor_failed: "验证码错误" };

export function LoginsDialog({ me }: { me: Me }) {
  const { open, close } = useDialogParam("logins");
  const [result, setResult] = useState("all");
  const [range, setRange] = useState("7d");
  const list = useQuery({ queryKey: ["login-events", result, range], queryFn: () => api.get<{ items: LoginEventRow[] }>(`/api/v1/login-events?result=${result}&range=${range}`), enabled: open });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>登录记录</DialogTitle>
          <DialogDescription>成员的登录成功与失败，含失败原因与来源 IP。</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={result} onValueChange={setResult}>
            <SelectTrigger size="sm" aria-label="按结果筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部结果</SelectItem>
              <SelectItem value="success">成功</SelectItem>
              <SelectItem value="failure">失败</SelectItem>
            </SelectContent>
          </Select>
          <Select value={range} onValueChange={setRange}>
            <SelectTrigger size="sm" aria-label="时间范围">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7d">近 7 天</SelectItem>
              <SelectItem value="30d">近 30 天</SelectItem>
              <SelectItem value="this_month">本月</SelectItem>
              <SelectItem value="last_month">上月</SelectItem>
            </SelectContent>
          </Select>
          <Button asChild variant="outline" size="sm" className="ml-auto">
            <a href={`/api/v1/login-events?result=${result}&range=${range}&format=csv`} download>
              <DownloadIcon />
              导出 CSV
            </a>
          </Button>
        </div>
        <div className="scroll-y max-h-[55dvh]">
          {list.isPending ? (
            <LoadingRows rows={4} />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : list.data.items.length === 0 ? (
            <EmptyState icon={LogInIcon} title="这段时间没有登录记录" />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>时间</TableHead>
                  <TableHead>成员</TableHead>
                  <TableHead>结果</TableHead>
                  <TableHead>IP</TableHead>
                  <TableHead>设备</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="tabular-nums">{inTz(e.createdAt, me.active.timezone)}</TableCell>
                    <TableCell>
                      <span className="block">{e.name ?? e.email}</span>
                      {e.name && <span className="block text-xs text-muted-foreground">{e.email}</span>}
                    </TableCell>
                    <TableCell className={e.result === "failure" ? "text-destructive" : undefined}>{e.result === "success" ? "成功" : `失败 · ${REASON[e.reason ?? ""] ?? "未知原因"}`}</TableCell>
                    <TableCell className="tabular-nums">{e.ip ?? "—"}</TableCell>
                    <TableCell className="max-w-48 truncate text-xs text-muted-foreground" title={e.userAgent ?? undefined}>
                      {e.userAgent ?? "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

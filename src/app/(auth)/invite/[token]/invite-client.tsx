"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { zPassword } from "@/contracts/common";
import type { InvitationPreview } from "@/contracts/team";
import { PasswordInput } from "@/components/forms/password-input";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api } from "@/lib/api";
import { ROLE_LABEL } from "@/lib/permissions";
import { AuthField, AuthHeader, AuthNotice, AuthPending, authAction } from "../../auth-parts";

const EXPIRED_TEXT: Record<string, string> = {
  expired: "邀请已过期（7 天有效）。请联系邀请你的管理员重新发送。",
  revoked: "邀请已撤销，请联系管理员重发。",
  used: "这条邀请已经接受过了，直接登录即可。",
  invalid: "邀请链接不完整或不存在，请检查邮件里的链接。",
};

const newAccount = z.object({ name: z.string().trim().min(1, "请填姓名").max(60), password: zPassword });
type NewAccount = z.infer<typeof newAccount>;

// PAGE-INVITE：账号不存在时设姓名与密码；已存在时须先以邀请邮箱登录（API-TEAM-005、API-TEAM-006）
export function InviteClient({ token }: { token: string }) {
  const router = useRouter();
  const preview = useQuery({ queryKey: ["invitation", token], queryFn: () => api.get<InvitationPreview>(`/api/v1/invitations/by-token/${encodeURIComponent(token)}`), retry: false });
  // 邀请不可用时按登录状态给出口；走 /api/auth，未登录不会被拦到登录页
  const session = useQuery({
    queryKey: ["invite-session"],
    queryFn: () => api.get<{ user: { email: string } } | null>("/api/auth/get-session"),
    enabled: preview.isError,
    retry: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const form = useForm<NewAccount>({ resolver: zodResolver(newAccount), mode: "onTouched", defaultValues: { name: "", password: "" } });

  async function accept(body: Partial<NewAccount>) {
    setError(null);
    setBusy(true);
    try {
      await api.post("/api/v1/invitations/accept", { token, ...body });
      router.replace("/wb");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : "没有接受成功，请重试。");
      setBusy(false);
    }
  }

  /** 用邀请邮箱登录：当前登录的是别的账号时先退出，登录页预填邀请邮箱，登录后回到这里 */
  async function loginAs(email: string, signOutFirst: boolean) {
    setError(null);
    setBusy(true);
    try {
      if (signOutFirst) await api.post("/api/auth/sign-out", {});
      router.push(`/login?next=${encodeURIComponent(`/invite/${token}`)}&email=${encodeURIComponent(email)}`);
    } catch (e) {
      setError(e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : "没有退出成功，请重试。");
      setBusy(false);
    }
  }

  if (preview.isPending) return <AuthPending />;
  if (preview.isError) {
    const code = preview.error instanceof ApiError ? (preview.error.problem.code ?? "invalid") : "invalid";
    return (
      <>
        <AuthHeader title="邀请不可用">{EXPIRED_TEXT[code] ?? EXPIRED_TEXT.invalid}</AuthHeader>
        {/* 登录状态还没取到时先占住按钮的位置，取到后卡片高度不变 */}
        {session.isPending ? (
          <Skeleton aria-hidden="true" className="mt-7 h-10 w-full animate-none bg-muted motion-safe:animate-pulse" />
        ) : (
          <Button asChild size="lg" className={`${authAction} mt-7`}>
            {session.data ? <Link href="/wb">进入工作台</Link> : <Link href="/login">去登录</Link>}
          </Button>
        )}
      </>
    );
  }
  const p = preview.data;
  const facts = (
    <AuthHeader title={`加入「${p.merchantName}」`}>
      {p.inviterName ? `${p.inviterName} 邀请你` : "你被邀请"}以{ROLE_LABEL[p.role]}身份加入
      {p.shopNames.length ? `，负责 ${p.shopNames.join("、")}` : ""}。邀请邮箱 {p.email}。
    </AuthHeader>
  );

  if (p.accountExists) {
    const sameUser = p.loggedInEmail?.toLowerCase() === p.email.toLowerCase();
    return (
      <>
        {facts}
        <div className="mt-7 flex flex-col gap-5">
          {!sameUser && (
            <p className="text-center text-sm text-pretty wrap-anywhere">
              {p.loggedInEmail ? `当前登录的是 ${p.loggedInEmail}，与邀请邮箱不一致。需要先退出，再用 ${p.email} 登录，登录后会回到这里。` : `这个邮箱已有 Shopilot 账号，请先用 ${p.email} 登录，登录后会回到这里。`}
            </p>
          )}
          {error && <AuthNotice tone="error">{error}</AuthNotice>}
          {sameUser ? (
            <Button size="lg" className={authAction} disabled={busy} onClick={() => accept({})}>
              {busy && <Spinner aria-hidden="true" />}
              接受邀请
            </Button>
          ) : (
            <Button size="lg" className={authAction} disabled={busy} onClick={() => loginAs(p.email, Boolean(p.loggedInEmail))}>
              {busy && <Spinner aria-hidden="true" />}
              {p.loggedInEmail ? `退出并用 ${p.email} 登录` : `用 ${p.email} 登录`}
            </Button>
          )}
        </div>
      </>
    );
  }

  return (
    <>
      {facts}
      <form onSubmit={form.handleSubmit((v) => accept(v))} noValidate className="mt-7 flex flex-col gap-5">
        <FieldGroup className="gap-4 min-[30rem]:gap-5">
          <AuthField id="email" label="邮箱" hint="账号邮箱就是邀请邮箱，不能修改。">
            <Input id="email" value={p.email} readOnly autoComplete="email" aria-describedby="email-hint" className="bg-muted text-muted-foreground" />
          </AuthField>
          <Controller
            name="name"
            control={form.control}
            render={({ field, fieldState }) => (
              <AuthField id="name" label="你的姓名" error={fieldState.error?.message}>
                <Input {...field} id="name" autoComplete="name" aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "name-error" : undefined} />
              </AuthField>
            )}
          />
          <Controller
            name="password"
            control={form.control}
            render={({ field, fieldState }) => (
              <AuthField id="password" label="设置密码" aside={<FieldDescription id="password-hint">至少 10 位</FieldDescription>} error={fieldState.error?.message}>
                <PasswordInput {...field} id="password" autoComplete="new-password" aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "password-hint password-error" : "password-hint"} />
              </AuthField>
            )}
          />
        </FieldGroup>
        {error && <AuthNotice tone="error">{error}</AuthNotice>}
        <Button type="submit" size="lg" className={authAction} disabled={busy}>
          {busy && <Spinner aria-hidden="true" />}
          创建账号并加入
        </Button>
      </form>
    </>
  );
}

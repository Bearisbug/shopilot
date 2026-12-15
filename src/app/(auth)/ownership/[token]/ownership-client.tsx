"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LogOutIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { AcceptOwnershipResult, OwnershipPreview } from "@/contracts/settings";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api, errorText } from "@/lib/api";
import { inTz } from "@/lib/format";
import { AuthHeader, AuthNotice, authAction } from "../../auth-parts";

const GONE_TEXT: Record<Exclude<OwnershipPreview["state"], "ok" | "not_recipient">, string> = {
  expired: "转让链接已过期（7 天有效）。请联系账号所有者重新发起转让。",
  used: "这个转让已经确认过了。",
  revoked: "这个链接已作废：所有者之后又发起了新的转让，请打开最新邮件里的链接。",
  invalid: "链接无效，请检查邮件里的链接是否完整。",
  not_allowed: "你已不是这个商户启用中的管理员，不能接受所有权。",
};

export function OwnershipClient({ token, preview, account }: { token: string; preview: OwnershipPreview; account: { name: string; email: string } }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const accept = useMutation({
    mutationFn: () => api.post<AcceptOwnershipResult>("/api/v1/ownership-transfers/accept", { token }),
    onSuccess: (r) => {
      qc.clear();
      toast.success(`你已成为「${r.merchantName}」的账号所有者`);
      router.replace("/settings");
    },
    onError: (e) => setError(e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : errorText(e)),
  });
  const signOut = useMutation({
    mutationFn: () => api.post("/api/auth/sign-out", {}),
    onSuccess: () => {
      qc.clear();
      router.replace(`/login?next=${encodeURIComponent(`/ownership/${token}`)}`);
    },
    onError: (e) => toast.error(errorText(e)),
  });

  if (preview.state === "ok") {
    return (
      <>
        <AuthHeader title="接受账号所有权">
          {preview.fromName} 想把「{preview.merchantName}」的账号所有权转给你。
        </AuthHeader>
        <ul className="mt-7 list-disc space-y-2 ps-5 text-sm wrap-anywhere marker:text-(--semantic-color-site-accent)">
          <li>确认后你可以改套餐、改付款方式、转让所有权、删除商户。</li>
          <li>{preview.fromName} 保留管理员身份，你的角色仍是管理员。</li>
        </ul>
        <p className="mt-3 text-sm text-muted-foreground tabular-nums">
          链接有效期至 {inTz(preview.expiresAt, preview.timezone, "yyyy-MM-dd HH:mm")}（{preview.timezone}）
        </p>
        <div className="mt-7 flex flex-col gap-2">
          {error && <AuthNotice tone="error">{error}</AuthNotice>}
          <Button size="lg" className={authAction} disabled={accept.isPending} onClick={() => accept.mutate()}>
            {accept.isPending && <Spinner aria-hidden="true" />}
            确认接受
          </Button>
          <Button asChild variant="ghost" size="lg" className={authAction}>
            <Link href="/wb">暂不处理</Link>
          </Button>
        </div>
      </>
    );
  }

  if (preview.state === "not_recipient") {
    return (
      <>
        <AuthHeader title="登录账号不是受让人">
          这个链接是发给 {preview.toName} 的，当前登录的是 {account.name}（{account.email}）。请退出后用受让人的账号登录，再打开这个链接。
        </AuthHeader>
        <div className="mt-7 flex flex-col gap-2">
          <Button size="lg" className={authAction} disabled={signOut.isPending} onClick={() => signOut.mutate()}>
            {signOut.isPending ? <Spinner aria-hidden="true" /> : <LogOutIcon aria-hidden="true" />}
            退出并换账号登录
          </Button>
          <Button asChild variant="ghost" size="lg" className={authAction}>
            <Link href="/wb">回工作台</Link>
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <AuthHeader title="链接已失效">
        {preview.merchantName ? `「${preview.merchantName}」的所有权转让：` : ""}
        {GONE_TEXT[preview.state]}
      </AuthHeader>
      <Button asChild size="lg" className={`${authAction} mt-7`}>
        <Link href="/wb">回工作台</Link>
      </Button>
    </>
  );
}

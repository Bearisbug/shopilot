"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { zPassword } from "@/contracts/common";
import { PasswordInput } from "@/components/forms/password-input";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, api } from "@/lib/api";
import { AuthField, AuthHeader, AuthNotice, authAction } from "../auth-parts";

const schema = z
  .object({ password: zPassword, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: "两次输入的密码不一致", path: ["confirm"] });
type Values = z.infer<typeof schema>;

// PAGE-RESET：令牌 30 分钟、一次性；成功后其他会话全部退出（API-AUTH-005）
export function ResetForm({ token }: { token: string }) {
  const router = useRouter();
  const [state, setState] = useState<"form" | "used" | "expired">(token ? "form" : "expired");
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), mode: "onTouched", defaultValues: { password: "", confirm: "" } });

  async function onSubmit(v: Values) {
    setFormError(null);
    try {
      await api.post("/api/v1/password/reset", { token, newPassword: v.password });
      router.replace("/login?reset=done");
    } catch (e) {
      if (e instanceof ApiError && e.status === 410) setState(e.problem.code === "used" ? "used" : "expired");
      // 令牌格式不对（被截断、手改）也是链接坏了，按失效处理；页面上没有令牌字段可标红
      else if (e instanceof ApiError && e.status === 422 && (e.problem.extra?.fields as Record<string, string> | undefined)?.token) setState("expired");
      else setFormError(e instanceof ApiError ? (e.problem.detail ?? e.problem.title) : "没有设置成功，请重试。");
    }
  }

  if (state !== "form") {
    return (
      <>
        {state === "expired" ? (
          <AuthHeader title="链接已失效">重置密码的链接 30 分钟内有效、只能用一次。请回到登录页点「忘记密码」重新申请。</AuthHeader>
        ) : (
          <AuthHeader title="链接已使用">这个重置链接已经用来设置过新密码。如需再次修改，请回到登录页点「忘记密码」重新申请。</AuthHeader>
        )}
        <Button asChild size="lg" className={`${authAction} mt-7`}>
          <Link href="/login">回到登录</Link>
        </Button>
      </>
    );
  }
  return (
    <>
      <AuthHeader title="设置新密码">设置后，其他设备上的登录会全部退出。</AuthHeader>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="mt-7 flex flex-col gap-5">
        <FieldGroup className="gap-4 min-[30rem]:gap-5">
          <Controller
            name="password"
            control={form.control}
            render={({ field, fieldState }) => (
              <AuthField id="password" label="新密码" aside={<FieldDescription id="password-hint">至少 10 位</FieldDescription>} error={fieldState.error?.message}>
                <PasswordInput {...field} id="password" autoComplete="new-password" aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "password-hint password-error" : "password-hint"} />
              </AuthField>
            )}
          />
          <Controller
            name="confirm"
            control={form.control}
            render={({ field, fieldState }) => (
              <AuthField id="confirm" label="再输一次" error={fieldState.error?.message}>
                <PasswordInput {...field} id="confirm" autoComplete="new-password" aria-invalid={fieldState.invalid} aria-describedby={fieldState.error ? "confirm-error" : undefined} />
              </AuthField>
            )}
          />
        </FieldGroup>
        {formError && <AuthNotice tone="error">{formError}</AuthNotice>}
        <Button type="submit" size="lg" className={authAction} disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner aria-hidden="true" />}
          保存新密码
        </Button>
      </form>
    </>
  );
}

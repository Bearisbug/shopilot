// FLOW-VOC 买家之声公开分享网页（REQ-OPS-002）：免登录看脱敏汇总，不在 (app) 布局里；链接不存在或已停止时沿用登录页的外壳，只说明原因与处理方法，不给内部入口（REQ-OPS-003）
import type { Metadata } from "next";
import { connection } from "next/server";
import { LoginStage } from "@/app/(auth)/login/login-stage";
import { ShareView } from "@/components/voc/share-view";
import { publicVocShare } from "@/server/voc/shares";

export const metadata: Metadata = { title: "买家之声分享", robots: { index: false, follow: false } };

const GONE = {
  missing: { title: "链接不存在", text: "这个地址找不到分享内容，可能复制时少了字符。请向发链接给你的人确认。" },
  revoked: { title: "分享已停止", text: "这个链接已停止分享，内容不再公开。要再看，请联系发链接给你的人。" },
} as const;

export default async function VocSharePage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const share = await publicVocShare(token);
  if (share.state !== "ok") {
    // 标题和说明与认证页的页头同一组类名；那个组件在带表单的客户端文件里，这页不引它
    return (
      <LoginStage>
        <div className="text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-balance wrap-anywhere">{GONE[share.state].title}</h1>
          <p className="mt-2 text-sm text-pretty wrap-anywhere text-muted-foreground">{GONE[share.state].text}</p>
        </div>
      </LoginStage>
    );
  }
  return (
    <main className="scroll-y flex h-dvh flex-col bg-background px-4 py-8 sm:px-6 sm:py-10 print:block print:h-auto print:overflow-visible! print:bg-transparent print:p-0">
      <div className="mx-auto w-full max-w-4xl min-w-0">
        <ShareView view={share.view} />
      </div>
    </main>
  );
}

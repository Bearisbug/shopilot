// FLOW-VOC 买家之声公开分享网页（REQ-OPS-002）：免登录看脱敏汇总，不在 (app) 布局里；链接不存在或已停止时只说明原因，不给内部入口
import { Link2OffIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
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
  return (
    <main className="scroll-y flex h-dvh flex-col bg-background px-4 py-8 sm:px-6 sm:py-10 print:block print:h-auto print:overflow-visible! print:bg-transparent print:p-0">
      {share.state === "ok" ? (
        <div className="mx-auto w-full max-w-4xl">
          <ShareView view={share.view} />
        </div>
      ) : (
        <div className="mx-auto my-auto flex w-full max-w-md flex-col items-center gap-2 rounded-(--semantic-radius-lg) bg-card px-6 py-12 text-center">
          <Link2OffIcon className="size-8 text-muted-foreground" aria-hidden />
          <h1 className="text-lg font-semibold">{GONE[share.state].title}</h1>
          <p className="text-sm text-muted-foreground">{GONE[share.state].text}</p>
        </div>
      )}
    </main>
  );
}

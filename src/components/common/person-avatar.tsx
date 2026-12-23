"use client";

import { useSyncExternalStore } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { defaultAvatar, subscribeAvatar } from "@/lib/default-avatar";
import { cn } from "@/lib/utils";

/**
 * 人的头像（买家、员工）：有自定义或平台头像（src）就显示它，没有或加载失败（TikTok 的 CDN 链接会过期）时用默认头像。
 * 有 src 时默认头像晚 400ms 才出，正常加载的图片不会先闪一张脸。名字由旁边的文字写出，头像本身对读屏隐藏
 */
export function PersonAvatar({ name, src, className, ...props }: { name: string; src?: string | null } & Omit<React.ComponentProps<typeof Avatar>, "children">) {
  const face = () => defaultAvatar(name);
  const fallback = useSyncExternalStore(subscribeAvatar, face, face);
  return (
    <Avatar aria-hidden="true" className={cn("after:hidden", className)} {...props}>
      {src && <AvatarImage src={src} alt="" referrerPolicy="no-referrer" className="rounded-[inherit]" />}
      <AvatarFallback key={src} delayMs={src ? 400 : undefined} className="overflow-hidden rounded-[inherit]">
        {/* eslint-disable-next-line @next/next/no-img-element -- 内联 SVG，不走图片优化 */}
        <img src={fallback} alt="" className="size-full" />
      </AvatarFallback>
    </Avatar>
  );
}

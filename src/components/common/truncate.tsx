"use client";

import { useEffect, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** 元素当前是否真的被截断（scrollWidth 大于可见宽度）；尺寸变化时重算 */
function useTruncated<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setCut(el.scrollWidth > el.clientWidth + 1);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, cut] as const;
}

/** 只在被截断时才出提示：没截断时不打开，放得下的字悬停什么也不出 */
function CutTooltip({ cut, full, children }: { cut: boolean; full: string; children: React.ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={cut && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-sm [overflow-wrap:anywhere]">
        {full}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * 末尾省略：名字、标题这类开头最要紧的文字。放不下时末尾出省略号，只有真被截断时悬停才出完整文字；
 * 父级是 flex 或 grid 时它自己带 min-w-0，能收缩。页面和卡片标题宁可换两行也不要用它。
 */
export function TruncateText({ text, className }: { text: string; className?: string }) {
  const [ref, cut] = useTruncated<HTMLSpanElement>();
  return (
    <CutTooltip cut={cut} full={text}>
      <span ref={ref} className={cn("block min-w-0 truncate", className)}>
        {text}
      </span>
    </CutTooltip>
  );
}

/**
 * 中间省略：开头相同、靠结尾区分的长串（订单号、单号、带版本的文件名、链接、邮箱）。
 * 结尾 tail 个字符始终可见，前面放不下的部分出省略号；只有真被截断时悬停才出完整值，读屏和复制拿到的是完整值。
 * 金额、状态不要用它，数字不截断。
 */
export function MiddleTruncate({ text, tail = 8, className }: { text: string; tail?: number; className?: string }) {
  const [ref, cut] = useTruncated<HTMLSpanElement>();
  const chars = Array.from(text);
  const split = Math.max(0, chars.length - tail);
  const head = chars.slice(0, split).join("");
  const end = chars.slice(split).join("");
  return (
    <CutTooltip cut={cut} full={text}>
      <span className={cn("flex min-w-0 whitespace-nowrap", className)}>
        <span className="sr-only select-none">{text}</span>
        <span ref={ref} aria-hidden className="min-w-0 truncate">
          {head}
        </span>
        <span aria-hidden className="shrink-0">
          {end}
        </span>
      </span>
    </CutTooltip>
  );
}

"use client";

import { ListFilterIcon, MessagesSquareIcon, SearchIcon, SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state-clean";
import { cn } from "@/lib/utils";
import { LIST_SEARCH_ID } from "./conversation-list";

// 图标底色沿用工作台的状态色：琥珀 = 买家在等，青 = AI，蓝 = 查找，中性 = 筛选
const TIPS = [
  { icon: MessagesSquareIcon, tone: "bg-(--semantic-color-dashboard-amber-soft) text-(--semantic-color-dashboard-amber-text)", text: "待认领的会话按买家等待时间置顶，超过接待时限的会标出警示。" },
  { icon: SparklesIcon, tone: "bg-(--semantic-color-dashboard-cyan-soft) text-(--semantic-color-dashboard-cyan-text)", text: "AI 草稿里的会话可以原样发送、改后发送或忽略。" },
  { icon: SearchIcon, tone: "bg-(--semantic-color-dashboard-blue-soft) text-(--semantic-color-dashboard-blue-text)", text: "输入买家名或订单号可跨分组查找，按回车搜索全部可见店铺。" },
  { icon: ListFilterIcon, tone: "bg-muted text-foreground/70", text: "按平台、店铺筛选会写进地址，刷新和分享链接都会保留。" },
];

const KEYS = [
  { keys: ["/"], text: "在回复框里调出快捷回复" },
  { keys: ["⌘ / Ctrl", "Enter"], text: "发送回复" },
  { keys: ["⌘ / Ctrl", "K"], text: "打开全局搜索" },
  { keys: ["Esc"], text: "清空会话栏里的搜索词" },
];

/** 还没选会话时的工作区：只在会话栏并排显示的宽度出现（窄屏这时只显示会话栏） */
export default function WorkbenchPage() {
  return (
    <section className="scroll-y min-h-0 flex-1 bg-background">
      {/* 居中一列，最宽 42rem。提示和快捷键按这一列自己的宽度排：够宽时两栏，窄了叠成一栏 */}
      <div className="@container/intro mx-auto w-full max-w-2xl px-6 pt-[min(6rem,12dvh)] pb-10">
        <EmptyState
          bare
          icon={<MessagesSquareIcon />}
          title={
            <span role="heading" aria-level={2}>
              从左侧选一个会话开始处理
            </span>
          }
          action={
            <Button variant="outline" size="sm" onClick={() => document.getElementById(LIST_SEARCH_ID)?.focus()}>
              <SearchIcon aria-hidden="true" />
              搜索买家或订单
            </Button>
          }
        />

        {/* 提示和快捷键收在一张卡里，格子之间只留一条细线（容器底色从 1px 的缝里透出来），不再逐条加框 */}
        <div className="mt-8 overflow-hidden rounded-xl bg-border shadow-field">
          <ul className="grid grid-cols-1 gap-px @xl/intro:grid-cols-2">
            {TIPS.map(({ icon: Icon, tone, text }) => (
              <li key={text} className="flex min-w-0 items-start gap-3 bg-card p-4">
                <span className={cn("grid size-7 shrink-0 place-items-center rounded-md", tone)}>
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 py-0.5 text-sm leading-6 text-foreground/80">{text}</span>
              </li>
            ))}
          </ul>
          <div className="mt-px bg-card px-4 pt-3 pb-4">
            <h3 className="text-xs font-medium text-muted-foreground">快捷键</h3>
            <dl className="mt-2.5 grid grid-cols-1 gap-x-8 gap-y-2 text-sm @xl/intro:grid-cols-2">
              {KEYS.map(({ keys, text }) => (
                <div key={text} className="flex min-w-0 items-center gap-3">
                  {/* 按键一列定宽，各行的说明左缘对齐 */}
                  <dt className="flex min-w-30 shrink-0 items-center gap-1">
                    {keys.map((k) => (
                      <kbd key={k} className="inline-flex h-6 min-w-6 items-center justify-center rounded-sm border border-(--aui-border-strong) bg-card px-1.5 font-sans text-xs font-medium whitespace-nowrap text-foreground/80">
                        {k}
                      </kbd>
                    ))}
                  </dt>
                  <dd className="min-w-0 text-foreground/80">{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}

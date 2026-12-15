"use client";

// 回复的语言版本页签（快捷回复与问答共用）：「默认」加每个已有版本一页；能加的语言按已接入店铺的站点定（versionLangs）
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { versionLangs, type QuickReplyLang } from "@/contracts/reception";
import { useTabStrip } from "@/components/knowledge/kb-tab-list";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FieldDescription } from "@/components/ui/field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMe } from "@/hooks/use-me";
import { cn } from "@/lib/utils";
import { LANG_LABEL } from "../wb/wb-shared";

// 带语言切换的弹窗用：顶边固定、高度只向下变，换语言时内容变高变矮，页签不上下移动。
// 交给 DialogContent 的 className，经 cn 覆盖通用弹窗的 top-1/2、-translate-y-1/2 和 max-h
export const LANG_DIALOG_ANCHOR =
  "top-(--dialog-top) max-h-[calc(100dvh_-_var(--dialog-top)_-_max(1rem,env(safe-area-inset-bottom)))] translate-y-0 [--dialog-top:max(1rem,env(safe-area-inset-top))] sm:[--dialog-top:max(1rem,env(safe-area-inset-top),5dvh)]";

export function LangVersionTabs({
  tab,
  onTabChange,
  langs,
  onAdd,
  onRemove,
  hasError,
  defaultContent,
  renderVariant,
  variantNote,
  className,
  barClassName,
  wrapPanels,
}: {
  /** 当前页签：default 或语言代码 */
  tab: string;
  onTabChange: (tab: string) => void;
  /** 已有版本的语言，按页签顺序 */
  langs: QuickReplyLang[];
  onAdd: (lang: QuickReplyLang) => void;
  onRemove: (lang: QuickReplyLang) => void;
  hasError: (tab: string) => boolean;
  /** 「默认」页的内容（输入框与说明） */
  defaultContent: ReactNode;
  /** 某个语言版本的输入框 */
  renderVariant: (lang: QuickReplyLang, index: number) => ReactNode;
  /** 某个语言版本输入框下的说明 */
  variantNote: (lang: QuickReplyLang) => ReactNode;
  /** 页签根容器的附加类 */
  className?: string;
  /** 语言栏容器的附加类（问答弹窗用它把底线铺满弹窗内宽） */
  barClassName?: string;
  /**
   * 把各页的内容包进调用方的容器，容器仍在页签根容器里、排在语言栏之后。
   * 问答弹窗用它做滚动区：语言栏留在滚动区外，内容怎么滚、变高变矮，页签都不动
   */
  wrapPanels?: (panels: ReactNode) => ReactNode;
}) {
  const me = useMe();
  const list = useRef<HTMLDivElement>(null);
  const strip = useTabStrip(list, langs.length, tab);
  // 店铺断开后它的语言不再能加，已有的版本照样列出、能改能删
  const addable = versionLangs(me.data?.active.markets ?? []).filter((l) => !langs.includes(l));
  const panels = (
    <>
      <TabsContent value="default" className="flex flex-col gap-2">
        {defaultContent}
      </TabsContent>
      {langs.map((l, i) => (
        <TabsContent key={l} value={l} className="flex flex-col gap-2">
          {renderVariant(l, i)}
          {/* 宽处说明与按钮同排；窄处说明独占一行，按钮落到下一行右端 */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <FieldDescription className="min-w-0 flex-1 basis-64 nth-last-2:mt-0">{variantNote(l)}</FieldDescription>
            <Button type="button" variant="ghost" size="sm" className="-me-2 ms-auto shrink-0 text-muted-foreground" onClick={() => onRemove(l)}>
              <Trash2Icon />
              删除这个版本
            </Button>
          </div>
        </TabsContent>
      ))}
    </>
  );
  return (
    <Tabs value={tab} onValueChange={onTabChange} className={cn("gap-3", className)}>
      {/* 整条栏画一根底部细线（VIS-020），当前页签的下划线压在线上；页签文字内缩，下划线与字段左缘对齐 */}
      <div className={cn("flex min-w-0 items-center gap-2 shadow-[inset_0_calc(var(--semantic-layout-hairline)_*_-1)_0_var(--border)]", barClassName)}>
        {/* 版本多时横向滚动，不显示滚动条，还有页签的一侧渐隐（RESP-016）；
            .scroll-nav 的 overscroll-behavior: contain 只留给横向：鼠标停在语言栏上滚滚轮，弹窗照常纵向滚动 */}
        <TabsList
          ref={list}
          data-hscroll="intended"
          variant="line"
          aria-label="切换语言版本"
          className="scroll-nav min-w-0 flex-1 justify-start gap-1 overflow-x-auto overscroll-y-auto! p-0 group-data-[orientation=horizontal]/tabs:h-10"
          style={strip}
        >
          {["default", ...langs].map((t) => (
            // 横向滚动的页签条连带裁掉上下外扩的焦点线，焦点线内缩（I18N-014）；下划线贴栏底、画在页签盒内，页签条不产生纵向溢出
            <TabsTrigger
              key={t}
              value={t}
              className="h-full min-w-11 flex-none rounded-none rounded-t-sm border-0 px-2 text-muted-foreground [--focus-ring-offset:-2px] before:bg-(--semantic-color-text-link) before:transition-none group-data-[orientation=horizontal]/tabs:before:bottom-0 data-[state=active]:text-(--semantic-color-text-link)"
              aria-invalid={hasError(t) || undefined}
            >
              {t === "default" ? "默认" : LANG_LABEL[t]}
              {hasError(t) && <span aria-hidden className="size-1.5 rounded-full bg-destructive" />}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* 640px 以下按钮只显示加号，把宽度让给页签；文字留在 DOM 里作按钮名 */}
        {addable.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="shrink-0 max-sm:w-8 max-sm:px-0">
                <PlusIcon />
                <span className="max-sm:sr-only">语言版本</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {addable.map((l) => (
                <DropdownMenuItem key={l} onSelect={() => onAdd(l)}>
                  {LANG_LABEL[l]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {wrapPanels ? wrapPanels(panels) : panels}
    </Tabs>
  );
}

"use client";

// 回复的语言版本页签（快捷回复与问答共用）：「默认」加每个已有版本一页；能加的语言按已接入店铺的站点定（versionLangs）
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { versionLangs, type QuickReplyLang } from "@/contracts/reception";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FieldDescription } from "@/components/ui/field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMe } from "@/hooks/use-me";
import { LANG_LABEL } from "../wb/wb-shared";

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
}) {
  const me = useMe();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    const active = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !active) return;
    const bounds = el.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    if (rect.left < bounds.left) el.scrollLeft += rect.left - bounds.left;
    if (rect.right > bounds.right) el.scrollLeft += rect.right - bounds.right;
  }, [tab, langs.length]);
  // 店铺断开后它的语言不再能加，已有的版本照样列出、能改能删
  const addable = versionLangs(me.data?.active.markets ?? []).filter((l) => !langs.includes(l));
  return (
    <Tabs value={tab} onValueChange={onTabChange} className="gap-3">
      {/* 版本多时横向滚动，不显示滚动条（RESP-016）；-ml-1.5 抵消页签内边距，「默认」与字段标题左缘对齐 */}
      <div className="flex min-w-0 items-center gap-1">
        <TabsList ref={list} data-hscroll="intended" variant="line" className="scroll-nav -ml-1.5 min-w-0 justify-start overflow-x-auto px-0">
          {["default", ...langs].map((t) => (
            <TabsTrigger key={t} value={t} className="flex-none" aria-invalid={hasError(t) || undefined}>
              {t === "default" ? "默认" : LANG_LABEL[t]}
              {hasError(t) && <span aria-hidden className="size-1.5 rounded-full bg-destructive" />}
            </TabsTrigger>
          ))}
        </TabsList>
        {addable.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="shrink-0">
                <PlusIcon />
                语言版本
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {addable.map((l) => (
                <DropdownMenuItem key={l} onSelect={() => onAdd(l)}>
                  {LANG_LABEL[l]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <TabsContent value="default" className="flex flex-col gap-2">
        {defaultContent}
      </TabsContent>
      {langs.map((l, i) => (
        <TabsContent key={l} value={l} className="flex flex-col gap-2">
          {renderVariant(l, i)}
          <div className="flex items-start justify-between gap-3">
            <FieldDescription className="min-w-0 flex-1">{variantNote(l)}</FieldDescription>
            <Button type="button" variant="ghost" size="sm" className="-mr-2 shrink-0 text-muted-foreground" onClick={() => onRemove(l)}>
              <Trash2Icon />
              删除这个版本
            </Button>
          </div>
        </TabsContent>
      ))}
    </Tabs>
  );
}

"use client";

/* eslint-disable @next/next/no-img-element -- 标志是本地 SVG 资产，原样显示 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ThemeScript } from "@/components/ds/theme-script";
import { followDsConfig } from "@/lib/ds-config";
import { useFollowTheme } from "@/lib/ds-theme";
import { cn } from "@/lib/utils";

/** 目录：分类和里面的章节，顺序就是页面从上到下的顺序 */
export const DOC_GROUPS = [
  { title: "配置", items: [["config", "全局配置"]] },
  { title: "基础", items: [["color", "颜色"], ["type", "排版"], ["radius", "圆角"], ["shadow", "投影"], ["icon", "图标"]] },
  { title: "操作", items: [["button", "按钮"], ["group", "按钮组合"], ["input", "输入与选择"], ["menu", "下拉菜单"]] },
  { title: "导航", items: [["nav", "底部导航"]] },
  { title: "展示", items: [["tag", "标签与提示"], ["avatar", "头像与标识"], ["surface", "容器"], ["modal", "模态窗口"], ["data", "数据展示"], ["chart", "图表"]] },
  { title: "动态", items: [["motion", "动效"]] },
  { title: "材质", items: [["glass", "液态玻璃用法"], ["metal", "金属轮廓"], ["liquid", "液态融合"]] },
  { title: "资源", items: [["packages", "npm 包清单"]] },
] as const;

/** 设计系统各页的外框：左侧分类目录固定，右侧内容自己滚动，目录跟着滚动位置高亮。窄于 1024 时目录变成顶部一行，横向滑动 */
export function DocShell({ page, children }: { page: "components" | "packages"; children: React.ReactNode }) {
  const main = useRef<HTMLElement>(null);
  const nav = useRef<HTMLElement>(null);
  const [active, setActive] = useState<string>(page === "packages" ? "packages" : "config");
  useEffect(followDsConfig, []);
  useFollowTheme();

  useEffect(() => {
    const el = main.current;
    if (!el || page === "packages") return;
    const sections = [...el.querySelectorAll<HTMLElement>("section[id]")];
    const sync = () => {
      // 标题过了上方四分之一就算读到这一节；滚到底时算最后一节
      const line = el.getBoundingClientRect().top + el.clientHeight / 4;
      const end = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      const now = end ? sections.at(-1) : sections.findLast((s) => s.getBoundingClientRect().top <= line);
      setActive((now ?? sections[0]).id);
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    return () => el.removeEventListener("scroll", sync);
  }, [page]);

  // 当前项在目录里被挡住时，把目录滚过去
  useEffect(() => {
    nav.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    <div className="ds flex h-dvh flex-col lg:flex-row">
      <ThemeScript />
      <aside data-enter="fade" className="flex shrink-0 flex-col border-b lg:w-60 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between gap-4 px-4 pt-4 pb-3 lg:px-6 lg:pt-6 lg:pb-4">
          <Link href="/design-system" className="focus-ring flex items-center gap-2 rounded-sm text-sm font-semibold">
            <img src="/brand/wordmark.svg" alt="Shopilot" width={272} height={64} className="h-4 w-auto in-data-[theme=dark]:hidden" />
            <img src="/brand/wordmark-reverse.svg" alt="Shopilot" width={272} height={64} className="hidden h-4 w-auto in-data-[theme=dark]:block" />
            设计系统
          </Link>
          <Link href="/ui-test" className="t-body focus-ring rounded-sm text-(--semantic-color-text-link) lg:hidden">
            UI 测试站
          </Link>
        </div>
        <nav ref={nav} aria-label="设计系统目录" data-hscroll="intended" className="scroll-nav flex min-h-0 gap-1 overflow-x-auto px-2 pb-2 lg:flex-1 lg:flex-col lg:gap-6 lg:overflow-x-hidden lg:px-6 lg:pt-2 lg:pb-8">
          {DOC_GROUPS.map((g) => (
            <div key={g.title} className="flex shrink-0 flex-col">
              <h2 className="mb-2 text-sm font-semibold max-lg:sr-only">{g.title}</h2>
              <ul className="flex lg:flex-col lg:border-l">
                {g.items.map(([id, label]) => {
                  const on = id === active;
                  const cls = cn(
                    "focus-ring block px-2 py-1 text-sm whitespace-nowrap max-lg:rounded-md lg:-ml-px lg:border-l lg:py-1.5 lg:pl-4",
                    on ? "font-medium text-foreground max-lg:bg-card lg:border-(--ui-solid)" : "text-muted-foreground hover:text-foreground lg:border-transparent lg:hover:border-muted-foreground",
                  );
                  return (
                    <li key={id}>
                      {id !== "packages" && page === "components" ? (
                        <a href={`#${id}`} aria-current={on ? "location" : undefined} className={cls}>
                          {label}
                        </a>
                      ) : (
                        <Link href={id === "packages" ? "/design-system/packages" : `/design-system#${id}`} aria-current={on ? "page" : undefined} className={cls}>
                          {label}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <main ref={main} className="scroll-y scroll-page min-h-0 min-w-0 flex-1">
        <div data-enter="page" className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-8 lg:pt-10">{children}</div>
      </main>
    </div>
  );
}

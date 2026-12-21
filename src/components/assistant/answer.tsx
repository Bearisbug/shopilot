"use client";

// 助手回答的 Markdown（DESIGN §8「悬浮助手」），沿用 Mimicset AI chat 模板的 Streamdown 管线：按块解析、写完的块不再重读，
// 还在写的末尾先压住会变样的部分（answer-markdown.ts），字按匀速淡入（pace.ts），中文标点旁的强调由 CJK 插件修正。
// 支持标题、段落、粗体、斜体、删除线、有序与无序列表（可嵌套）、引用块、分隔线、表格、行内代码与代码块（带复制）。
// 链接只有以 / 开头的站内地址可点，外部地址只显示链接文字；图片只显示说明文字；原始 HTML 当文字显示，不插进页面。
import { cjk } from "@streamdown/cjk";
import { CheckIcon, CopyIcon } from "lucide-react";
import Link from "next/link";
import { memo, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Streamdown, defaultRehypePlugins, defaultRemarkPlugins, type Components, type StreamdownProps } from "streamdown";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { blocks, closeEmphasis, prepare } from "./answer-markdown";
import { usePace } from "./pace";

type Hast = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Hast[] };
const textOf = (node?: Hast): string => (node?.type === "text" ? (node.value ?? "") : (node?.children ?? []).map(textOf).join(""));

type Props<T extends keyof React.JSX.IntrinsicElements> = ComponentProps<T> & { node?: unknown };

/** 站内地址：以 / 开头，且不是 // 或 /\（浏览器会把它们当成别的站） */
export const isInternal = (href: unknown): href is string => typeof href === "string" && /^\/(?![/\\])/.test(href);

function A({ href, children }: Props<"a">) {
  if (!isInternal(href)) return <span>{children}</span>;
  return (
    <Link href={href} className="font-medium text-(--semantic-color-text-link) underline-offset-2 hover:underline">
      {children}
    </Link>
  );
}

const CJK = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]+)/u;

/** 斜体：西文倾斜，中日文不斜，改在字下加着重点 */
function Em({ children }: Props<"em">) {
  const mark = (child: ReactNode, at: number): ReactNode =>
    typeof child === "string"
      ? child.split(CJK).map((run, i) =>
          i % 2 ? (
            <span key={`${at}-${i}`} className="ai-md__dots">
              {run}
            </span>
          ) : (
            run
          ),
        )
      : child;
  return <em>{Array.isArray(children) ? children.map(mark) : mark(children, 0)}</em>;
}

function CopyCode({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      className="state-layer focus-ring inline-flex h-7 items-center gap-1 rounded-md px-2 font-sans text-xs text-muted-foreground pointer-coarse:min-h-9"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          // 剪贴板不可用时也给反馈，用户可以手动选中复制
        }
        setCopied(true);
      }}
    >
      <span className="grid">
        <CopyIcon aria-hidden className={cn("col-start-1 row-start-1 size-3.5 transition-[opacity,scale] duration-(--motion-duration-pop)", copied && "scale-75 opacity-0")} />
        <CheckIcon aria-hidden className={cn("col-start-1 row-start-1 size-3.5 transition-[opacity,scale] duration-(--motion-duration-pop)", !copied && "scale-75 opacity-0")} />
      </span>
      {copied ? "已复制" : "复制"}
    </button>
  );
}

/** 围栏代码块：不着色，长行折行（草稿常放在这里），右上角一键复制 */
function Pre({ node }: { node?: unknown }) {
  const code = (node as Hast | undefined)?.children?.find((child) => child.tagName === "code");
  const classes = (code?.properties?.className as string[] | undefined) ?? [];
  const language = classes.find((name) => name.startsWith("language-"))?.slice(9) ?? "";
  const text = textOf(code).replace(/\n$/, "");
  return (
    <div className="ai-md__code rounded-md bg-muted">
      <div className="flex h-8 items-center justify-between gap-2 ps-3 pe-0.5 text-xs text-muted-foreground">
        <span className="truncate">{language}</span>
        <CopyCode text={text} />
      </div>
      <pre className="max-h-80 overflow-y-auto px-3 pb-2.5 font-mono text-[0.8125rem] leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere] [scrollbar-color:var(--semantic-color-border-control)_transparent] [scrollbar-width:thin]">
        <code>{text}</code>
      </pre>
    </div>
  );
}

const cell = (Tag: typeof TableHead | typeof TableCell, className: string) =>
  function Cell({ align, children }: Props<"td"> & { align?: string }) {
    return (
      <Tag style={align ? { textAlign: align as "left" } : undefined} className={cn("min-w-[5em] first:ps-0 last:pe-0", className)}>
        {children}
      </Tag>
    );
  };

const parts = {
  p: ({ children }: Props<"p">) => <p>{children}</p>,
  h1: ({ children }: Props<"h1">) => <p className="ai-md__h text-[0.9375rem]">{children}</p>,
  h2: ({ children }: Props<"h2">) => <p className="ai-md__h text-[0.9375rem]">{children}</p>,
  h3: ({ children }: Props<"h3">) => <p className="ai-md__h">{children}</p>,
  h4: ({ children }: Props<"h4">) => <p className="ai-md__h">{children}</p>,
  h5: ({ children }: Props<"h5">) => <p className="ai-md__h">{children}</p>,
  h6: ({ children }: Props<"h6">) => <p className="ai-md__h">{children}</p>,
  strong: ({ children }: Props<"strong">) => <strong className="font-semibold">{children}</strong>,
  em: Em,
  a: A,
  img: ({ alt }: Props<"img">) => (alt ? <span>{alt}</span> : null),
  pre: Pre,
  inlineCode: ({ children }: { children?: ReactNode }) => <code className="rounded-sm bg-muted px-1 py-px font-mono text-[0.8125rem]">{children}</code>,
  table: ({ children }: Props<"table">) => (
    <Table scrollLabel="表格" className="ai-md__table text-[0.8125rem] tabular-nums">
      {children}
    </Table>
  ),
  thead: ({ children }: Props<"thead">) => <TableHeader>{children}</TableHeader>,
  tbody: ({ children }: Props<"tbody">) => <TableBody>{children}</TableBody>,
  tr: ({ children }: Props<"tr">) => <TableRow>{children}</TableRow>,
  th: cell(TableHead, "h-8"),
  td: cell(TableCell, "py-1.5 align-top whitespace-normal"),
} as Components;

/* Streamdown 自带的 HTML 清洗（不带 raw，HTML 不会成为元素），选项放进函数里：Streamdown 按插件选项的文本找每块的处理器，
   直接传清洗规则每画一块都要把 2.8 KB 的规则转成文本 */
type Schema = Record<string, unknown>;
const [sanitize, schema] = defaultRehypePlugins.sanitize as unknown as [(this: unknown, options: Schema) => unknown, Schema];
function sanitizeAnswer(this: unknown) {
  return sanitize.call(this, schema);
}

const shared = {
  prefix: "sd",
  components: parts,
  plugins: { cjk },
  remarkPlugins: Object.values(defaultRemarkPlugins),
  rehypePlugins: [sanitizeAnswer, defaultRehypePlugins.undoubleClobberPrefix] as StreamdownProps["rehypePlugins"],
  remend: { handlers: [closeEmphasis] },
} satisfies Partial<StreamdownProps>;

/** 逐字淡入：样式在下面的 css 里，Streamdown 只给词打标记。写完后保留标记，去掉会让每块整段重画 */
const animated = { animation: "aiWord", duration: 420, easing: "cubic-bezier(0.22, 1, 0.36, 1)", sep: "word", stagger: 0 } as const;

/** text 没变的回答不随列表重画 */
export const Answer = memo(function AnswerView({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const { instant, released, writing, waiting } = usePace(text, streaming);
  const open = streaming || writing;
  const markdown = prepare(released, open);

  // 模型停顿时，最后一个字后面出现小光标
  const root = useRef<HTMLDivElement>(null);
  const caret = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    caret.current?.removeAttribute("data-caret");
    caret.current = waiting ? lastWritten(el) : null;
    caret.current?.setAttribute("data-caret", "");
  }, [waiting, markdown]);

  return (
    <div ref={root} className="ai-md" aria-busy={writing || undefined}>
      <style href="ai-md" precedence="default">
        {css}
      </style>
      <Streamdown {...shared} mode="streaming" isAnimating={open || !instant} animated={instant ? false : animated} parseIncompleteMarkdown={open} parseMarkdownIntoBlocksFn={blocks}>
        {markdown}
      </Streamdown>
    </div>
  );
});

/** 最后一个字所在的元素（不算按钮和隐藏的图标） */
function lastWritten(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.lastChild(); node; node = walker.previousNode())
    if (node.textContent?.trim() && !node.parentElement?.closest("style, button, [aria-hidden='true']")) return node.parentElement;
  return null;
}

/* 块间距、列表、引用、分隔线与动效；颜色全取 Shopilot 的 token，亮暗跟随主题 */
const css = /* css */ `
.ai-md { overflow-wrap: anywhere; }
.ai-md :where(p, ul, ol, blockquote, pre, hr) { margin: 0; }
.ai-md > div > :where(* + *), .ai-md :where(li, blockquote) > :where(* + *) { margin-block-start: 0.5rem; }
.ai-md p { white-space: pre-line; }
.ai-md .ai-md__h { font-weight: 600; }
.ai-md :where(ul, ol) { padding-inline-start: 1.25rem; }
.ai-md ul { list-style-type: disc; }
.ai-md ul ul { list-style-type: circle; }
.ai-md ol { list-style-type: decimal; }
.ai-md ol ol { list-style-type: lower-alpha; }
.ai-md li + li, .ai-md li > :where(ul, ol) { margin-block-start: 0.25rem; }
.ai-md li::marker { color: var(--muted-foreground); }
.ai-md ol > li::marker { font-variant-numeric: tabular-nums; }
.ai-md li.task-list-item { list-style: none; }
.ai-md li.task-list-item > input { margin-inline: -1.25rem 0.375rem; vertical-align: -0.1em; }
.ai-md blockquote { padding-inline-start: 0.75rem; border-inline-start: 2px solid var(--border); }
.ai-md hr { block-size: 0; border: 0; border-block-start: 1px solid var(--border); margin-block: 0.75rem; }
.ai-md del { color: var(--muted-foreground); }
.ai-md em { font-style: italic; }
.ai-md .ai-md__dots { font-style: normal; text-emphasis: filled dot; text-emphasis-position: under right; text-emphasis-color: var(--muted-foreground); }
.ai-md .ai-md__table { overflow-wrap: normal; }
.ai-md [data-sd-animate] { animation: ai-md-word 420ms cubic-bezier(0.22, 1, 0.36, 1) backwards; }
.ai-md [data-sd-animate-marker]::marker { animation: ai-md-marker 420ms cubic-bezier(0.22, 1, 0.36, 1) backwards; }
.ai-md [data-caret]::after { content: ""; display: inline-block; inline-size: 6px; block-size: 6px; margin-inline-start: 3px; border-radius: 1.5px; background: currentColor; vertical-align: 0.1em; opacity: 0; animation: ai-md-caret 200ms ease-out 600ms both, ai-md-pulse 1s ease-in-out 800ms infinite; }
@keyframes ai-md-word { from { opacity: 0; filter: blur(3px); } to { opacity: 1; filter: none; } }
@keyframes ai-md-marker { from { color: transparent; } }
@keyframes ai-md-caret { from { opacity: 0; } to { opacity: 1; } }
@keyframes ai-md-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) {
  .ai-md [data-sd-animate], .ai-md [data-sd-animate-marker]::marker, .ai-md [data-caret]::after { animation: none; opacity: 1; }
}
`;

"use client";

// 助手回答的 Markdown（DESIGN §8「悬浮助手」）：只认段落、列表、标题、加粗、行内代码、简单表格与站内链接，全部按文字渲染，不插 HTML。
// 链接只放行以 / 开头的站内地址，别的照原文显示；流式时每次按全文重渲染，半截的标记先当文字。
import Link from "next/link";
import { Fragment, type ReactNode } from "react";

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let n = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${n++}`;
    if (m[2]) out.push(<strong key={k} className="font-semibold">{m[2]}</strong>);
    else if (m[3]) out.push(<code key={k} className="rounded-sm bg-muted px-1 py-px font-mono text-[0.8125rem]">{m[3]}</code>);
    else if (m[5].startsWith("/") && !m[5].startsWith("//"))
      out.push(
        <Link key={k} href={m[5]} className="font-medium text-(--semantic-color-text-link) underline-offset-2 hover:underline">
          {m[4]}
        </Link>,
      );
    else out.push(m[0]);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    const key = `b${i}`;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (/^\s*([-*•]|\d+[.)、])\s+/.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)、])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)、])\s+/, ""));
      const List = ordered ? "ol" : "ul";
      blocks.push(
        <List key={key} className={ordered ? "list-decimal space-y-1 ps-5" : "list-disc space-y-1 ps-5"}>
          {items.map((t, j) => (
            <li key={j}>{inline(t, `${key}-${j}`)}</li>
          ))}
        </List>,
      );
      continue;
    }
    if (line.trim().startsWith("|") && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      blocks.push(
        <div key={key} className="overflow-x-auto">
          <table className="w-full border-collapse text-[0.8125rem] tabular-nums">
            <thead>
              <tr className="border-b border-border text-start text-muted-foreground">
                {head.map((h, j) => (
                  <th key={j} className="px-2 py-1 text-start font-medium">
                    {inline(h, `${key}-h${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, j) => (
                <tr key={j} className="border-b border-border last:border-0">
                  {r.map((c, k) => (
                    <td key={k} className="px-2 py-1">
                      {inline(c, `${key}-${j}-${k}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      blocks.push(
        <p key={key} className="font-semibold">
          {inline(heading[1], key)}
        </p>,
      );
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*([-*•]|\d+[.)、])\s+/.test(lines[i]) && !/^#{1,6}\s/.test(lines[i]) && !lines[i].trim().startsWith("|")) para.push(lines[i++]);
    if (!para.length) {
      blocks.push(<p key={key}>{inline(line, key)}</p>);
      i++;
      continue;
    }
    blocks.push(
      <p key={key}>
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(p, `${key}-${j}`)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">{blocks}</div>;
}

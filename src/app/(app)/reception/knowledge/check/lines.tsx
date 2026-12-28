// 一项内容的改前改后：逐行比，去掉的划线、加上的标加号，没变的只写条数
import { MinusIcon, PlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function ChangedLines({ label, before, after }: { label: string; before: string | null; after: string }) {
  const [was, now] = [(before ?? "").split("\n").filter((x) => x.trim()), after.split("\n").filter((x) => x.trim())];
  const plain = before === null;
  const rows = plain ? [] : [...was.filter((x) => !now.includes(x)).map((t) => ({ t, add: false })), ...now.filter((x) => !was.includes(x)).map((t) => ({ t, add: true }))];
  const same = now.filter((x) => was.includes(x)).length;
  return (
    <div className="min-w-0 text-sm">
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      {plain ? (
        <p className="leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{after}</p>
      ) : (
        <ul className="grid gap-1">
          {rows.map((r, i) => (
            <li key={i} className="flex items-start gap-2">
              {r.add ? <PlusIcon className="mt-0.5 size-4 shrink-0 text-(--console-text-success)" aria-label="加上" /> : <MinusIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-label="去掉" />}
              <span className={cn("min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]", !r.add && "text-muted-foreground line-through")}>{r.t}</span>
            </li>
          ))}
          {rows.length === 0 && <li className="text-muted-foreground">只调了先后顺序</li>}
          {rows.length > 0 && same > 0 && <li className="text-xs/5 text-muted-foreground tabular-nums">其余 {same} 行不变</li>}
        </ul>
      )}
    </div>
  );
}

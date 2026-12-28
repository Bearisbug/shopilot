"use client";

// 助手填好的确认卡（DESIGN §8「悬浮助手」）：列出要做什么，点「确认」才执行；执行后写结果和去处，没执行成写原因、可以再点。
import { CheckIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ASSISTANT_ACTION_GO, ASSISTANT_ACTION_LABEL, type AssistantActionView } from "@/contracts/assistant";

const LINK = "focus-ring rounded-sm text-(--semantic-color-text-link) hover:underline";

export function ActionCard({ a, onDecide }: { a: AssistantActionView; onDecide: (decision: "confirm" | "cancel") => Promise<AssistantActionView | void> }) {
  const router = useRouter();
  const title = useId();
  const [busy, setBusy] = useState<"confirm" | "cancel" | null>(null);
  const decide = async (d: "confirm" | "cancel") => {
    setBusy(d);
    try {
      const r = await onDecide(d);
      if (r?.status === "done" && r.result && ASSISTANT_ACTION_GO[r.kind]) router.push(r.result.link);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section aria-labelledby={title} className="rounded-lg border border-border bg-card p-3">
      <h3 id={title} className="font-medium">
        {ASSISTANT_ACTION_LABEL[a.kind]}
      </h3>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[0.8125rem] leading-[1.5]">
        {a.fields.map((f) =>
          f.long ? (
            <div key={f.label} className="col-span-2">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className="mt-0.5 max-h-48 overflow-y-auto break-words whitespace-pre-wrap [scrollbar-width:thin]">{f.value}</dd>
            </div>
          ) : (
            <div key={f.label} className="col-span-2 grid grid-cols-subgrid">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className="break-words">
                {f.link ? (
                  <Link href={f.link} className={LINK}>
                    {f.value}
                  </Link>
                ) : (
                  f.value
                )}
              </dd>
            </div>
          ),
        )}
      </dl>
      <div role="status" className="text-[0.8125rem] leading-[1.5]">
        {a.error && <p className="mt-2 text-(--semantic-color-feedback-warning)">{a.error}</p>}
        {a.status === "done" && a.result && (
          <p className="mt-3 flex items-start gap-1.5 font-medium">
            <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>
              {a.result.text}{" "}
              <Link href={a.result.link} className={LINK}>
                去看看
              </Link>
            </span>
          </p>
        )}
        {a.status === "cancelled" && <p className="mt-3 text-muted-foreground">已取消，没有执行</p>}
        {a.status === "running" && !a.error && <p className="mt-3 text-muted-foreground">点过确认，还没有结果。请到对应页面看看有没有成功。</p>}
      </div>
      {a.status === "pending" && (
        <div className="mt-3 flex items-center gap-2">
          <Button size="sm" className="pointer-coarse:h-11" disabled={!!busy} onClick={() => decide("confirm")}>
            {busy === "confirm" && <Spinner aria-hidden className="size-3.5" />}
            {ASSISTANT_ACTION_GO[a.kind] ?? "确认"}
          </Button>
          <Button size="sm" variant="ghost" className="pointer-coarse:h-11" disabled={!!busy} onClick={() => decide("cancel")}>
            取消
          </Button>
        </div>
      )}
    </section>
  );
}

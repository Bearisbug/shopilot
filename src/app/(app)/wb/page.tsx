import { ListFilterIcon, MessagesSquareIcon, SearchIcon, SparklesIcon } from "lucide-react";

const TIPS = [
  { icon: MessagesSquareIcon, text: "待认领的会话按买家等待时间置顶，超过接待时限的会标出警示。" },
  { icon: SparklesIcon, text: "AI 草稿里的会话可以原样发送、改后发送或忽略。" },
  { icon: SearchIcon, text: "输入买家名或订单号可跨分组查找，按回车搜索全部可见店铺。" },
  { icon: ListFilterIcon, text: "按平台、店铺筛选会写进地址，刷新和分享链接都会保留。" },
];

export default function WorkbenchPage() {
  return (
    <section className="flex min-h-0 flex-1 flex-col items-center justify-center bg-card p-6">
      <div className="w-full max-w-sm">
        <span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
          <MessagesSquareIcon className="size-5" aria-hidden="true" />
        </span>
        <h2 className="mt-3 text-base font-semibold">从左侧选一个会话开始处理</h2>
        <ul className="mt-3 space-y-2">
          {TIPS.map(({ icon: Icon, text }) => (
            <li key={text} className="flex gap-2 text-xs text-muted-foreground">
              <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

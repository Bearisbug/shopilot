"use client";

import { useRef, useState } from "react";
import { toast } from "@/components/ds/toast";
import { ActionButton, ButtonGroup, FilledInput, IconButton } from "@/components/ds/controls";
import { CellPair } from "@/components/ds/data";
import { Ms } from "@/components/ds/icons";
import { List, ListMotion, ListRow, ListScroll } from "@/components/ds/list";
import { Modal, ModalContent, ModalHeader } from "@/components/ds/modal";
import { ISSUE_CATEGORY_LIMIT, ISSUE_OTHER, issueCategoryBody } from "@/contracts/issues";
import { cn } from "@/lib/utils";
import { type Category, OTHER, topicCounts } from "./dashboard-tab-data";
import { addCategory, removeCategory, renameCategory, useDemo } from "./store";

const num = (n: number) => n.toLocaleString("en-US");
/** 正在改名或等确认删除的那一行 */
type Active = { id: number; mode: "rename" | "remove" } | null;

/** 名字能不能用；own 是正在改名的那一类，不和自己比 */
function problemOf(name: string, categories: readonly Category[], own?: number) {
  const r = issueCategoryBody.safeParse({ name });
  if (!r.success) return r.error.issues[0].message;
  return categories.some((c) => c.id !== own && c.name === r.data.name) ? "已有同名类别" : undefined;
}

/** 管理问题类别：新增、改名、删除，「数据」里的表和图跟着变 */
export function CategoriesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [active, setActive] = useState<Active>(null);
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setActive(null);
        onClose();
      }}
    >
      <ModalContent
        module="dashboard"
        // 有一行开着时，Esc 先收起这一行
        onEscapeKeyDown={(e) => {
          if (!active) return;
          e.preventDefault();
          setActive(null);
        }}
      >
        <Categories active={active} onActive={setActive} />
      </ModalContent>
    </Modal>
  );
}

function Categories({ active, onActive }: { active: Active; onActive: (next: Active) => void }) {
  const { categories } = useDemo();
  const counts = topicCounts(categories);
  const box = useRef<HTMLElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const full = categories.length >= ISSUE_CATEGORY_LIMIT;

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = problemOf(name, categories);
    setError(problem);
    if (problem) return;
    addCategory(name.trim());
    toast.success(`已新增类别「${name.trim()}」`, { description: "之后提取的问题会用到它，已提取的不重新归类。" });
    setName("");
    requestAnimationFrame(() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" }));
  };

  return (
    <div className="flex h-full flex-col">
      <ModalHeader title="管理问题类别" description={`AI 提取问题时只从这些类别里选；改名、删除都不会重新提取，删除的类别里的会话段归入「${ISSUE_OTHER}」。`} />
      <form noValidate onSubmit={add} className="border-b pt-5 pr-7.5 pb-4 pl-6">
        <div className="flex gap-2">
          <FilledInput
            aria-label="新类别名"
            aria-invalid={!!error || undefined}
            aria-describedby="category-hint"
            placeholder={full ? `类别已满 ${ISSUE_CATEGORY_LIMIT} 个` : "新类别名，如「保修咨询」"}
            disabled={full}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(problemOf(e.target.value, categories));
            }}
          />
          <ActionButton type="submit" icon="add" disabled={full}>
            新增
          </ActionButton>
        </div>
        <p id="category-hint" role={error ? "alert" : undefined} className={error ? "mt-2 text-xs/4.5 text-destructive" : "mt-2 text-xs/4.5 text-muted-foreground tabular-nums"}>
          {error ?? `最多 20 个字；已有 ${categories.length} / ${ISSUE_CATEGORY_LIMIT} 个类别`}
        </p>
      </form>
      <ListMotion>
        <ListScroll ref={box} role="presentation" className="scroll-y min-h-0 flex-1 overscroll-contain">
          <List aria-label="问题类别" data-list>
            {categories.map((c, i) => (
              <ListRow key={c.id} index={i} className="flex min-h-17 items-center gap-4 border-b pr-7.5 pl-6 last:border-b-0">
                <Row category={c} count={counts.get(c.id) ?? 0} mode={active?.id === c.id ? active.mode : undefined} onMode={(mode) => onActive(mode ? { id: c.id, mode } : null)} />
              </ListRow>
            ))}
          </List>
        </ListScroll>
      </ListMotion>
    </div>
  );
}

function Row({ category: c, count, mode, onMode }: { category: Category; count: number; mode?: "rename" | "remove"; onMode: (mode?: "rename" | "remove") => void }) {
  if (mode === "rename") return <Rename category={c} onDone={() => onMode()} />;
  const removing = mode === "remove";
  const note = removing ? (count ? `其中 ${num(count)} 个会话段会归入「${ISSUE_OTHER}」，不重新提取` : "这个类别下没有会话段") : `${num(count)} 个会话段${c.id === OTHER ? " · 删除类别后会话段归到这里" : ""}`;
  return (
    <>
      {/* 删掉以后会怎样要看得全，窄屏折行，不截断 */}
      <div className={cn("t-body min-w-0 flex-1 font-medium tabular-nums", removing && "[&_.truncate]:whitespace-normal")}>
        <CellPair value={removing ? `删除类别「${c.name}」？` : c.name} note={note} />
      </div>
      {c.id === OTHER ? (
        <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          <Ms name="lock" className="size-4" />
          <span>
            内置<span className="max-sm:sr-only">，不能改名或删除</span>
          </span>
        </span>
      ) : removing ? (
        <ButtonGroup size="s">
          <ActionButton tone="quiet" autoFocus onClick={() => onMode()}>
            取消
          </ActionButton>
          <ActionButton
            tone="destructive"
            onClick={() => {
              removeCategory(c.id);
              onMode();
              toast.success(`已删除类别「${c.name}」`, { description: count ? `${num(count)} 个会话段归入「${ISSUE_OTHER}」。` : undefined });
            }}
          >
            删除
          </ActionButton>
        </ButtonGroup>
      ) : (
        // 图标的右缘和上面「新增」按钮的右缘对齐
        <ButtonGroup size="m" tight className="-mr-2.25 shrink-0">
          <IconButton icon="edit" label={`给「${c.name}」改名`} onClick={() => onMode("rename")} />
          <IconButton icon="delete" label={`删除「${c.name}」`} className="text-(--ui-danger-icon)" onClick={() => onMode("remove")} />
        </ButtonGroup>
      )}
    </>
  );
}

function Rename({ category: c, onDone }: { category: Category; onDone: () => void }) {
  const { categories } = useDemo();
  const [name, setName] = useState(c.name);
  const [error, setError] = useState<string>();
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = problemOf(name, categories, c.id);
    setError(problem);
    if (problem) return;
    if (name.trim() !== c.name) {
      renameCategory(c.id, name.trim());
      toast.success(`已改名为「${name.trim()}」`);
    }
    onDone();
  };
  return (
    <form noValidate onSubmit={save} className="min-w-0 flex-1 py-3.75">
      <div className="flex items-center gap-2">
        <FilledInput
          autoFocus
          aria-label={`「${c.name}」的新名字`}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? "rename-error" : undefined}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(problemOf(e.target.value, categories, c.id));
          }}
        />
        <ActionButton type="button" tone="quiet" onClick={onDone}>
          取消
        </ActionButton>
        <ActionButton type="submit">保存</ActionButton>
      </div>
      {error && (
        <p id="rename-error" role="alert" className="mt-2 text-xs/4.5 text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

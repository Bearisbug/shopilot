// 页面快照的拼装（DESIGN §8「悬浮助手」「读当前页面」）：按优先级把几块文字拼起来，总长截到上限。优先级从高到低：
// 选中的文字、打开着的对话框与抽屉、正在操作的区块、屏幕上看得到的、要滚动才看得到的。同一行只留第一次出现的。

export type SnapshotPart = { key: "selection" | "dialog" | "focus" | "screen" | "rest"; lines: string[] };

const TITLES: Record<SnapshotPart["key"], string> = {
  selection: "选中的文字",
  dialog: "打开着的对话框或抽屉",
  focus: "正在操作的区块",
  screen: "屏幕上看得到的",
  rest: "要滚动才看得到的",
};

const ORDER: SnapshotPart["key"][] = ["selection", "dialog", "focus", "screen", "rest"];

export type ComposedSnapshot = { text: string; chars: number; parts: Array<{ key: SnapshotPart["key"]; title: string; chars: number }>; cut: number };

const len = (s: string) => [...s].length;

export function composeSnapshot(parts: SnapshotPart[], limit: number): ComposedSnapshot {
  const seen = new Set<string>();
  const out: string[] = [];
  const kept: ComposedSnapshot["parts"] = [];
  let used = 0;
  let cut = 0;
  for (const key of ORDER) {
    const lines = parts
      .filter((p) => p.key === key)
      .flatMap((p) => p.lines)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter((l) => l && !seen.has(l));
    if (!lines.length) continue;
    const head = `【${TITLES[key]}】`;
    let partChars = 0;
    const body: string[] = [];
    for (const line of lines) {
      seen.add(line);
      const room = limit - used - len(head) - 1 - partChars;
      const n = len(line) + 1;
      if (room <= 0) {
        cut += len(line);
        continue;
      }
      if (n > room) {
        body.push([...line].slice(0, room - 1).join("") + "…");
        cut += n - room;
        partChars += room;
        continue;
      }
      body.push(line);
      partChars += n;
    }
    if (!body.length) continue;
    out.push(head, ...body);
    used += len(head) + 1 + partChars;
    kept.push({ key, title: TITLES[key], chars: partChars });
  }
  const text = out.join("\n");
  return { text, chars: len(text), parts: kept, cut };
}

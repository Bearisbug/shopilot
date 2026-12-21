// 读当前页面（DESIGN §8「悬浮助手」）：提问时把主内容区与开着的对话框、抽屉里看得到的文字读下来，按优先级拼好随问题发出。
// 不读：助手自己、标了 data-assistant-skip 的区域、隐藏的元素、密码与密钥输入框。输入框只读有值的、带上它的名字。
// 图表（role="img" 并带 aria-label 的 canvas、svg、色条）没有文字节点，读它的 aria-label，记成一行「[图] …」。
import { ASSISTANT_LIMIT } from "@/contracts/assistant";
import { composeSnapshot, type ComposedSnapshot, type SnapshotPart } from "./snapshot-text";

export type PageSnapshot = ComposedSnapshot & { name: string; tab?: string; path: string; params: Record<string, string> };

const SKIP = "[data-assistant],[data-assistant-skip],script,style,noscript,template,svg,[hidden],[aria-hidden='true'],[inert]";
const BLOCK = "p,li,dt,dd,h1,h2,h3,h4,h5,h6,th,td,label,button,a,figcaption,blockquote,pre,legend,summary,caption,div,section,article,header,footer,aside,form,fieldset";
const SECRET = /pass(word|wd)?|secret|token|api.?key|app.?key|private|credential|密码|密钥|口令|验证码/i;
const REGION = "[data-assistant-region],[role='dialog'],[role='tabpanel'],[role='region'],section,article,aside,form,[data-slot='sheet-content'],[data-slot='dialog-content']";

/** 最近一次在助手以外点到或聚焦的元素：「正在操作的区块」从它往上找 */
let lastTouched: Element | null = null;
if (typeof document !== "undefined") {
  const remember = (e: Event) => {
    const t = e.target;
    if (t instanceof Element && !t.closest("[data-assistant]")) lastTouched = t;
  };
  document.addEventListener("pointerdown", remember, true);
  document.addEventListener("focusin", remember, true);
}

const isSecretField = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => {
  if (el instanceof HTMLInputElement && (el.type === "password" || el.type === "hidden")) return true;
  const hints = [el.name, el.id, el.autocomplete, el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.labels?.[0]?.textContent].filter(Boolean).join(" ");
  return SECRET.test(hints);
};

const fieldName = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) =>
  (el.labels?.[0]?.textContent ?? el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? "输入框").replace(/\s+/g, " ").trim().slice(0, 30);

type Line = { text: string; el: Element };

/** 图表的文字说明最多读几个字（趋势图会把每一天都写进去） */
const FIGURE_CHARS = 1500;
const figureLabel = (el: Element) => (el.getAttribute("role") === "img" ? (el.getAttribute("aria-label")?.replace(/\s+/g, " ").trim() ?? "") : "");

/** 一个根下看得到的文字，按块分行；表格一行一个 tr，单元格用「 | 」隔开 */
function linesOf(root: Element): Line[] {
  const out: Line[] = [];
  let cur: { key: Element; parts: string[] } | null = null;
  const flush = () => {
    if (cur && cur.parts.length) out.push({ text: cur.parts.join(" "), el: cur.key });
    cur = null;
  };
  const push = (key: Element, text: string, sep = false) => {
    if (cur?.key !== key) {
      flush();
      cur = { key, parts: [] };
    }
    cur!.parts.push(sep && cur!.parts.length ? `| ${text}` : text);
  };
  // 刚读过说明的图表：它里面的节点不再读
  let figure: Element | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (figure && node !== figure && figure.contains(node)) return NodeFilter.FILTER_REJECT;
      if (node.nodeType === Node.TEXT_NODE) return node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      const el = node as Element;
      // svg 一律不读，画成 svg 的图表除外
      if (el.matches(SKIP) && !(el.localName === "svg" && figureLabel(el) && el.getAttribute("aria-hidden") !== "true")) return NodeFilter.FILTER_REJECT;
      if ((el as HTMLElement).checkVisibility && !(el as HTMLElement).checkVisibility({ visibilityProperty: true, opacityProperty: false })) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      if (!parent) continue;
      const cell = parent.closest("td,th");
      const row = cell?.closest("tr");
      const key = row ?? parent.closest(BLOCK) ?? parent;
      push(key, node.textContent!.replace(/\s+/g, " ").trim(), !!row);
      continue;
    }
    const el = node as Element;
    const label = figureLabel(el);
    if (label) {
      figure = el;
      flush();
      out.push({ text: `[图] ${[...label].slice(0, FIGURE_CHARS).join("")}`, el });
      continue;
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el instanceof HTMLInputElement && ["checkbox", "radio", "button", "submit", "file", "range", "color"].includes(el.type)) {
        if ((el.type === "checkbox" || el.type === "radio") && el.checked) push(el, `[已选] ${fieldName(el)}`);
        continue;
      }
      const value = el instanceof HTMLSelectElement ? (el.selectedOptions[0]?.textContent ?? "") : el.value;
      if (!value.trim() || isSecretField(el)) continue;
      flush();
      out.push({ text: `「${fieldName(el)}」里填着：${value.replace(/\s+/g, " ").trim().slice(0, 500)}`, el });
    }
  }
  flush();
  return out;
}

const onScreen = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
};

/** 开着的对话框、抽屉（不含助手自己） */
const openDialogs = () => [...document.querySelectorAll("[role='dialog'],[role='alertdialog']")].filter((d) => !d.closest("[data-assistant]") && (d as HTMLElement).checkVisibility?.() !== false);

const pageTitle = () => document.title.replace(/\s*·\s*Shopilot$/, "").trim() || "当前页面";

/** 页面名：标签页标题；主标题或开着的对话框标题不同时接在后面 */
function nameOf(main: Element | null, dialogs: Element[]): string {
  const base = pageTitle();
  const dialogTitle = dialogs.at(-1)?.querySelector("h1,h2,[data-slot$='-title']")?.textContent?.trim();
  const h1 = main?.querySelector("h1")?.textContent?.trim();
  const extra = dialogTitle || (h1 && h1 !== base ? h1 : null);
  return (extra ? `${base} · ${extra}` : base).slice(0, 100);
}

/** 选中的页签：页面里第一组页签中 aria-selected 的那个 */
function tabOf(main: Element | null): string | undefined {
  const tab = main?.querySelector("[role='tablist'] [role='tab'][aria-selected='true']");
  return tab?.textContent?.replace(/\s+/g, " ").trim().slice(0, 40) || undefined;
}

/** 地址里的筛选与选中对象：查询参数，加上路径里的编号（按前一段命名，如 /wb/<编号> → wb） */
function paramsOf(): Record<string, string> {
  const out: Record<string, string> = {};
  const url = new URL(window.location.href);
  url.searchParams.forEach((v, k) => {
    if (Object.keys(out).length < 20) out[k.slice(0, 60)] = v.slice(0, 200);
  });
  const segs = url.pathname.split("/").filter(Boolean);
  segs.forEach((s, i) => {
    if (i > 0 && /^[0-9a-f-]{36}$/i.test(s)) out[segs[i - 1]] = s;
  });
  return out;
}

function capturePage(): PageSnapshot {
  const main = document.getElementById("content");
  const dialogs = openDialogs();
  const parts: SnapshotPart[] = [];
  const selection = window.getSelection();
  const selected = selection && !selection.isCollapsed && !(selection.anchorNode?.parentElement?.closest("[data-assistant]")) ? selection.toString().trim() : "";
  if (selected) parts.push({ key: "selection", lines: selected.split("\n").slice(0, 80) });
  for (const d of dialogs) parts.push({ key: "dialog", lines: linesOf(d).map((l) => l.text) });
  if (main) {
    const lines = linesOf(main);
    const region = lastTouched?.isConnected && main.contains(lastTouched) ? lastTouched.closest(REGION) : null;
    const inRegion = region && region !== main ? lines.filter((l) => region.contains(l.el)) : [];
    // 区块大到占了页面大半时不单列，免得把整页都当成「正在操作」
    const focus = inRegion.length && inRegion.length < lines.length * 0.6 ? new Set(inRegion) : new Set<Line>();
    if (focus.size) parts.push({ key: "focus", lines: [...focus].map((l) => l.text) });
    const rest = lines.filter((l) => !focus.has(l));
    parts.push({ key: "screen", lines: rest.filter((l) => onScreen(l.el)).map((l) => l.text) });
    parts.push({ key: "rest", lines: rest.filter((l) => !onScreen(l.el)).map((l) => l.text) });
  }
  const composed = composeSnapshot(parts, ASSISTANT_LIMIT.pageChars);
  return { ...composed, name: nameOf(main, dialogs), tab: tabOf(main), path: window.location.pathname + window.location.search, params: paramsOf() };
}

/** 主内容区还在加载（有 aria-busy 的区块而文字很少，或一个字都没有）时，最多等几毫秒再读 */
const SETTLE_MS = 3000;

/** 提问时读页面：页面还在加载就先等一等，免得读到一张空页 */
export async function capturePageSettled(): Promise<PageSnapshot> {
  const main = document.getElementById("content");
  const loading = () => {
    const chars = main?.innerText.trim().length ?? 0;
    return !!main && (chars === 0 || (chars < 200 && !!main.querySelector("[aria-busy='true']")));
  };
  const deadline = performance.now() + SETTLE_MS;
  while (loading() && performance.now() < deadline) await new Promise((r) => setTimeout(r, 150));
  return capturePage();
}

// 经验卡两版之间改了什么（REQ-KB-011 改前改后）：给流程图上的步骤标「改动 / 新增 / 删掉」，再逐句写给人读。
// 步骤先按正文原文配对，剩下的按前后位置配对；配上的再比分支、挂的问答、各语言话术。分支里的「跳到第几步」按配对换成新编号再比。
// 话术只比原文，不比中文释义（释义由服务端保存时补）。
import type { CardBranch, CardContent, CardStep } from "@/contracts/cards";
import type { KnowledgeMarket, QaStage } from "@/contracts/knowledge";

export type StepMark = "changed" | "added" | "removed";
export const STEP_MARK_LABEL: Record<StepMark, string> = { changed: "改动", added: "新增", removed: "删掉" };
/** 键是第几步（从 1 起） */
export type StepMarks = Partial<Record<number, StepMark>>;
export type CardDiff = { before: StepMarks; after: StepMarks; lines: string[] };
export type DiffNames = {
  qa: (id: string) => string;
  product: (id: string) => string;
  stage: (s: QaStage) => string;
  markets: (m: KnowledgeMarket[]) => string;
  lang: (l: string) => string;
};

/** 分支去向的文字：跳到第 n 步、结束、转人工、建工单 */
export function branchThen(b: Pick<CardBranch, "action" | "goto">): string {
  if (b.action === "goto") return b.goto ? `跳到第 ${b.goto} 步` : "跳到（还没选）";
  return b.action === "end" ? "结束" : b.action === "handoff" ? "转人工" : "建工单";
}
export const branchText = (b: CardBranch) => `如果${b.when} → ${branchThen(b)}`;

/** after 第 j 步（下标）配的是 before 第几步（下标） */
function pairSteps(a: CardStep[], b: CardStep[]) {
  const pair = new Map<number, number>();
  const used = new Set<number>();
  b.forEach((s, j) => {
    const i = a.findIndex((x, k) => !used.has(k) && x.text.trim() === s.text.trim());
    if (i >= 0) {
      pair.set(j, i);
      used.add(i);
    }
  });
  let last = -1;
  b.forEach((_, j) => {
    const hit = pair.get(j);
    if (hit !== undefined) {
      last = hit;
      return;
    }
    let next = a.length;
    for (let k = j + 1; k < b.length; k++) {
      const p = pair.get(k);
      if (p !== undefined) {
        next = p;
        break;
      }
    }
    const i = a.findIndex((_, k) => k > last && k < next && !used.has(k));
    if (i >= 0) {
      pair.set(j, i);
      used.add(i);
      last = i;
    }
  });
  return pair;
}

const listText = (xs: string[]) => xs.map((x) => `「${x}」`).join("、");
const sameList = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);

function stepChanges(x: CardStep, y: CardStep, gotoOf: (n: number) => number | undefined, names: DiffNames): string[] {
  const out: string[] = [];
  if (x.text.trim() !== y.text.trim()) out.push(`正文改成「${y.text.trim()}」`);
  const key = (b: CardBranch, map: (n: number) => number | undefined) => `${b.when.trim()}|${b.action}|${b.action === "goto" ? (b.goto ? (map(b.goto) ?? "gone") : 0) : ""}`;
  const xs = x.branches.map((b) => key(b, gotoOf));
  const ys = y.branches.map((b) => key(b, (n) => n));
  const addB = y.branches.filter((_, k) => !xs.includes(ys[k]));
  const dropB = x.branches.filter((_, k) => !ys.includes(xs[k]));
  if (addB.length) out.push(`加了分支 ${listText(addB.map(branchText))}`);
  if (dropB.length) out.push(`去掉分支 ${listText(dropB.map(branchText))}`);
  const addQ = y.qaIds.filter((id) => !x.qaIds.includes(id));
  const dropQ = x.qaIds.filter((id) => !y.qaIds.includes(id));
  if (addQ.length) out.push(`挂上问答 ${listText(addQ.map(names.qa))}`);
  if (dropQ.length) out.push(`去掉问答 ${listText(dropQ.map(names.qa))}`);
  const xl = new Map((x.scripts ?? []).map((s) => [s.lang, s.text.trim()]));
  const yl = new Map((y.scripts ?? []).map((s) => [s.lang, s.text.trim()]));
  const addL = [...yl.keys()].filter((l) => !xl.has(l));
  const editL = [...yl.keys()].filter((l) => xl.has(l) && xl.get(l) !== yl.get(l));
  const dropL = [...xl.keys()].filter((l) => !yl.has(l));
  if (addL.length) out.push(`加了${addL.map(names.lang).join("、")}话术`);
  if (editL.length) out.push(`改了${editL.map(names.lang).join("、")}话术`);
  if (dropL.length) out.push(`去掉${dropL.map(names.lang).join("、")}话术`);
  return out;
}

export function diffCard(a: CardContent, b: CardContent, names: DiffNames): CardDiff {
  const before: StepMarks = {};
  const after: StepMarks = {};
  const lines: string[] = [];

  if (a.title.trim() !== b.title.trim()) lines.push(`标题改成「${b.title.trim()}」`);
  if (!sameList([...a.productIds].sort(), [...b.productIds].sort())) lines.push(`适用产品改成${b.productIds.length ? b.productIds.map(names.product).join("、") : "通用（全部产品）"}`);
  if (!sameList([...a.markets].sort(), [...b.markets].sort())) lines.push(`适用站点改成${names.markets(b.markets)}`);
  if (a.stage !== b.stage) lines.push(`服务阶段从${names.stage(a.stage)}改成${names.stage(b.stage)}`);
  const addC = b.conditions.filter((c) => !a.conditions.includes(c));
  const dropC = a.conditions.filter((c) => !b.conditions.includes(c));
  if (addC.length) lines.push(`调用条件加了 ${listText(addC)}`);
  if (dropC.length) lines.push(`调用条件去掉 ${listText(dropC)}`);
  if (a.conditionMode !== b.conditionMode) lines.push(`调用条件改成${b.conditionMode === "all" ? "全部满足" : "满足任一"}`);

  const pair = pairSteps(a.steps, b.steps);
  const newNo = new Map([...pair].map(([j, i]) => [i + 1, j + 1]));
  let top = -1;
  b.steps.forEach((y, j) => {
    const i = pair.get(j);
    if (i === undefined) {
      after[j + 1] = "added";
      lines.push(`新增第 ${j + 1} 步「${y.text.trim() || "还没写"}」`);
      return;
    }
    const what = stepChanges(a.steps[i], y, (n) => newNo.get(n), names);
    if (i < top) what.unshift(`从第 ${i + 1} 步挪到这里`);
    top = Math.max(top, i);
    if (what.length) {
      before[i + 1] = "changed";
      after[j + 1] = "changed";
      lines.push(`第 ${j + 1} 步：${what.join("；")}`);
    }
  });
  a.steps.forEach((x, i) => {
    if (newNo.has(i + 1)) return;
    before[i + 1] = "removed";
    lines.push(`删掉原第 ${i + 1} 步「${x.text.trim()}」`);
  });

  const ta = (a.tips ?? "").trim();
  const tb = (b.tips ?? "").trim();
  if (ta !== tb) lines.push(tb ? (ta ? "沟通提示改了" : "加了沟通提示") : "去掉了沟通提示");
  return { before, after, lines };
}

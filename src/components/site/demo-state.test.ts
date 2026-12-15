import { describe, expect, it } from "vitest";
import { SITE_COPY } from "./content";
import { demoConversations } from "./demo-data";
import {
  buyerLang,
  conversationsIn,
  createDemoState,
  currentConversation,
  demoReducer,
  formatClock,
  formatCount,
  graphemeCount,
  INPUT_MAX,
  lastMessage,
  messageLang,
  rowStatus,
  viewCounts,
  type DemoAction,
  type DemoState,
} from "./demo-state";

const labels = { zh: { you: "你", noTranslate: SITE_COPY.zh.demo.noTranslate }, en: { you: "You", noTranslate: SITE_COPY.en.demo.noTranslate } };

function start(locale: "zh" | "en" = "zh"): DemoState {
  return createDemoState(demoConversations(locale), labels[locale]);
}

function run(s: DemoState, ...actions: DemoAction[]): DemoState {
  return actions.reduce(demoReducer, s);
}

function conv(s: DemoState, id: string) {
  const c = s.conversations.find((x) => x.id === id);
  if (!c) throw new Error(`no conversation ${id}`);
  return c;
}

const ids = (s: DemoState, view: "queue" | "mine" | "team") => conversationsIn(s, view).map((c) => c.id);

describe("初始状态", () => {
  it("筛选是我处理中、选中 c1，三个筛选的数量是 1 / 3 / 1", () => {
    const s = start();
    expect(s.view).toBe("mine");
    expect(s.selectedId).toBe("c1");
    expect(viewCounts(s)).toEqual({ queue: 1, mine: 3, team: 1 });
    expect(s.status).toBeNull();
  });

  it("列表按最后一条消息的时间倒序", () => {
    const s = start();
    expect(ids(s, "mine")).toEqual(["c1", "c3", "c5"]);
  });

  it("列表行状态：AI 草稿待审、待认领带转人工原因、同事处理中、已回复", () => {
    const s = start();
    expect(rowStatus(conv(s, "c1"))).toEqual({ kind: "draft" });
    expect(rowStatus(conv(s, "c2"))).toEqual({ kind: "queue", handoff: "买家要求人工" });
    expect(rowStatus(conv(s, "c4"))).toEqual({ kind: "team", owner: "Mei" });
    expect(rowStatus(conv(s, "c5"))).toEqual({ kind: "replied" });
  });
});

describe("发送草稿", () => {
  it("草稿消失，追加一条我方消息，原文是草稿译文，时间 10:41，标记已回复", () => {
    const before = start();
    const draft = conv(before, "c1").draft!;
    const s = run(before, { type: "sendDraft" });
    const c1 = conv(s, "c1");
    const m = lastMessage(c1)!;
    expect(c1.draft).toBeUndefined();
    expect(c1.messages).toHaveLength(2);
    expect(m).toMatchObject({ from: "agent", text: draft.text, original: draft.translation, time: "10:41", by: "你" });
    expect(m.from === "agent" && m.note).toBeFalsy();
    expect(rowStatus(c1)).toEqual({ kind: "replied" });
    expect(s.status?.key).toBe("sent");
    expect(s.focus?.target).toBe("input");
  });

  it("新消息的时间每条加一分钟，排到列表最前面", () => {
    let s = run(start(), { type: "sendDraft" }, { type: "select", id: "c5" }, { type: "input", text: "好的" }, { type: "send" });
    expect(lastMessage(conv(s, "c1"))?.time).toBe("10:41");
    expect(lastMessage(conv(s, "c5"))?.time).toBe("10:42");
    expect(ids(s, "mine")).toEqual(["c5", "c1", "c3"]);
    s = run(s, { type: "select", id: "c3" }, { type: "sendDraft" });
    expect(lastMessage(conv(s, "c3"))?.time).toBe("10:43");
    expect(ids(s, "mine")).toEqual(["c3", "c5", "c1"]);
  });
});

describe("改后发送", () => {
  it("进入编辑：草稿正文放进输入框，焦点移到输入框", () => {
    const s = run(start(), { type: "editDraft" });
    expect(s.inputs.c1).toBe(conv(s, "c1").draft!.text);
    expect(s.editing).toEqual(["c1"]);
    expect(s.focus?.target).toBe("input");
  });

  it("一个字没改就发送，等同发送草稿", () => {
    const draft = conv(start(), "c1").draft!;
    const s = run(start(), { type: "editDraft" }, { type: "send" });
    const m = lastMessage(conv(s, "c1"))!;
    expect(m).toMatchObject({ from: "agent", text: draft.text, original: draft.translation });
    expect(m.from === "agent" && m.note).toBeFalsy();
    expect(conv(s, "c1").draft).toBeUndefined();
    expect(s.editing).toEqual([]);
    expect(s.inputs.c1).toBe("");
  });

  it("改过再发送：带「示例不翻译」说明，不带原文，草稿删除", () => {
    const s = run(start(), { type: "editDraft" }, { type: "input", text: "Hai! Barang sudah dihantar pagi tadi." }, { type: "send" });
    const m = lastMessage(conv(s, "c1"))!;
    expect(m).toMatchObject({ from: "agent", text: "Hai! Barang sudah dihantar pagi tadi.", note: "示例不调用翻译，真实发送前会译成马来语。" });
    expect(m.from === "agent" && m.original).toBeFalsy();
    expect(conv(s, "c1").draft).toBeUndefined();
    expect(s.status?.key).toBe("sent");
  });

  it("不改了：退出编辑，草稿还在，输入框清空", () => {
    const s = run(start(), { type: "editDraft" }, { type: "cancelEdit" });
    expect(s.editing).toEqual([]);
    expect(s.inputs.c1).toBe("");
    expect(conv(s, "c1").draft).toBeDefined();
  });
});

describe("直接写字发送", () => {
  it("空白内容不发送，状态不变", () => {
    const s = run(start(), { type: "input", text: "   " });
    expect(demoReducer(s, { type: "send" })).toBe(s);
  });

  it("超过 2,000 字可以照常输入，但不发送", () => {
    const s = run(start(), { type: "input", text: "a".repeat(INPUT_MAX + 1) });
    expect(s.inputs.c1).toHaveLength(INPUT_MAX + 1);
    expect(demoReducer(s, { type: "send" })).toBe(s);
  });

  it("要翻译的会话带说明、不带原文，草稿一并删除", () => {
    const s = run(start(), { type: "input", text: "稍等，我查一下" }, { type: "send" });
    const m = lastMessage(conv(s, "c1"))!;
    expect(m).toMatchObject({ text: "稍等，我查一下", note: "示例不调用翻译，真实发送前会译成马来语。" });
    expect(conv(s, "c1").draft).toBeUndefined();
  });

  it("英文官网里 lang 为空的会话，发送自写内容不带说明", () => {
    const s = run(start("en"), { type: "select", id: "c5" }, { type: "input", text: "Sure, we'll add it." }, { type: "send" });
    const c5 = conv(s, "c5");
    const m = lastMessage(c5)!;
    expect(m).toMatchObject({ from: "agent", text: "Sure, we'll add it.", by: "You", time: "10:41" });
    expect(m.from === "agent" && (m.note || m.original)).toBeFalsy();
    expect(messageLang(c5, m)).toBe("en");
  });
});

describe("忽略草稿", () => {
  it("草稿删除，不追加消息，提示已忽略", () => {
    const s = run(start(), { type: "ignoreDraft" });
    expect(conv(s, "c1").draft).toBeUndefined();
    expect(conv(s, "c1").messages).toHaveLength(1);
    expect(s.status?.key).toBe("ignored");
    expect(rowStatus(conv(s, "c1"))).toEqual({ kind: "mine" });
  });
});

describe("认领", () => {
  it("认领 c2 后数量变成 0 / 4 / 1，筛选切到我处理中并保持选中 c2", () => {
    const s = run(start(), { type: "view", view: "queue" }, { type: "claim" });
    expect(viewCounts(s)).toEqual({ queue: 0, mine: 4, team: 1 });
    expect(s.view).toBe("mine");
    expect(s.selectedId).toBe("c2");
    expect(conv(s, "c2").view).toBe("mine");
    expect(s.status?.key).toBe("claimed");
    expect(s.focus?.target).toBe("input");
    expect(ids(s, "mine")[0]).toBe("c2");
  });

  it("不在待认领的会话不能认领", () => {
    const s = start();
    expect(demoReducer(s, { type: "claim" })).toBe(s);
  });
});

describe("切换筛选", () => {
  it("当前会话不在新筛选里时选中新筛选的第一个", () => {
    let s = run(start(), { type: "view", view: "team" });
    expect(s.selectedId).toBe("c4");
    s = run(s, { type: "view", view: "queue" });
    expect(s.selectedId).toBe("c2");
    s = run(s, { type: "view", view: "mine" });
    expect(s.selectedId).toBe("c1");
  });

  it("当前会话在新筛选里时保持选中", () => {
    const s = run(start(), { type: "select", id: "c3" }, { type: "view", view: "mine" });
    expect(s.selectedId).toBe("c3");
  });

  it("筛选为空时不选中任何会话", () => {
    const s = run(start(), { type: "view", view: "queue" }, { type: "claim" }, { type: "view", view: "queue" });
    expect(ids(s, "queue")).toEqual([]);
    expect(s.selectedId).toBeNull();
    expect(currentConversation(s)).toBeUndefined();
  });
});

describe("引导按钮", () => {
  it("看译文：切到我处理中、选中 c1、高亮 c1 买家消息的译文行", () => {
    const s = run(start(), { type: "view", view: "team" }, { type: "guide", guide: "translation" });
    expect(s.view).toBe("mine");
    expect(s.selectedId).toBe("c1");
    expect(s.spot).toMatchObject({ target: "translation", conversationId: "c1", messageId: "c1m1" });
  });

  it("看依据：选中第一个还有草稿的我处理中会话，并退出它的编辑", () => {
    let s = run(start(), { type: "editDraft" }, { type: "guide", guide: "citation" });
    expect(s.selectedId).toBe("c1");
    expect(s.spot).toMatchObject({ target: "citation", conversationId: "c1" });
    expect(s.editing).toEqual([]);
    s = run(start(), { type: "sendDraft" }, { type: "guide", guide: "citation" });
    expect(s.selectedId).toBe("c3");
    expect(s.spot).toMatchObject({ target: "citation", conversationId: "c3" });
  });

  it("看依据：草稿都处理完了就先重置再选 c1", () => {
    const s = run(start(), { type: "sendDraft" }, { type: "select", id: "c3" }, { type: "ignoreDraft" }, { type: "guide", guide: "citation" });
    expect(s.selectedId).toBe("c1");
    expect(conv(s, "c1").draft).toBeDefined();
    expect(conv(s, "c1").messages).toHaveLength(1);
    expect(s.status?.key).toBe("reset");
    expect(s.spot).toMatchObject({ target: "citation", conversationId: "c1" });
  });

  it("认领：c2 还在待认领时切到待认领、选中 c2、高亮并聚焦认领按钮；认领后切到我处理中选中 c2", () => {
    let s = run(start(), { type: "guide", guide: "claim" });
    expect(s.view).toBe("queue");
    expect(s.selectedId).toBe("c2");
    expect(s.spot).toMatchObject({ target: "claim", conversationId: "c2" });
    expect(s.focus?.target).toBe("claim");
    s = run(s, { type: "claim" }, { type: "view", view: "team" }, { type: "guide", guide: "claim" });
    expect(s.view).toBe("mine");
    expect(s.selectedId).toBe("c2");
    expect(s.spot).toBeNull();
  });

  it("高亮放完后清掉；同一处连点两次 seq 不同", () => {
    const a = run(start(), { type: "guide", guide: "translation" });
    const b = run(a, { type: "guide", guide: "translation" });
    expect(b.spot?.seq).not.toBe(a.spot?.seq);
    expect(run(b, { type: "spotDone" }).spot).toBeNull();
  });
});

describe("重置", () => {
  it("回到开始的样子，提示已恢复", () => {
    const initial = start();
    const s = run(initial, { type: "sendDraft" }, { type: "view", view: "queue" }, { type: "claim" }, { type: "input", text: "hi" }, { type: "reset" });
    expect(s.conversations).toEqual(initial.conversations);
    expect(s.view).toBe("mine");
    expect(s.selectedId).toBe("c1");
    expect(s.inputs).toEqual({});
    expect(s.editing).toEqual([]);
    expect(s.clock).toBe(0);
    expect(viewCounts(s)).toEqual({ queue: 1, mine: 3, team: 1 });
    expect(s.status?.key).toBe("reset");
    expect(lastMessage(conv(run(s, { type: "sendDraft" }), "c1"))?.time).toBe("10:41");
  });
});

describe("格式与语言", () => {
  it("时间从 10:41 起按分钟进位", () => {
    expect(formatClock(0)).toBe("10:41");
    expect(formatClock(19)).toBe("11:00");
  });

  it("字数用千分位", () => {
    expect(formatCount(2000)).toBe("2,000");
    expect(formatCount(0)).toBe("0");
  });

  it("字数按字素计：组合 emoji 与带组合符号的字母各算一个", () => {
    expect(graphemeCount("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}")).toBe(1);
    expect(graphemeCount("e\u0301")).toBe(1);
    expect(graphemeCount("Hai!")).toBe(4);
  });

  it("买家原话按站点标语言；带原文的我方消息是买家语言，系统消息不标", () => {
    const s = start();
    expect(["c1", "c2", "c3", "c4", "c5"].map((id) => buyerLang(conv(s, id)))).toEqual(["ms", "th", "vi", "id", "en"]);
    const c2 = conv(s, "c2");
    expect(messageLang(c2, c2.messages[0])).toBe("th");
    expect(messageLang(c2, c2.messages[1])).toBe("th");
    expect(messageLang(c2, c2.messages[3])).toBeUndefined();
  });
});

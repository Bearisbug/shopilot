// 出稿的模型回答怎么处理（§12.8「经验卡」，不用数据库）：按卡转人工但那一步没写转人工时重答一次；步骤写没写转人工的判断。
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardContent, CardStep } from "@/contracts/cards";
import type { CardOutcome } from "@/server/knowledge/card-retrieve";

const { answers, chat } = vi.hoisted(() => {
  const answers: object[] = [];
  return { answers, chat: vi.fn<(kind: string, messages: Array<{ role: string; content: string }>) => Promise<object>>(async () => ({ content: JSON.stringify(answers.shift()), model: "m", latencyMs: 10 })) };
});
vi.mock("./client", async (importOriginal) => ({ ...(await importOriginal<typeof import("./client")>()), chat }));

const { chatReply, handoffVerdict, stepHandsOff } = await import("./draft");
const { STRAY_CARD_HANDOFF } = await import("./prompts");

const step = (text: string, branches: CardStep["branches"] = []): CardStep => ({ text, branches, qaIds: [] });
const steps = [step("告诉买家订单到哪一步"), step("催仓库发货", [{ when: "买家仍不接受", action: "handoff" }]), step("仍不行就转人工核实")];
const cards = { candidates: [{ key: "K1", content: { steps } as CardContent }] } as CardOutcome;
const byCard = (n: number, over: object = {}) => ({ reply: "我请同事跟进", confidence: 0.9, handoff: true, reason: "card", insufficient: false, card: { id: "K1", step: n, action: "handoff", reason: "" }, ...over });
const ask = () => chatReply("draft", [{ role: "user", content: "{}" }], { json: true }, cards);

beforeEach(() => {
  answers.length = 0;
  chat.mockClear();
});

describe("按卡转人工", () => {
  it.each([[2], [3]])("第 %i 步写了转人工（分支或正文）：照转，只问一次模型", async (n) => {
    answers.push(byCard(n));
    const { parsed } = await ask();
    expect(chat).toHaveBeenCalledTimes(1);
    expect(parsed).toMatchObject({ handoff: true, reason: "card", card: { step: n, action: "handoff" } });
  });

  it("那一步没写转人工：带上原回答让它重答，用重答的结果", async () => {
    answers.push(byCard(1), { reply: "订单已经在路上", confidence: 0.85, handoff: false, reason: "none", card: { id: "K1", step: 1, action: "continue" } });
    const { parsed, latencyMs } = await ask();
    expect(chat.mock.calls[1][1].slice(-2)).toEqual([
      { role: "assistant", content: JSON.stringify(byCard(1)) },
      { role: "user", content: STRAY_CARD_HANDOFF },
    ]);
    expect(parsed).toMatchObject({ reply: "订单已经在路上", handoff: false, card: { action: "continue" } });
    expect(handoffVerdict(parsed, 0.6)).toBeNull();
    expect(latencyMs).toBe(20);
  });

  it("重答还是按这张卡转：转人工，原因不记经验卡", async () => {
    answers.push(byCard(1), byCard(1));
    const { parsed } = await ask();
    expect(chat).toHaveBeenCalledTimes(2);
    expect(parsed.card?.action).toBe("continue");
    expect(handoffVerdict(parsed, 0.6)).toBe("policy");
  });

  it("说按卡转却没用到候选里的卡：也重答一次", async () => {
    answers.push(byCard(1, { card: null }), { reply: "请问是哪张订单", confidence: 0.85, handoff: false, reason: "none", card: null });
    expect(handoffVerdict((await ask()).parsed, 0.6)).toBeNull();
    expect(chat).toHaveBeenCalledTimes(2);
  });
});

it.each([
  ["仍不行就转人工核实", true],
  ["不承诺保证，汇总手机与相机型号转人工", true],
  ["不要因此直接转人工", false],
  ["也不因为查不到就直接转人工", false],
  ["不要因为买家一次报了几台设备、型号多就转人工", false],
  ["买家发图片被系统自动转人工后，先看图再回应", false],
  ["请买家发订单号", false],
])("步骤正文「%s」写没写转人工：%s", (text, want) => {
  expect(stepHandsOff(step(text))).toBe(want);
});

// 周简报规则版（voc2 §7.1 兜底）：模型不可用或输出被拦下时用它；同一份事实包输出固定。
import { describe, expect, it } from "vitest";
import { factsOf } from "./brief-fixtures";
import { briefByRule } from "./brief-rule";

describe("周简报规则版", () => {
  it("这周没有已提取问题的会话", () => {
    expect(briefByRule(factsOf(0, { empty: true }))).toMatchInlineSnapshot(`
      {
        "actions": [],
        "headline": "这周没有已提取问题的会话",
        "points": [],
      }
    `);
  });
  it("0 件事项：没有突增也没有持续偏高", () => {
    expect(briefByRule(factsOf(0))).toMatchInlineSnapshot(`
      {
        "actions": [],
        "headline": "这周没有需要处理的突增，也没有持续偏高的问题",
        "points": [
          {
            "refs": [
              "t1",
            ],
            "text": "问题会话 120 段，比平时多 20%，转人工 35%，平时 22%",
          },
          {
            "refs": [
              "m1",
            ],
            "text": "充电问题升了：平时 10 段，本周 18 段，1.8 倍",
          },
          {
            "refs": [
              "e1",
            ],
            "text": "新冒出来的：左耳无声，本周 6 段",
          },
        ],
      }
    `);
  });
  it("1 件事项", () => {
    expect(briefByRule(factsOf(1))).toMatchInlineSnapshot(`
      {
        "actions": [
          {
            "item": "i1",
            "text": "交给产品：排查是不是固件、批次或设计的问题",
          },
        ],
        "headline": "降噪耳机 X2 的连接故障确认突增，交给产品（王工）",
        "points": [
          {
            "refs": [
              "t1",
            ],
            "text": "问题会话 120 段，比平时多 20%，转人工 35%，平时 22%",
          },
          {
            "refs": [
              "i1",
            ],
            "text": "降噪耳机 X2 的连接故障确认突增：3.2‰，平时 1.1‰，2.9 倍，涉及 14 单",
          },
          {
            "refs": [
              "m1",
            ],
            "text": "充电问题升了：平时 10 段，本周 18 段，1.8 倍",
          },
          {
            "refs": [
              "e1",
            ],
            "text": "新冒出来的：左耳无声，本周 6 段",
          },
        ],
      }
    `);
  });
  it("3 件事项", () => {
    expect(briefByRule(factsOf(3))).toMatchInlineSnapshot(`
      {
        "actions": [
          {
            "item": "i1",
            "text": "交给产品：排查是不是固件、批次或设计的问题",
          },
          {
            "item": "i2",
            "text": "交给运营：核对物流商、仓库或售后流程",
          },
          {
            "item": "i3",
            "text": "交给客服组长：复盘这些会话的处理过程",
          },
        ],
        "headline": "降噪耳机 X2 的连接故障确认突增，交给产品（王工）",
        "points": [
          {
            "refs": [
              "t1",
            ],
            "text": "问题会话 120 段，比平时多 20%，转人工 35%，平时 22%",
          },
          {
            "refs": [
              "i1",
            ],
            "text": "降噪耳机 X2 的连接故障确认突增：3.2‰，平时 1.1‰，2.9 倍，涉及 14 单",
          },
          {
            "refs": [
              "i2",
            ],
            "text": "物流延误确认突增：22 段，平时 9 段，2.4 倍，涉及 20 单",
          },
          {
            "refs": [
              "i3",
            ],
            "text": "降噪耳机 X1 的退款咨询观察中：1.8‰，平时 0.9‰，2 倍，涉及 9 单",
          },
        ],
      }
    `);
  });
  it("产品团队版：带买家想要的与功能抱怨", () => {
    expect(briefByRule(factsOf(1, { team: "product" }))).toMatchInlineSnapshot(`
      {
        "actions": [
          {
            "item": "i1",
            "text": "交给产品：排查是不是固件、批次或设计的问题",
          },
        ],
        "headline": "降噪耳机 X2 的连接故障确认突增，交给产品（王工）",
        "points": [
          {
            "refs": [
              "t1",
            ],
            "text": "问题会话 120 段，比平时多 20%，转人工 35%，平时 22%",
          },
          {
            "refs": [
              "i1",
            ],
            "text": "降噪耳机 X2 的连接故障确认突增：3.2‰，平时 1.1‰，2.9 倍，涉及 14 单",
          },
          {
            "refs": [
              "n1",
            ],
            "text": "买家想要「降噪可调节」：近 4 周 9 段，前 4 周 4 段",
          },
          {
            "refs": [
              "f1",
            ],
            "text": "降噪耳机 X2 的降噪抱怨在涨：近 4 周 7 次，前 4 周 3 次",
          },
        ],
      }
    `);
  });
});

import { describe, expect, it } from "vitest";
import type { KnowledgeQa } from "@/contracts/knowledge";
import { versionLangs } from "@/contracts/reception";
import { formToBody, kbTab, parseTags, qaFormSchema, qaToForm, toQaBody } from "./qa-form";

const PID = "01a13b78-c4e7-724d-b158-9ef4894435bd";

describe("问答表单", () => {
  it("标签按中英文逗号、顿号、分号、换行分隔，去空去重保序", () => {
    expect(parseTags("连接，macOS, 连接、退款；\n 急用 ;")).toEqual(["连接", "macOS", "退款", "急用"]);
    expect(parseTags("  ")).toEqual([]);
  });

  it("新建的默认值：一个空问法、全部阶段、全部站点、通用", () => {
    expect(qaToForm()).toEqual({ questions: [{ value: "" }], answer: "", answerVariants: [], productIds: [], stage: "any", markets: ["ALL"], tagsText: "" });
  });

  it("已有问答回填表单再转回请求体，内容不变", () => {
    const qa = {
      questions: ["保修多久", "warranty?"],
      answer: "一年",
      answerVariants: [{ lang: "en", text: "One year" }],
      products: [{ id: PID, code: "TL2", name: "Tail 2" }],
      stage: "aftersale",
      markets: ["MY", "TH"],
      tags: ["保修"],
    } as Pick<KnowledgeQa, "questions" | "answer" | "answerVariants" | "products" | "stage" | "markets" | "tags">;
    expect(toQaBody(qaToForm(qa))).toEqual({
      questions: ["保修多久", "warranty?"],
      answer: "一年",
      answerVariants: [{ lang: "en", text: "One year" }],
      productIds: [PID],
      stage: "aftersale",
      markets: ["MY", "TH"],
      tags: ["保修"],
    });
  });

  it("提交前去掉问法与回复的首尾空白", () => {
    expect(formToBody({ ...qaToForm(), questions: [{ value: "  保修多久 " }], answer: " 一年 " })).toMatchObject({ questions: ["保修多久"], answer: "一年" });
  });

  it("多语言问法与回复独立回填、修改和提交，不改动原始问答；只有回复的旧版仍可保存", () => {
    const qa = {
      questions: ["保修多久"],
      answer: "一年",
      answerVariants: [
        { lang: "en", questions: ["Warranty?"], text: "One year" },
        { lang: "th", text: "หนึ่งปี" },
      ],
      products: [],
      stage: "any",
      markets: ["ALL"],
      tags: [],
    } satisfies Parameters<typeof qaToForm>[0];
    const form = qaToForm(qa);
    expect(form.answerVariants[0].questions).toEqual([{ value: "Warranty?" }]);
    expect(form.answerVariants[1].questions).toEqual([]);
    form.answerVariants[0].questions?.push({ value: "  How long? " });
    form.answerVariants[0].text = "  12 months ";
    const saved = toQaBody(form);
    expect(saved.questions).toEqual(["保修多久"]);
    expect(saved.answer).toBe("一年");
    expect(saved.answerVariants).toEqual([
      { lang: "en", questions: ["Warranty?", "How long?"], text: "12 months" },
      { lang: "th", text: "หนึ่งปี" },
    ]);
    expect(qa.answerVariants[0].questions).toEqual(["Warranty?"]);
    expect(qaToForm({ ...qa, answerVariants: saved.answerVariants }).answerVariants[0].questions).toEqual([{ value: "Warranty?" }, { value: "How long?" }]);
  });

  it("每个版本单独校验问法条数、空白、长度和重复，错误定位到相应语言的数组或输入行", () => {
    const parse = (qs: string[]) =>
      qaFormSchema.safeParse({
        ...qaToForm(),
        questions: [{ value: "保修多久" }],
        answer: "一年",
        answerVariants: [
          { lang: "th", text: "หนึ่งปี" },
          { lang: "en", text: "One year", questions: qs.map((value) => ({ value })) },
        ],
      });
    expect(parse([]).success).toBe(true);
    expect(qaFormSchema.safeParse({ ...qaToForm(), questions: [], answer: "一年" }).error?.issues[0].path).toEqual(["questions"]);
    const full = Array.from({ length: 20 }, (_, i) => String.fromCharCode(97 + i).repeat(200));
    expect(parse(full).success).toBe(true);
    for (const qs of [["One", " "], ["One", "a".repeat(201)]]) {
      expect(parse(qs).error?.issues[0].path).toEqual(["answerVariants", 1, "questions", 1, "value"]);
    }
    for (const qs of [["One", " One "], [...full, "extra"]]) {
      expect(parse(qs).error?.issues[0].path).toEqual(["answerVariants", 1, "questions"]);
    }
  });

  it("校验沿用契约：空问法报在对应的问法上，重复问法、没选站点、标签过长都报错", () => {
    const r = qaFormSchema.safeParse({ ...qaToForm(), questions: [{ value: "保修" }, { value: "" }], answer: "一年" });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join("."))).toContain("questions.1.value");

    const dup = qaFormSchema.safeParse({ ...qaToForm(), questions: [{ value: "a" }, { value: "a" }], answer: "x" });
    expect(dup.error?.issues[0].message).toBe("问法不能重复");

    const noMarket = qaFormSchema.safeParse({ ...qaToForm(), questions: [{ value: "a" }], answer: "x", markets: [] });
    expect(noMarket.error?.issues.map((i) => i.path.join("."))).toContain("markets");

    const longTag = qaFormSchema.safeParse({ ...qaToForm(), questions: [{ value: "a" }], answer: "x", tagsText: "一二三四五六七八九十一二三四五六七八九十多" });
    expect(longTag.error?.issues.map((i) => i.path.join("."))).toContain("tagsText");

    expect(qaFormSchema.safeParse({ ...qaToForm(), questions: [{ value: "a" }], answer: "x" }).success).toBe(true);
  });

  it("语言版本：空白的版本报在那个版本上，同一种语言两版报在整组上", () => {
    const blank = qaFormSchema.safeParse({ ...qaToForm(), questions: [{ value: "a" }], answer: "x", answerVariants: [{ lang: "en", text: "ok" }, { lang: "th", text: "  " }] });
    expect(blank.error?.issues.map((i) => i.path.join("."))).toEqual(["answerVariants.1.text"]);
    const dup = qaFormSchema.safeParse({ ...qaToForm(), questions: [{ value: "a" }], answer: "x", answerVariants: [{ lang: "en", text: "a" }, { lang: "en", text: "b" }] });
    expect(dup.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual([["answerVariants", "同一种语言只能有一个版本"]]);
  });
});

describe("能加的语言版本", () => {
  it("中文、英文一直有；按站点加本地语言，新加坡不加；顺序固定、不重复", () => {
    expect(versionLangs([])).toEqual(["zh", "en"]);
    expect(versionLangs(["VN", "TH", "SG", "TH"])).toEqual(["zh", "en", "th", "vi"]);
    expect(versionLangs(["PH", "ID", "MY"])).toEqual(["zh", "en", "ms", "id", "tl"]);
  });
});

describe("知识库页签", () => {
  it("认识的页签原样返回，不认识的和旧的「学习」回到待审核；没带页签时资料抽屉参数停在资料、经验卡参数停在经验卡", () => {
    expect(kbTab("review", false)).toBe("review");
    expect(kbTab("products", true)).toBe("products");
    expect(kbTab("quick", false)).toBe("quick");
    expect(kbTab("check", false, true)).toBe("check");
    expect(kbTab("practice", false)).toBe("test");
    expect(kbTab(null, false)).toBe("review");
    expect(kbTab("bogus", false)).toBe("review");
    expect(kbTab("learning", false)).toBe("review");
    expect(kbTab(null, true)).toBe("docs");
    expect(kbTab(null, false, true)).toBe("cards");
    expect(kbTab("review", false, true)).toBe("review");
  });
});

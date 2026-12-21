// 悬浮助手的附件（DESIGN §8「悬浮助手」附件、API-ASSIST-007…009），连库、AI_MODE=stub：
// 上传核对类型与大小、提取文字；只有上传人能看能删；发问时带进提示词，替身回答里写出附件名；历史里能再看；没答上来时附件退回可重发；删对话连文件一起删。
// DATABASE_URL 未设置时跳过；造的商户、账号与磁盘文件在 afterAll 删除。
import { stat } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ASSISTANT_ATTACH, type AssistantEvent } from "@/contracts/assistant";
import { docxFixture, PNG, pdfFixture, xlsxFixture } from "./attachment-test-fixtures";

describe.skipIf(!process.env.DATABASE_URL)("悬浮助手附件（需要数据库）", async () => {
  const { rm } = await import("node:fs/promises");
  const { pool } = await import("@/server/db/client");
  const { dataPath } = await import("@/server/files/storage");
  const { Problem } = await import("@/server/http/problem");
  const { seedVocAi } = await import("@/server/voc/ai-test-seed");
  const { askAssistant, getChat, deleteChat } = await import("./chat");
  const { uploadAttachment, downloadAttachment, deleteAttachment } = await import("./attachments");
  type Seed = Awaited<ReturnType<typeof seedVocAi>>;
  type Ctx = Seed["admin"];
  let s: Seed;

  const upload = (ctx: Ctx, name: string, data: Uint8Array | string) => {
    const form = new FormData();
    form.set("file", new File([typeof data === "string" ? data : new Uint8Array(data)], name));
    return uploadAttachment(ctx, new Request("http://test/api/v1/assistant/attachments", { method: "POST", body: form }));
  };
  async function problemOf(p: Promise<unknown>): Promise<InstanceType<typeof Problem>> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return e;
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }
  async function ask(ctx: Ctx, question: string, attachments: string[], chatId?: string) {
    const res = await askAssistant(ctx, { question, chatId, page: { path: "/orders", name: "订单与开票", text: "待发货 3 张", params: {} }, attachments }, new AbortController().signal);
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as AssistantEvent);
    const start = events.find((e) => e.type === "start") as Extract<AssistantEvent, { type: "start" }>;
    return { events, start, text: events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join(""), end: events.at(-1)! };
  }
  const exists = (path: string) => stat(dataPath(path)).then(
    () => true,
    () => false,
  );

  beforeAll(async () => {
    s = await seedVocAi("助手附件测试商户");
  });
  afterAll(async () => {
    if (s) await rm(dataPath(`assistant/${s.merchant.id}`), { recursive: true, force: true });
    await s?.cleanup();
    await pool().end();
  });

  it("上传：图片读尺寸；Excel、Word、PDF 提取文字；按内容认类型", async () => {
    expect(await upload(s.agent, "截图.png", PNG)).toMatchObject({ kind: "image", format: "png", width: 2, height: 3, chars: 0, url: expect.stringMatching(/^\/api\/v1\/assistant\/attachments\//) });
    expect(await upload(s.agent, "退货.xlsx", xlsxFixture())).toMatchObject({ kind: "file", format: "xlsx", chars: [..."## 工作表：退货\n订单号,原因\nVD1000,尺码不对\nVD1001,其他\nVD1002,其他"].length, cut: 0 });
    expect(await upload(s.agent, "政策.docx", docxFixture())).toMatchObject({ format: "docx" });
    expect(await upload(s.agent, "说明.pdf", await pdfFixture("Refund within 7 days"))).toMatchObject({ format: "pdf" });
  });

  it("超限与不支持：友好提示", async () => {
    expect(await problemOf(upload(s.lead, "a.exe", "MZ"))).toMatchObject({ status: 415, code: "assistant_attach_type" });
    expect(await problemOf(upload(s.lead, "a.svg", "<svg/>"))).toMatchObject({ status: 415 });
    expect(await problemOf(upload(s.lead, "假图.png", "hello"))).toMatchObject({ status: 415, code: "content_mismatch" });
    expect(await problemOf(upload(s.lead, "大.txt", "x".repeat(ASSISTANT_ATTACH.fileBytes + 1)))).toMatchObject({ status: 413, code: "assistant_attach_size" });
    expect(await problemOf(upload(s.lead, "扫描.pdf", await pdfFixture(null)))).toMatchObject({ status: 422, detail: expect.stringContaining("扫描件") });
  });

  it("只有上传人能看、能删；已发出去的不能单删", async () => {
    const a = await upload(s.lead, "备注.txt", "买家要求周五前到");
    expect(await problemOf(downloadAttachment(s.agent, a.id))).toMatchObject({ status: 404 });
    expect(await problemOf(deleteAttachment(s.agent, a.id))).toMatchObject({ status: 404 });
    const res = await downloadAttachment(s.lead, a.id);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("买家要求周五前到");
    await deleteAttachment(s.lead, a.id);
    expect(await problemOf(downloadAttachment(s.lead, a.id))).toMatchObject({ status: 404 });
  });

  it("发问：附件带进提示词，替身回答写出附件名；只附文件不写问题也能发；历史里能再看", async () => {
    const img = await upload(s.admin, "截图.png", PNG);
    const sheet = await upload(s.admin, "退货.xlsx", xlsxFixture());
    const r = await ask(s.admin, "", [img.id, sheet.id]);
    expect(r.start.title).toBe("附件：截图.png、退货.xlsx");
    expect(r.text).toContain("截图.png（图片，收到了 1 张里的一张）");
    expect(r.text).toContain("退货.xlsx（Excel 表格，开头是：「## 工作表：退货 订单号,原因 VD1000,尺码不对");
    const chat = await getChat(s.admin, r.start.chatId);
    expect(chat.messages[0].attachments.map((a) => a.name)).toEqual(["截图.png", "退货.xlsx"]);
    expect(chat.messages[1].attachments).toEqual([]);
    // 已发出去的：不能再挂到别的提问上，也不能单删
    expect(await problemOf(ask(s.admin, "再看看", [img.id]))).toMatchObject({ status: 422, code: "assistant_attach_missing" });
    expect(await problemOf(deleteAttachment(s.admin, img.id))).toMatchObject({ status: 409 });
    // 别人的附件挂不上
    const other = await upload(s.lead, "别人的.txt", "x");
    expect(await problemOf(ask(s.admin, "看看", [other.id]))).toMatchObject({ code: "assistant_attach_missing" });
  });

  it("没答上来：附件退回，「再问一次」能带着重发", async () => {
    const a = await upload(s.admin, "政策.docx", docxFixture());
    const failed = await ask(s.admin, "替身出错", [a.id]);
    expect(failed.end).toMatchObject({ type: "error" });
    const again = await ask(s.admin, "看看这份政策", [a.id], failed.start.chatId);
    expect(again.text).toContain("政策.docx（Word 文档，开头是：「退货政策 7 天内 & 未拆封 A | B」）");
  });

  it("删对话：连附件文件一起删", async () => {
    const a = await upload(s.agent, "要删的.csv", "a,b\n1,2");
    const r = await ask(s.agent, "这表说了什么", [a.id]);
    const path = `assistant/${s.merchant.id}/${s.agent.membership.id}/${a.id}.csv`;
    expect(await exists(path)).toBe(true);
    await deleteChat(s.agent, r.start.chatId);
    expect(await exists(path)).toBe(false);
    expect(await problemOf(downloadAttachment(s.agent, a.id))).toMatchObject({ status: 404 });
  });
});

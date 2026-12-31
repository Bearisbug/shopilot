// 需要数据库：DATABASE_URL 未设置时跳过（set -a && . ./.env && set +a && pnpm exec vitest run src/server/knowledge）。
// 知识库后端：上传与格式拒收、入库（替身检索）与重传、拆分、删除与 purge、分类、改分类站点开关、出稿检索过滤、
// 资料判分与回退（SAG2）、出稿依据与资料不足转人工、测试问答、原文件鉴权。造的商户与文件在 afterAll 删除，替身设定恢复原值。
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { PDFDocument, PDFName } from "pdf-lib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { can, permissionsFor, type Role } from "@/lib/permissions";

const { enqueue } = vi.hoisted(() => ({ enqueue: vi.fn<(...args: unknown[]) => Promise<null>>(async () => null) }));
vi.mock("@/server/jobs/boss", () => ({ enqueue }));
// AI 替身把「最后一次请求」存在共用的一行里，并行的测试文件会互相覆盖；出稿请求在这里按调用截获，改写按次数计
const { draftRequests, rewrites } = vi.hoisted(() => ({ draftRequests: [] as Array<Array<{ role: string; content: string }>>, rewrites: { n: 0 } }));
vi.mock("@/server/ai/client", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/server/ai/client")>();
  return {
    ...m,
    chat: vi.fn(async (...args: Parameters<typeof m.chat>) => {
      if (args[0] === "draft") draftRequests.push(args[1] as Array<{ role: string; content: string }>);
      if (args[0] === "rewrite") rewrites.n += 1;
      return m.chat(...args);
    }),
  };
});
// 向量化：fail 打开时每次都报超时，failOnce 只报下一次，calls 记调用次数
const { embedCtl } = vi.hoisted(() => ({ embedCtl: { fail: false, failOnce: false, calls: 0 } }));
vi.mock("./embed", async (importOriginal) => {
  const m = await importOriginal<typeof import("./embed")>();
  return {
    ...m,
    embedTexts: vi.fn(async (...args: Parameters<typeof m.embedTexts>) => {
      embedCtl.calls += 1;
      if (embedCtl.fail || embedCtl.failOnce) {
        embedCtl.failOnce = false;
        throw new m.EmbedError("timeout", "向量化超时");
      }
      return m.embedTexts(...args);
    }),
  };
});
// Jev 判分（SAG2）：jevCtl.fetch 设了才开启并用这个假 fetch，不出网；没设时同模拟环境，不判分
const { jevCtl } = vi.hoisted(() => ({ jevCtl: { fetch: null as null | typeof fetch } }));
vi.mock("./rerank", async (importOriginal) => {
  const m = await importOriginal<typeof import("./rerank")>();
  return { ...m, jevScorer: () => (jevCtl.fetch ? m.createJevScorer({ apiKey: "test-jev-key", fetchImpl: jevCtl.fetch, timeoutMs: 200 }) : m.jevScorer()) };
});

describe("knowledge.manage 权限（§10）", () => {
  it("管理员、组长可用，员工不可用", () => {
    expect(can("admin", false, "knowledge.manage")).toBe(true);
    expect(can("lead", false, "knowledge.manage")).toBe(true);
    expect(can("agent", false, "knowledge.manage")).toBe(false);
  });

  it("知识库接口每个处理器都要求 knowledge.manage", async () => {
    const root = path.resolve(import.meta.dirname, "../../app/api/v1/knowledge");
    const files = ["documents/route.ts", "documents/[id]/route.ts", "documents/[id]/chunks/route.ts", "documents/[id]/reparse/route.ts", "categories/route.ts", "categories/[id]/route.ts", "test/route.ts"];
    for (const f of files) {
      const src = await readFile(path.join(root, f), "utf8");
      const handlers = src.match(/export const (GET|POST|PATCH|DELETE) = route\(/g) ?? [];
      const guarded = src.match(/perm: "knowledge\.manage"/g) ?? [];
      expect(handlers.length, f).toBeGreaterThan(0);
      expect(guarded.length, f).toBe(handlers.length);
    }
  });
});

describe.skipIf(!process.env.DATABASE_URL)("知识库（需要数据库）", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "shopilot-kb-test-"));
  process.env.DATA_DIR = dataDir;
  process.env.KNOWLEDGE_MODE = "stub";
  process.env.AI_MODE = "stub";
  const { db, pool, schema } = await import("@/server/db/client");
  const { encrypt } = await import("@/server/core/crypto");
  const { provisionMerchant } = await import("@/server/merchants/provision");
  const { Problem } = await import("@/server/http/problem");
  const docs = await import("./documents");
  const cats = await import("./categories");
  const { embedMissingChunks, ingestDocument } = await import("./ingest");
  const { purgeDocument } = await import("./purge");
  const { citationsFrom, knowledgePayload, retrieveForDraft } = await import("./retrieve");
  const { JEV_URL, interleave } = await import("./rerank");
  const { stubSearchService, STUB_INGEST_ERROR } = await import("./stub");
  const { instanceName } = await import("./types");
  const { askKnowledge } = await import("./ask");
  const { generateDraft } = await import("@/server/ai/draft");
  const { getConversation } = await import("@/server/conversations/queries");
  const { downloadFile } = await import("@/server/files/service");
  type MemberContext = import("@/server/auth/context").MemberContext;
  type RetrievalMemo = import("./retrieve").RetrievalMemo;
  type Merchant = typeof schema.merchant.$inferSelect;

  const svc = stubSearchService();
  const userIds: string[] = [];
  const merchantIds: string[] = [];
  let savedAiStub: typeof schema.devAiStub.$inferSelect | undefined;
  let savedKbStub: typeof schema.devKnowledgeStub.$inferSelect | undefined;

  async function newMerchant(name: string) {
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name, email: `${userId}@test.invalid` });
    userIds.push(userId);
    const res = await db().transaction((tx) => provisionMerchant(tx, { name, timezone: "Asia/Kuala_Lumpur", ownerUserId: userId }));
    merchantIds.push(res.merchant.id);
    return { merchant: res.merchant, membershipId: res.membership.id, userId };
  }

  async function addMember(merchant: Merchant, role: Role, shopIds: string[] = []) {
    const userId = `test-${randomUUID()}`;
    await db().insert(schema.user).values({ id: userId, name: role, email: `${userId}@test.invalid` });
    userIds.push(userId);
    const [m] = await db().insert(schema.membership).values({ merchantId: merchant.id, userId, role }).returning();
    if (shopIds.length) await db().insert(schema.membershipShop).values(shopIds.map((shopId) => ({ membershipId: m.id, shopId })));
    return ctxFor(merchant, m.id, userId, role, role === "admin" ? null : shopIds);
  }

  function ctxFor(merchant: Merchant, membershipId: string, userId: string, role: Role, shopIds: string[] | null): MemberContext {
    const isOwner = role === "admin" && merchant.ownerUserId === userId;
    return {
      requestId: "req_test",
      ip: "127.0.0.1",
      userAgent: null,
      user: { id: userId, name: `测试${role}`, email: `${userId}@test.invalid`, twoFactorEnabled: false },
      session: { id: "s", createdAt: new Date() },
      merchant,
      membership: { id: membershipId, role, status: "active" },
      isOwner,
      shopIds,
      twoFactorRequired: false,
      actor: { kind: "member", merchantId: merchant.id, membershipId, userId, name: `测试${role}`, requestId: "req_test" },
      can: (p) => can(role, isOwner, p),
      permissions: permissionsFor(role, isOwner),
    };
  }

  function uploadReq(name: string, bytes: Uint8Array, fields: { categoryId?: string; markets?: string[] } = {}) {
    const fd = new FormData();
    fd.append("file", new File([new Uint8Array(bytes)], name));
    if (fields.categoryId) fd.append("categoryId", fields.categoryId);
    for (const m of fields.markets ?? []) fd.append("markets[]", m);
    return new Request("http://test.invalid/api/v1/knowledge/documents", { method: "POST", body: fd });
  }

  const text = (s: string) => new TextEncoder().encode(s);
  const docRow = async (id: string) => (await db().select().from(schema.knowledgeDocument).where(eq(schema.knowledgeDocument.id, id)))[0];
  async function setKbStub(next: "normal" | "ingest_error", sticky = false) {
    await db().insert(schema.devKnowledgeStub).values({ id: 1, next, sticky }).onConflictDoUpdate({ target: schema.devKnowledgeStub.id, set: { next, sticky } });
  }
  async function setAiStub(next: "normal" | "insufficient", sticky = false) {
    await db().insert(schema.devAiStub).values({ id: 1, next, sticky }).onConflictDoUpdate({ target: schema.devAiStub.id, set: { next, sticky } });
  }
  async function problemOf(p: Promise<unknown>): Promise<InstanceType<typeof Problem>> {
    try {
      await p;
    } catch (e) {
      if (e instanceof Problem) return e;
      throw e;
    }
    throw new Error("没有抛出 Problem");
  }
  async function uploadReady(ctx: MemberContext, name: string, bytes: Uint8Array, fields: { categoryId?: string; markets?: string[] } = {}) {
    const doc = await docs.uploadDocument(ctx, uploadReq(name, bytes, fields));
    await ingestDocument({ documentId: doc.id }, svc);
    return doc;
  }
  async function pdfWithPages(sizes: number[]): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    for (const size of sizes) {
      const page = doc.addPage([200, 200]);
      page.node.set(PDFName.of("Junk"), doc.context.register(doc.context.stream(randomBytes(size))));
    }
    return doc.save({ useObjectStreams: true });
  }

  let admin: MemberContext;

  beforeAll(async () => {
    [savedAiStub] = await db().select().from(schema.devAiStub).where(eq(schema.devAiStub.id, 1));
    [savedKbStub] = await db().select().from(schema.devKnowledgeStub).where(eq(schema.devKnowledgeStub.id, 1));
    const m = await newMerchant("知识库测试");
    admin = ctxFor(m.merchant, m.membershipId, m.userId, "admin", null);
    await setKbStub("normal");
    await setAiStub("normal");
  });

  beforeEach(() => enqueue.mockClear());

  afterAll(async () => {
    const restoreAi = savedAiStub ? { next: savedAiStub.next, sticky: savedAiStub.sticky, lastRequest: savedAiStub.lastRequest } : { next: "normal" as const, sticky: false, lastRequest: null };
    await db().insert(schema.devAiStub).values({ id: 1, ...restoreAi }).onConflictDoUpdate({ target: schema.devAiStub.id, set: restoreAi });
    const restoreKb = savedKbStub ? { next: savedKbStub.next, sticky: savedKbStub.sticky } : { next: "normal" as const, sticky: false };
    await db().insert(schema.devKnowledgeStub).values({ id: 1, ...restoreKb }).onConflictDoUpdate({ target: schema.devKnowledgeStub.id, set: restoreKb });
    if (merchantIds.length) await db().delete(schema.merchant).where(inArray(schema.merchant.id, merchantIds));
    if (userIds.length) await db().delete(schema.user).where(inArray(schema.user.id, userIds));
    await pool().end();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("上传后排队，入库读回分块变为可用；列表按状态、站点、文件名筛选", async () => {
    const body = "保修政策：所有相机保修 12 个月。" + "说明".repeat(1600);
    const doc = await docs.uploadDocument(admin, uploadReq("保修政策.md", text(body)));
    expect(doc).toMatchObject({ status: "queued", markets: ["ALL"], aiEnabled: true, uploadedByName: "知识库测试" });
    expect(enqueue).toHaveBeenCalledWith("knowledge.ingest", expect.objectContaining({ documentId: doc.id }), { singletonKey: doc.id });

    await ingestDocument({ documentId: doc.id }, svc);
    const detail = await docs.getDocument(admin, doc.id);
    expect(detail.document).toMatchObject({ status: "ready", partsCount: 1, chunksCount: 3 });
    expect(detail.parts).toEqual([{ partNo: 1, pageFrom: null, pageTo: null, status: "indexed", retries: 0, error: null }]);
    expect(detail.fileUrl).toMatch(/^\/api\/v1\/files\/[0-9a-f-]{36}$/);
    const [idx] = await db().select().from(schema.knowledgeIndex).where(eq(schema.knowledgeIndex.merchantId, admin.merchant.id));
    expect(idx.instanceName).toBe(instanceName(admin.merchant.id));
    expect(idx.instanceName).toMatch(/^sp-[0-9a-f]{12}$/);

    const chunks = await docs.listDocumentChunks(admin, doc.id);
    expect(chunks.items.map((c) => [c.no, c.partNo])).toEqual([[1, 1], [2, 1], [3, 1]]);
    expect(chunks.items[0].text.startsWith("保修政策：所有相机保修 12 个月。")).toBe(true);

    const list = (q: Record<string, unknown>) => docs.listDocuments(admin, { limit: 30, ...q });
    expect((await list({ status: "ready" })).items.map((i) => i.id)).toContain(doc.id);
    expect((await list({ status: "failed" })).items.map((i) => i.id)).not.toContain(doc.id);
    expect((await list({ market: "MY" })).items.map((i) => i.id)).toContain(doc.id);
    expect((await list({ q: "保修" })).items.map((i) => i.id)).toContain(doc.id);
    expect((await list({ q: "不存在的名字" })).items).toEqual([]);
    expect((await list({})).counts.limit).toBe(500);
    const audits = await db().select({ action: schema.auditLog.action }).from(schema.auditLog).where(eq(schema.auditLog.targetId, doc.id));
    expect(audits.map((a) => a.action).sort()).toEqual(["knowledge_ready", "knowledge_uploaded"]);
  });

  it("内容相同的文件 409 并给出已有资料名；PPT 415 不建资料", async () => {
    const bytes = text("型号对照：Tiny 3 支持 4K。");
    const first = await docs.uploadDocument(admin, uploadReq("型号对照.txt", bytes));
    const dup = await problemOf(docs.uploadDocument(admin, uploadReq("另一个名字.txt", bytes)));
    expect(dup).toMatchObject({ status: 409, type: "duplicate", extra: { existingId: first.id, existingName: "型号对照.txt" } });
    const before = (await docs.listDocuments(admin, { limit: 30 })).counts.total;
    const ppt = await problemOf(docs.uploadDocument(admin, uploadReq("产品介绍.pptx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))));
    expect(ppt).toMatchObject({ status: 415, code: "ppt_export_pdf" });
    expect((await docs.listDocuments(admin, { limit: 30 })).counts.total).toBe(before);
  });

  it("索引报错一次：删除后同名重传，资料最终可用", async () => {
    await setKbStub("ingest_error");
    const doc = await uploadReady(admin, "运费说明.md", text("运费：满 50 包邮。"));
    expect((await docs.getDocument(admin, doc.id)).parts[0]).toMatchObject({ status: "indexed", retries: 1 });
    expect((await docRow(doc.id)).status).toBe("ready");
  });

  it("一直报错：重传 2 次后失败，原因含检索服务的错误，检索服务里不留条目；可重新解析", async () => {
    await setKbStub("ingest_error", true);
    const doc = await uploadReady(admin, "退货政策.md", text("退货：7 天无理由。"));
    const row = await docRow(doc.id);
    expect(row.status).toBe("failed");
    expect(row.failureReason).toContain("已重传 2 次");
    expect(row.failureReason).toContain(STUB_INGEST_ERROR);
    const [part] = await db().select().from(schema.knowledgePart).where(eq(schema.knowledgePart.documentId, doc.id));
    expect(part).toMatchObject({ status: "failed", retries: 2 });
    expect(await svc.findItem(instanceName(admin.merchant.id), part.itemKey)).toBeNull();

    await setKbStub("normal");
    const again = await docs.reparseDocument(admin, doc.id);
    expect(again).toMatchObject({ status: "queued", failureReason: null });
    expect(enqueue).toHaveBeenCalledWith("knowledge.ingest", expect.objectContaining({ documentId: doc.id }), { singletonKey: doc.id });
    const conflict = await problemOf(docs.reparseDocument(admin, doc.id));
    expect(conflict).toMatchObject({ status: 409, type: "conflict", code: "processing" });
    await ingestDocument({ documentId: doc.id }, svc);
    expect((await docRow(doc.id)).status).toBe("ready");
  });

  it("超过 10 MB 的 PDF 按页拆成多个条目；单页超过 10 MB 判失败并写页码", async () => {
    const MiB = 1024 * 1024;
    const big = await uploadReady(admin, "扫描件.pdf", await pdfWithPages([4 * MiB, 4 * MiB, 4 * MiB]));
    const detail = await docs.getDocument(admin, big.id);
    expect(detail.document.status).toBe("ready");
    expect(detail.parts.map((p) => [p.partNo, p.pageFrom, p.pageTo, p.status])).toEqual([
      [1, 1, 2, "indexed"],
      [2, 3, 3, "indexed"],
    ]);
    expect((await docs.listDocumentChunks(admin, big.id)).items.map((c) => c.partNo)).toEqual([1, 2]);

    const huge = await uploadReady(admin, "超大单页.pdf", await pdfWithPages([1 * MiB, 11 * MiB]));
    const row = await docRow(huge.id);
    expect(row).toMatchObject({ status: "failed", failureReason: "第 2 页超过 10 MB，请压缩后重传" });
  });

  it("删除：立即从接口消失，purge 先删检索条目再删原文件与记录；重复删除不报错", async () => {
    const doc = await uploadReady(admin, "旧版保修政策.md", text("旧版：保修 6 个月。"));
    const [part] = await db().select().from(schema.knowledgePart).where(eq(schema.knowledgePart.documentId, doc.id));
    const [file] = await db().select().from(schema.file).where(eq(schema.file.id, (await docRow(doc.id)).fileId));
    expect(existsSync(path.join(dataDir, file.path))).toBe(true);

    await docs.deleteDocument(admin, doc.id);
    await docs.deleteDocument(admin, doc.id);
    expect(enqueue.mock.calls.filter((c) => c[0] === "knowledge.purge")).toHaveLength(1);
    expect((await docs.listDocuments(admin, { limit: 100 })).items.map((i) => i.id)).not.toContain(doc.id);
    expect(await problemOf(docs.getDocument(admin, doc.id))).toMatchObject({ status: 404 });

    await purgeDocument(doc.id, svc);
    expect(await docRow(doc.id)).toBeUndefined();
    expect(await svc.findItem(instanceName(admin.merchant.id), part.itemKey)).toBeNull();
    expect((await db().select().from(schema.file).where(eq(schema.file.id, file.id))).length).toBe(0);
    expect(existsSync(path.join(dataDir, file.path))).toBe(false);
  });

  it("入库途中资料被删除：入库停下并删掉刚上传的条目（INV-KB-003）", async () => {
    const doc = await docs.uploadDocument(admin, uploadReq("中途删除.md", text("中途删除的资料")));
    const racing = {
      ...svc,
      async uploadItem(instance: string, item: Parameters<typeof svc.uploadItem>[1]) {
        const out = await svc.uploadItem(instance, item);
        await docs.deleteDocument(admin, doc.id);
        return out;
      },
    };
    await ingestDocument({ documentId: doc.id }, racing);
    expect((await docRow(doc.id)).status).toBe("deleting");
    expect(await svc.findItem(instanceName(admin.merchant.id), `${doc.id}/1.md`)).toBeNull();
    await purgeDocument(doc.id, svc);
    expect(await docRow(doc.id)).toBeUndefined();
  });

  it("分类：增改删、同名 409、内置「未分类」不能改名删除、删除时资料归入未分类、最多 50 个", async () => {
    const first = await cats.listCategories(admin);
    expect(first.items[0]).toMatchObject({ name: "未分类", builtin: true });
    const builtin = first.items[0].id;
    const c = await cats.createCategory(admin, "售后政策");
    expect(await problemOf(cats.createCategory(admin, "售后政策"))).toMatchObject({ status: 409, type: "duplicate" });
    expect((await cats.renameCategory(admin, c.id, "保修与退换")).name).toBe("保修与退换");
    expect(await problemOf(cats.renameCategory(admin, builtin, "别的"))).toMatchObject({ status: 409, type: "not-allowed", code: "builtin" });
    expect(await problemOf(cats.deleteCategory(admin, builtin))).toMatchObject({ status: 409, type: "not-allowed", code: "builtin" });

    const moved = [];
    for (const i of [1, 2, 3]) moved.push(await docs.uploadDocument(admin, uploadReq(`分类资料${i}.txt`, text(`分类资料 ${i}`), { categoryId: c.id })));
    expect((await cats.listCategories(admin)).items.find((x) => x.id === c.id)?.documentCount).toBe(3);
    expect(await cats.deleteCategory(admin, c.id)).toEqual({ movedDocuments: 3 });
    for (const m of moved) expect((await docRow(m.id)).categoryId).toBe(builtin);
    expect(await problemOf(cats.deleteCategory(admin, c.id))).toMatchObject({ status: 404 });
    expect(await problemOf(docs.uploadDocument(admin, uploadReq("x.txt", text("x"), { categoryId: c.id })))).toMatchObject({ status: 422 });

    const existing = (await cats.listCategories(admin)).items.length;
    for (let i = existing; i < 50; i++) await cats.createCategory(admin, `分类${i}`);
    expect(await problemOf(cats.createCategory(admin, "第五十一个"))).toMatchObject({ status: 409, type: "not-allowed", code: "category_quota" });
  });

  it("改分类、站点、AI 可用立即生效，不重新解析；分类不存在 422", async () => {
    const doc = await uploadReady(admin, "站点资料.txt", text("站点资料"));
    const updated = await docs.updateDocument(admin, doc.id, { markets: ["MY"], aiEnabled: false });
    expect(updated).toMatchObject({ markets: ["MY"], aiEnabled: false, status: "ready", chunksCount: 1 });
    expect(await problemOf(docs.updateDocument(admin, doc.id, { categoryId: randomUUID() }))).toMatchObject({ status: 422 });
  });

  it("别的商户的资料与分类一律 404，删除也不生效（ADR-003）", async () => {
    const doc = await uploadReady(admin, "跨商户.txt", text("跨商户资料"));
    const other = await newMerchant("别的商户");
    const otherCtx = ctxFor(other.merchant, other.membershipId, other.userId, "admin", null);
    expect(await problemOf(docs.getDocument(otherCtx, doc.id))).toMatchObject({ status: 404 });
    expect(await problemOf(docs.listDocumentChunks(otherCtx, doc.id))).toMatchObject({ status: 404 });
    expect(await problemOf(docs.updateDocument(otherCtx, doc.id, { aiEnabled: false }))).toMatchObject({ status: 404 });
    expect(await problemOf(docs.reparseDocument(otherCtx, doc.id))).toMatchObject({ status: 404 });
    await docs.deleteDocument(otherCtx, doc.id);
    expect((await docRow(doc.id)).status).toBe("ready");
    const builtin = (await cats.listCategories(admin)).items[0].id;
    expect(await problemOf(cats.renameCategory(otherCtx, builtin, "改不了"))).toMatchObject({ status: 404 });
    expect((await docs.listDocuments(otherCtx, { limit: 30 })).items).toEqual([]);
    expect(await problemOf(docs.uploadDocument(otherCtx, uploadReq("y.txt", text("y"), { categoryId: builtin })))).toMatchObject({ status: 422 });
  });

  it("资料满 500 份：两份同时上传只放行一份，越限的 409", async () => {
    const m = await newMerchant("资料上限");
    const ctx = ctxFor(m.merchant, m.membershipId, m.userId, "admin", null);
    const categoryId = await cats.builtinCategoryId(m.merchant.id);
    await db()
      .insert(schema.knowledgeDocument)
      .values(Array.from({ length: 499 }, (_, i) => ({ merchantId: m.merchant.id, categoryId, fileId: randomUUID(), name: `占位${i}.txt`, mime: "text/plain", size: 1, sha256: `sha-${i}`, status: "failed" as const, failureReason: "占位" })));
    const results = await Promise.allSettled([docs.uploadDocument(ctx, uploadReq("a.txt", text("aaa"))), docs.uploadDocument(ctx, uploadReq("b.txt", text("bbb")))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409, type: "not-allowed", code: "document_quota" });
  });

  describe("出稿检索、依据与测试问答", () => {
    let shop: typeof schema.shop.$inferSelect;
    let shopTh: typeof schema.shop.$inferSelect;
    let ctx: MemberContext;
    let warrantyId = "";
    let myOnlyId = "";
    let disabledId = "";

    beforeAll(async () => {
      const m = await newMerchant("检索测试");
      ctx = ctxFor(m.merchant, m.membershipId, m.userId, "admin", null);
      const [app] = await db()
        .insert(schema.platformApp)
        .values({ merchantId: m.merchant.id, platform: "tiktok", appKey: `app-${randomUUID()}`, secretEnc: encrypt("secret"), region: "sg", status: "verified" })
        .returning();
      const caps = { chat: true, orders: true, piiMasked: false, productScope: false, cards: [], coupons: false, endSession: false, maxTextLength: 500 };
      [shop] = await db()
        .insert(schema.shop)
        .values({ merchantId: m.merchant.id, platformAppId: app.id, platform: "tiktok", externalShopId: "s-my", shopCipher: "c", name: "TikTok MY", market: "MY", accessTokenEnc: encrypt("t"), refreshTokenEnc: encrypt("r"), accessExpiresAt: new Date(Date.now() + 86_400_000), capabilities: caps })
        .returning();
      [shopTh] = await db()
        .insert(schema.shop)
        .values({ merchantId: m.merchant.id, platformAppId: app.id, platform: "tiktok", externalShopId: "s-th", shopCipher: "c2", name: "TikTok TH", market: "TH", accessTokenEnc: encrypt("t"), refreshTokenEnc: encrypt("r"), accessExpiresAt: new Date(Date.now() + 86_400_000), capabilities: caps })
        .returning();
      await setKbStub("normal");
      warrantyId = (await uploadReady(ctx, "保修政策.txt", text("保修多久：所有相机保修 12 个月。"))).id;
      myOnlyId = (await uploadReady(ctx, "马来站保修.txt", text("马来西亚站保修多久：保修 18 个月。"), { markets: ["MY"] })).id;
      disabledId = (await uploadReady(ctx, "停用资料.txt", text("停用资料：保修多久 3 个月。"))).id;
      await docs.updateDocument(ctx, disabledId, { aiEnabled: false });
    });

    it("只引用解析完成、AI 可用开着、站点相符的资料（RULE-KB-001）", async () => {
      const docsOf = (r: Awaited<ReturnType<typeof retrieveForDraft>>) => [...new Set(r?.merged.map((x) => x.chunk.documentId))].sort();
      const th = await retrieveForDraft({ merchantId: ctx.merchant.id, market: "TH", original: "保修多久", conversation: [], orderFacts: [] });
      expect(docsOf(th)).toEqual([warrantyId]);
      const my = await retrieveForDraft({ merchantId: ctx.merchant.id, market: "MY", original: "保修多久", conversation: [], orderFacts: [] });
      expect(docsOf(my)).toEqual([warrantyId, myOnlyId].sort());
      expect(my?.routes.map((r) => [r.kind, r.mode, r.error])).toEqual([
        ["rewritten", "hybrid", null],
        ["original", "hybrid", null],
      ]);
      expect(my?.degraded).toBe(false);
      // 融合分：两半都排第一为 1，只在一半里排第一为 0.5；向量分是余弦相似度，关键词分是命中词的权重之和
      const [top] = my!.routes[1].chunks;
      expect(top.score).toBeGreaterThan(0.5);
      expect(top.score).toBeLessThanOrEqual(1);
      expect(top.vectorScore).toBeGreaterThan(0);
      expect(top.keywordScore).toBeGreaterThan(0);
      // 站点为 TW 等其他值的店只匹配「全部站点」；没有可用资料时不改写、不检索
      expect(docsOf(await retrieveForDraft({ merchantId: ctx.merchant.id, market: "TW", original: "保修多久", conversation: [], orderFacts: [] }))).toEqual([warrantyId]);
      const other = await newMerchant("没有资料");
      expect(await retrieveForDraft({ merchantId: other.merchant.id, market: "MY", original: "保修多久", conversation: [], orderFacts: [] })).toBeNull();
    });

    it("向量化失败时两路只用关键词，照样带资料、不标降级", async () => {
      embedCtl.fail = true;
      try {
        const r = await retrieveForDraft({ merchantId: ctx.merchant.id, market: "MY", original: "保修多久", conversation: [], orderFacts: [] });
        expect(r?.routes.map((a) => [a.kind, a.mode, a.error])).toEqual([
          ["rewritten", "keyword_only", null],
          ["original", "keyword_only", null],
        ]);
        expect(r).toMatchObject({ degraded: false, degradedReason: null });
        expect(r?.merged.length).toBeGreaterThan(0);
        expect(r?.merged.every((m) => m.chunk.vectorScore === null && (m.chunk.keywordScore ?? 0) > 0)).toBe(true);
      } finally {
        embedCtl.fail = false;
      }
    });

    it("向量化偶发超时：再试一次就取到，两路照常用向量", async () => {
      embedCtl.failOnce = true;
      const before = embedCtl.calls;
      const r = await retrieveForDraft({ merchantId: ctx.merchant.id, market: "MY", original: "保修多久", conversation: [], orderFacts: [] });
      expect(embedCtl.calls - before).toBe(2);
      expect(r?.routes.some((a) => a.mode === "keyword_only")).toBe(false);
    });

    it("两路资料检索都出错时降级：不带资料、记原因，问答与卡照常（RULE-KB-002）", async () => {
      // 关键词那一半用 db().execute 查询；让它出错，两路都记失败
      const spy = vi.spyOn(db(), "execute").mockRejectedValue(new Error("连接被重置"));
      try {
        const r = await retrieveForDraft({ merchantId: ctx.merchant.id, market: "MY", original: "保修多久", conversation: [], orderFacts: [] });
        expect(r).toMatchObject({ degraded: true, merged: [], degradedReason: "检索失败（改写路：连接被重置；原话路：连接被重置）" });
        expect(r?.routes.map((a) => [a.kind, a.error])).toEqual([
          ["rewritten", "连接被重置"],
          ["original", "连接被重置"],
        ]);
      } finally {
        spy.mockRestore();
      }
    });

    it("关键词越少见权重越高；还没有向量的分块只靠关键词检到，knowledge.qa_embed 补上向量后两半都能检到", async () => {
      embedCtl.fail = true;
      let modelId: string;
      try {
        modelId = (await uploadReady(ctx, "型号说明.txt", text("型号 XK9000 支持 4K 录制。"))).id;
      } finally {
        embedCtl.fail = false;
      }
      const chunkOf = async () => (await db().select().from(schema.knowledgeChunk).where(eq(schema.knowledgeChunk.documentId, modelId)))[0];
      expect((await chunkOf()).embedding).toBeNull();
      const ask = async () => (await retrieveForDraft({ merchantId: ctx.merchant.id, market: "MY", original: "XK9000 保修", conversation: [], orderFacts: [] }))!.routes.find((a) => a.kind === "original")!;
      const before = await ask();
      // XK9000 只在一段里出现，「保修」在两段里出现：只含 XK9000 的那段关键词分更高
      const model = before.chunks.find((c) => c.documentId === modelId)!;
      const warranty = before.chunks.find((c) => c.documentId === warrantyId)!;
      expect(model).toMatchObject({ vectorScore: null });
      expect(model.keywordScore).toBeGreaterThan(warranty.keywordScore!);

      // 库里可能还有别的测试留下的空向量分块：一轮 200 段，补到不满一轮为止
      let swept;
      do swept = await embedMissingChunks();
      while (swept.picked === 200);
      const chunk = await chunkOf();
      expect(chunk.embedding).toHaveLength(1024);
      expect(chunk.embeddingModel).toBe("@cf/baai/bge-m3");
      expect((await ask()).chunks.find((c) => c.documentId === modelId)?.vectorScore).toBeGreaterThan(0);
      await docs.deleteDocument(ctx, modelId);
      await purgeDocument(modelId, svc);
    });

    it("买家原话没有文字、改写也为空时不检索资料，按没检索到资料处理、不标降级", async () => {
      for (const original of ["", "  "]) {
        const r = await retrieveForDraft({ merchantId: ctx.merchant.id, market: "MY", original, conversation: [], orderFacts: [] });
        expect(r).toMatchObject({ rewrittenQuery: null, routes: [], merged: [], degraded: false, degradedReason: null });
      }
    });

    it("同一份 memo：同样的站点、原话与对话只改写、向量化、检索资料一次，并发的也只一次；换了问题照常检索（§12.17）", async () => {
      const memo: RetrievalMemo = new Map();
      const ask = (original: string) => retrieveForDraft({ merchantId: ctx.merchant.id, market: "MY", original, conversation: [], orderFacts: [], memo });
      const r0 = rewrites.n;
      const e0 = embedCtl.calls;
      const [a, b] = await Promise.all([ask("保修多久"), ask("保修多久")]);
      const c = await ask("保修多久");
      expect([rewrites.n - r0, embedCtl.calls - e0]).toEqual([1, 1]);
      expect(a?.merged.length).toBeGreaterThan(0);
      expect(b?.merged.map((m) => m.chunk.chunkId)).toEqual(a?.merged.map((m) => m.chunk.chunkId));
      expect(c?.merged.map((m) => m.chunk.chunkId)).toEqual(a?.merged.map((m) => m.chunk.chunkId));
      await ask("保修几个月");
      expect([rewrites.n - r0, embedCtl.calls - e0]).toEqual([2, 2]);
      // 不给 memo 时每次都改写、向量化、检索
      await retrieveForDraft({ merchantId: ctx.merchant.id, market: "MY", original: "保修多久", conversation: [], orderFacts: [] });
      expect([rewrites.n - r0, embedCtl.calls - e0]).toEqual([3, 3]);
    });

    /** 10 秒前到达的买家消息：出稿要等买家停手 6 秒 */
    async function buyerSays(conversationId: string, textMsg: string) {
      const at = new Date(Date.now() - 10_000);
      await db().insert(schema.message).values({ merchantId: ctx.merchant.id, conversationId, direction: "in", senderRole: "buyer", type: "text", text: textMsg, sentAt: at, createdAt: at });
      await db().update(schema.conversation).set({ lastBuyerAt: new Date() }).where(eq(schema.conversation.id, conversationId));
    }

    it("出稿带资料片段，草稿存检索快照与依据；资料删除后依据仍显示文件名但不可点开", async () => {
      const [conv] = await db()
        .insert(schema.conversation)
        .values({ merchantId: ctx.merchant.id, shopId: shop.id, platform: "tiktok", externalConversationId: `c-${randomUUID()}`, buyerExternalId: "b1", buyerName: "买家", handlingState: "bot" })
        .returning();
      await buyerSays(conv.id, "保修多久");
      await setAiStub("normal");
      await generateDraft({ conversationId: conv.id, mode: "assist" });
      const [draft] = await db().select().from(schema.draft).where(eq(schema.draft.conversationId, conv.id));
      expect(draft).toMatchObject({ status: "generated", insufficient: false });
      expect(draft.citations).toHaveLength(1);
      expect(draft.retrieval?.merged.length).toBeGreaterThan(0);
      expect(draft.retrieval?.routes.map((r) => r.kind)).toEqual(["rewritten", "original"]);
      const payload = JSON.parse(draftRequests.at(-1)?.find((m) => m.role === "user")?.content ?? "{}");
      expect(payload.knowledge[0]).toMatchObject({ n: 1, title: expect.any(String), text: expect.any(String) });
      // 给模型的时间是商户时区的本地时间（模型会照抄回复买家），不是 UTC 的 ISO 串
      expect(payload.timezone).toBe(ctx.merchant.timezone);
      expect(payload.conversation.at(-1).at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      expect(draft.text).not.toMatch(/\[\d\]/);

      const cited = draft.citations![0];
      let detail = await getConversation(ctx, conv.id);
      expect(detail.draft?.citations).toEqual([{ kind: "document", documentId: cited.documentId, qaId: null, name: cited.name, available: true }]);
      await db().update(schema.knowledgeDocument).set({ status: "deleting" }).where(eq(schema.knowledgeDocument.id, cited.documentId!));
      detail = await getConversation(ctx, conv.id);
      expect(detail.draft?.citations[0].available).toBe(false);
      await db().update(schema.knowledgeDocument).set({ status: "ready" }).where(eq(schema.knowledgeDocument.id, cited.documentId!));
    });

    it("模型判定资料不足时不论阈值一律转人工，原因记 low_confidence，审计带资料不足标记（RULE-KB-003）", async () => {
      const [conv] = await db()
        .insert(schema.conversation)
        .values({ merchantId: ctx.merchant.id, shopId: shop.id, platform: "tiktok", externalConversationId: `c-${randomUUID()}`, buyerExternalId: "b2", buyerName: "买家二", handlingState: "bot" })
        .returning();
      await db().update(schema.receptionSettings).set({ confidenceThreshold: 0.5 }).where(eq(schema.receptionSettings.merchantId, ctx.merchant.id));
      await buyerSays(conv.id, "这个能连接 iPad 吗");
      const [usageBefore] = await db().select().from(schema.usagePeriod).where(eq(schema.usagePeriod.merchantId, ctx.merchant.id));
      await setAiStub("insufficient");
      await generateDraft({ conversationId: conv.id, mode: "assist" });
      expect(await db().select().from(schema.draft).where(eq(schema.draft.conversationId, conv.id))).toEqual([]);
      const [after] = await db().select().from(schema.conversation).where(eq(schema.conversation.id, conv.id));
      expect(after).toMatchObject({ handlingState: "awaiting_human", handoffReason: "low_confidence" });
      const [evt] = await db()
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.targetId, conv.id), eq(schema.auditLog.action, "handoff")));
      expect(evt.data).toMatchObject({ reason: "low_confidence", insufficient: true, retrieval_degraded: false });
      const [usageAfter] = await db().select().from(schema.usagePeriod).where(eq(schema.usagePeriod.merchantId, ctx.merchant.id));
      expect(usageAfter.draftsUsed).toBe(usageBefore.draftsUsed);
    });

    it("测试问答：同链路回答、给出引用与检索明细，不计出稿用量；资料不足时显示会转人工", async () => {
      await setAiStub("normal");
      const [usageBefore] = await db().select().from(schema.usagePeriod).where(eq(schema.usagePeriod.merchantId, ctx.merchant.id));
      const res = await askKnowledge(ctx, { question: "保修多久", shopId: shop.id });
      expect(res).toMatchObject({ insufficient: false, wouldHandoff: false, handoffReason: null });
      expect(res.sources[0]).toMatchObject({ n: 1, fileUrl: expect.stringMatching(/^\/api\/v1\/files\//) });
      expect(res.retrieval?.rewrittenQuery).toBe("保修多久");
      expect(res.retrieval?.routes[0].chunks[0]).toMatchObject({ scoreDetails: { vectorScore: expect.any(Number) } });
      expect(res.retrieval?.merged[0].n).toBe(1);
      const [usageAfter] = await db().select().from(schema.usagePeriod).where(eq(schema.usagePeriod.merchantId, ctx.merchant.id));
      expect(usageAfter.draftsUsed).toBe(usageBefore.draftsUsed);
      expect(await db().select().from(schema.draft).where(eq(schema.draft.merchantId, ctx.merchant.id))).toHaveLength(1);

      const th = await askKnowledge(ctx, { question: "保修多久", shopId: shopTh.id });
      expect(th.retrieval?.merged.map((m) => m.documentId)).not.toContain(myOnlyId);

      await setAiStub("insufficient");
      const insufficient = await askKnowledge(ctx, { question: "能连接 iPad 吗" });
      expect(insufficient).toMatchObject({ insufficient: true, wouldHandoff: true, handoffReason: "low_confidence" });

      const lead = await addMember(ctx.merchant, "lead", [shopTh.id]);
      expect(await problemOf(askKnowledge(lead, { question: "保修多久", shopId: shop.id }))).toMatchObject({ status: 404 });
    });

    it("原文件预览只给有 knowledge.manage 的成员；员工 403", async () => {
      const row = await docRow(warrantyId);
      const agent = await addMember(ctx.merchant, "agent", [shop.id]);
      expect(await problemOf(downloadFile(agent, row.fileId))).toMatchObject({ status: 403 });
      const lead = await addMember(ctx.merchant, "lead", [shop.id]);
      const res = await downloadFile(lead, row.fileId);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-disposition")).toContain(encodeURIComponent("保修政策.txt"));
      await res.body?.cancel();
    });
  });

  describe("资料判分与回退（SAG2，§12.8「判分与回退」）", () => {
    // 本商户 MY 可用的资料 15 段：14 段合成 + 1 段带联系方式，都含「保修多久」（关键词分相同），正文长短各不相同（替身向量的距离互不相等）。
    // #k<序号> 供假 Jev 定概率；#x<序号> 是不该进候选的资料。只建资料，一次检索只有资料一类判分请求
    const topics = ["相机", "麦克风", "云台", "支架", "电池", "镜头", "遥控器", "充电器", "数据线", "收纳包", "滤镜", "补光灯", "三脚架", "存储卡"];
    const allMarkers = Array.from({ length: 15 }, (_, i) => i + 1);
    type JevReq = { state: { question: string }; questions: Record<string, { instructions: string }> };
    const markerOf = (s: string) => Number(/#k(\d+)/.exec(s)?.[1] ?? -1);
    const markersOf = (body: string) => Object.values((JSON.parse(body) as JevReq).questions).map((q) => markerOf(q.instructions));
    let sag: MemberContext;
    const ask = (original = "保修多久") => retrieveForDraft({ merchantId: sag.merchant.id, market: "MY", original, conversation: [], orderFacts: [] });

    beforeAll(async () => {
      await setKbStub("normal");
      const m = await newMerchant("资料判分");
      sag = ctxFor(m.merchant, m.membershipId, m.userId, "admin", null);
      for (const [i, topic] of topics.entries()) {
        const k = i + 1;
        await uploadReady(sag, `${topic}保修.txt`, text(`${topic}保修多久：${topic}保修 ${k} 个月，#k${k}。${"说明".repeat(k)}`), i % 2 ? { markets: ["MY"] } : {});
      }
      await uploadReady(sag, "联系方式.txt", text("售后保修多久：电话 +60 12-345 6789，邮箱 service@example.com，订单号 260915ABCD1234。#k15"), { markets: ["MY"] });
      // 不该进候选：只适用 TH、AI 可用关掉、已删除（下架）、别的商户
      await uploadReady(sag, "泰国站保修.txt", text("泰国站保修多久：保修 6 个月，#x1。"), { markets: ["TH"] });
      const off = await uploadReady(sag, "停用保修.txt", text("停用的保修多久：保修 3 个月，#x2。"));
      await docs.updateDocument(sag, off.id, { aiEnabled: false });
      const gone = await uploadReady(sag, "下架保修.txt", text("下架的保修多久：保修 1 个月，#x3。"));
      await docs.deleteDocument(sag, gone.id);
      const other = await newMerchant("资料判分隔离");
      await uploadReady(ctxFor(other.merchant, other.membershipId, other.userId, "admin", null), "别的商户保修.txt", text("别的商户保修多久：保修 24 个月，#x4。"));
    }, 60_000);

    it("判分成功：候选扩大到 15 段，按 Jev 概率取前 8 段、同分保留候选原顺序，选中基础结果之外的分块；编号、命中明细、引用与出稿载荷对上", async () => {
      // 不判分：改写替身返回原话，两路相同，各留 10 段，合并取前 8 段
      const plain = (await ask())!;
      const [rwIds, ogIds] = plain.routes.map((a) => a.chunks.map((c) => c.chunkId));
      expect(ogIds).toEqual(rwIds);
      expect(rwIds).toHaveLength(10);
      expect(plain.merged.map((m) => [m.n, m.chunk.chunkId])).toEqual(rwIds.slice(0, 8).map((id, i) => [i + 1, id]));
      const base = new Set(plain.routes[0].chunks.map((c) => markerOf(c.text)));

      // 基础结果之外的同为 0.9，基础结果里的按序号 0.01–0.15；answers 倒序返回
      const prob = (k: number) => (base.has(k) ? k / 100 : 0.9);
      const sent: string[] = [];
      jevCtl.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        const body = String(init?.body);
        sent.push(body);
        const answers = Object.fromEntries(
          Object.entries((JSON.parse(body) as JevReq).questions)
            .reverse()
            .map(([key, q]) => [key, { noul: prob(markerOf(q.instructions)) }]),
        );
        return new Response(JSON.stringify({ answers }), { status: 200, headers: { "content-type": "application/json" } });
      }) as typeof fetch;
      try {
        const ranked = (await ask())!;
        expect(sent).toHaveLength(1);
        expect(ranked).toMatchObject({ rewrittenQuery: "保修多久", degraded: false, degradedReason: null, qa: null, cards: null });
        // 命中明细换成两路扩大候选（各 15 段，含基础结果）；交给 Jev 的是两路交替去重后的顺序
        expect(ranked.routes.map((a) => [a.kind, a.mode, a.error, a.chunks.length])).toEqual([
          ["rewritten", "hybrid", null, 15],
          ["original", "hybrid", null, 15],
        ]);
        // 前提：15 段与问题的向量分互不相等，取 20 条与取 50 条的排序一致
        expect(new Set(ranked.routes[0].chunks.map((c) => c.vectorScore)).size).toBe(15);
        expect(rwIds.every((id) => ranked.routes[0].chunks.some((c) => c.chunkId === id))).toBe(true);
        const order = markersOf(sent[0]);
        expect(order).toEqual(interleave(ranked.routes[0].chunks, ranked.routes[1].chunks, (c) => c.chunkId, 50).map((c) => markerOf(c.text)));
        expect([...order].sort((a, b) => a - b)).toEqual(allMarkers);

        // 基础结果之外的 5 段同分，按候选原顺序排前；余下 3 段取基础结果里概率最高的
        const outside = order.filter((k) => !base.has(k));
        expect(outside).toHaveLength(5);
        const expected = [...outside, ...[...base].sort((a, b) => b - a)].slice(0, 8);
        expect(ranked.merged.map((m) => [m.n, markerOf(m.chunk.text)])).toEqual(expected.map((k, i) => [i + 1, k]));
        expect(ranked.merged.filter((m) => !rwIds.includes(m.chunk.chunkId))).toHaveLength(5);
        expect(ranked.merged.every((m) => ranked.routes.some((a) => a.chunks.some((c) => c.chunkId === m.chunk.chunkId)))).toBe(true);

        // 引用与出稿载荷按入选编号对上（本商户没有问答，编号从 1 起）
        const [first, last] = [ranked.merged[0].chunk, ranked.merged[7].chunk];
        expect(citationsFrom(ranked, [1, 8, 1, 99])).toEqual([
          { n: 1, kind: "document", documentId: first.documentId, name: first.name },
          { n: 8, kind: "document", documentId: last.documentId, name: last.name },
        ]);
        expect(knowledgePayload(ranked, "zh")?.map((p) => [p.n, markerOf(p.text)])).toEqual(expected.map((k, i) => [i + 1, k]));
      } finally {
        jevCtl.fetch = null;
      }
    });

    it("隔离与脱敏：只把本商户、本站点可用的资料交给 Jev，一类一次请求、不带 key；问题与候选里的电话、邮箱、订单号只剩占位", async () => {
      const sent: Array<{ url: string; auth: string | null; body: string }> = [];
      jevCtl.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const body = String(init?.body);
        sent.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), body });
        const answers = Object.fromEntries(Object.keys((JSON.parse(body) as JevReq).questions).map((key) => [key, { noul: 0.5 }]));
        return new Response(JSON.stringify({ answers }), { status: 200, headers: { "content-type": "application/json" } });
      }) as typeof fetch;
      try {
        const r = (await ask())!;
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ url: JEV_URL, auth: "Bearer test-jev-key" });
        expect(sent[0].body).not.toContain("test-jev-key");
        // 候选正好是本商户 MY 可用的 15 段：没有只适用 TH、AI 可用关掉、已删除、别的商户的资料
        expect(markersOf(sent[0].body).sort((a, b) => a - b)).toEqual(allMarkers);
        expect(sent[0].body).not.toMatch(/#x\d/);
        // 检索结果里的分块是原文，交给 Jev 的候选只剩占位
        expect(r.routes[0].chunks.find((c) => markerOf(c.text) === 15)?.text).toContain("service@example.com");
        const req = JSON.parse(sent[0].body) as JevReq;
        expect(req.state.question).toBe("保修多久");
        expect(Object.values(req.questions).every((q) => q.instructions.includes("候选资料片段"))).toBe(true);
        expect(Object.values(req.questions).find((q) => markerOf(q.instructions) === 15)?.instructions).toContain("售后保修多久：电话 [号码]，邮箱 [邮箱]，订单号 [号码]。#k15");
        for (const raw of ["12-345 6789", "service@example.com", "260915ABCD1234"]) expect(sent[0].body).not.toContain(raw);

        // 问题里带电话、邮箱、订单号：问题换成占位，候选照样是 15 段
        sent.length = 0;
        await ask("保修多久？我的电话 +60 12-345 6789，邮箱 buyer@example.com，订单 2609151234567");
        expect(sent).toHaveLength(1);
        const withContact = JSON.parse(sent[0].body) as JevReq;
        expect(withContact.state.question).toBe("保修多久？我的电话 [号码]，邮箱 [邮箱]，订单 [号码]");
        expect(markersOf(sent[0].body).sort((a, b) => a - b)).toEqual(allMarkers);
        for (const raw of ["12-345 6789", "buyer@example.com", "2609151234567", "service@example.com", "260915ABCD1234"]) expect(sent[0].body).not.toContain(raw);
      } finally {
        jevCtl.fetch = null;
      }
    });

    it("回退对拍：Jev 拒绝（403）、返回不完整、超时、网络出错时，资料的命中明细、入选与降级标记逐项同不判分，每次只请求一次", async () => {
      const view = (r: Awaited<ReturnType<typeof ask>>) => r && { ...r, latencyMs: 0, routes: r.routes.map((a) => ({ ...a, latencyMs: 0 })) };
      const plain = view(await ask());
      expect(plain?.merged).toHaveLength(8);
      type Fetch = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
      const cases: Array<[string, Fetch]> = [
        ["拒绝", async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 })],
        ["返回不完整", async () => new Response(JSON.stringify({ answers: { c0: { noul: 0.5 } } }), { status: 200, headers: { "content-type": "application/json" } })],
        // 只在超时中止时 reject
        [
          "超时",
          (_url, init) =>
            new Promise<Response>((_, reject) => {
              const signal = init?.signal;
              if (signal) signal.addEventListener("abort", () => reject(signal.reason));
            }),
        ],
        [
          "网络出错",
          async () => {
            throw new TypeError("fetch failed");
          },
        ],
      ];
      try {
        for (const [label, impl] of cases) {
          let calls = 0;
          jevCtl.fetch = ((url: string | URL | Request, init?: RequestInit) => {
            calls += 1;
            return impl(url, init);
          }) as typeof fetch;
          expect(view(await ask()), label).toEqual(plain);
          expect(calls, label).toBe(1);
        }
      } finally {
        jevCtl.fetch = null;
      }
    });
  });
});

describe("测试问答限流（§15）", () => {
  it("每商户每分钟 20 次，第 21 次 429，过了一分钟恢复", async () => {
    const { takeTestQuota } = await import("./ask");
    const id = randomUUID();
    const t0 = 1_000_000;
    for (let i = 0; i < 20; i++) takeTestQuota(id, t0 + i);
    expect(() => takeTestQuota(id, t0 + 30_000)).toThrow(/每分钟最多 20 次/);
    expect(() => takeTestQuota(id, t0 + 60_000)).not.toThrow();
  });
});

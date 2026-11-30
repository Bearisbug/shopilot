// 检索替身（KNOWLEDGE_MODE=stub，API-MOCK-010）：本机与测试的资料解析不调 Cloudflare。
// 条目只存在本进程内存里（入库的上传、查状态、读分块都在同一个 knowledge.ingest 任务里完成）。
// 下一次入库的表现由 dev_knowledge_stub 决定：ingest_error 让条目索引报错；sticky 为否时用一次回到 normal。
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/server/db/client";
import type { KnowledgeSearchService, RemoteChunk, RemoteItem } from "./types";

type StubItem = RemoteItem & { chunks: RemoteChunk[] };
type StubNext = "normal" | "ingest_error";

export const STUB_CHUNK_CHARS = 1_500;
export const STUB_INGEST_ERROR = "workers_ai_timeout_error（替身）";
const TEXT_EXT = /\.(md|txt|csv|html?)$/i;

const g = globalThis as unknown as { __shopilotKbStub?: Map<string, Map<string, StubItem>> };
function store(instance: string): Map<string, StubItem> {
  g.__shopilotKbStub ??= new Map();
  let m = g.__shopilotKbStub.get(instance);
  if (!m) {
    m = new Map();
    g.__shopilotKbStub.set(instance, m);
  }
  return m;
}

/** 替身解析：文本类按 1,500 字切块，其余格式生成一段「替身解析：<文件名>」 */
export function stubChunkTexts(key: string, data: Uint8Array, fileName: string): string[] {
  if (!TEXT_EXT.test(key)) return [`替身解析：${fileName}`];
  let text = new TextDecoder().decode(data);
  if (/\.html?$/i.test(key)) text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return [`替身解析：${fileName}`];
  const chars = [...text];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += STUB_CHUNK_CHARS) out.push(chars.slice(i, i + STUB_CHUNK_CHARS).join(""));
  return out;
}

/** 取下一次入库表现并按需消耗；条件更新保证「用一次」只给到一个条目 */
async function take(): Promise<StubNext> {
  const [row] = await db().select().from(schema.devKnowledgeStub).where(eq(schema.devKnowledgeStub.id, 1)).limit(1);
  const next = (row?.next ?? "normal") as StubNext;
  if (!row || next !== "ingest_error") return "normal";
  if (row.sticky) return next;
  const consumed = await db()
    .update(schema.devKnowledgeStub)
    .set({ next: "normal", updatedAt: new Date() })
    .where(and(eq(schema.devKnowledgeStub.id, 1), eq(schema.devKnowledgeStub.next, next), eq(schema.devKnowledgeStub.sticky, false)))
    .returning({ id: schema.devKnowledgeStub.id });
  return consumed.length ? next : "normal";
}

export function stubSearchService(): KnowledgeSearchService {
  return {
    mode: "stub",
    pollIntervalMs: 50,
    async createInstance(name) {
      store(name);
    },
    async deleteInstance(name) {
      g.__shopilotKbStub?.delete(name);
    },
    async uploadItem(instance, item) {
      const next = await take();
      const [doc] = await db().select({ name: schema.knowledgeDocument.name }).from(schema.knowledgeDocument).where(eq(schema.knowledgeDocument.id, item.metadata.document_id)).limit(1);
      const id = randomUUID().replace(/-/g, "");
      const texts = next === "ingest_error" ? [] : stubChunkTexts(item.key, item.data, doc?.name ?? item.key);
      const stubItem: StubItem = {
        id,
        key: item.key,
        status: next === "ingest_error" ? "error" : "completed",
        error: next === "ingest_error" ? STUB_INGEST_ERROR : null,
        chunksCount: texts.length,
        chunks: texts.map((text, i) => ({ id: `${id}-${i + 1}`, text })),
      };
      const items = store(instance);
      for (const [k, v] of items) if (v.key === item.key) items.delete(k);
      items.set(id, stubItem);
      return { id, key: item.key, status: "queued", error: null, chunksCount: 0 };
    },
    async getItem(instance, itemId) {
      const it = store(instance).get(itemId);
      return it ? { id: it.id, key: it.key, status: it.status, error: it.error, chunksCount: it.chunksCount } : null;
    },
    async findItem(instance, key) {
      for (const it of store(instance).values()) if (it.key === key) return { id: it.id, key: it.key, status: it.status, error: it.error, chunksCount: it.chunksCount };
      return null;
    },
    async deleteItem(instance, itemId) {
      store(instance).delete(itemId);
    },
    async listChunks(instance, itemId) {
      return store(instance).get(itemId)?.chunks ?? [];
    },
  };
}

// 悬浮助手的附件（DESIGN §8「悬浮助手」附件、API-ASSIST-007…009）：先上传、核对类型、提取文字，发问时挂到提问上。
// 只有上传人能看、能删；没发出去的附件 24 小时后在下次上传时清掉；删对话时连同磁盘文件一起删。
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { and, count, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { ASSISTANT_ATTACH, ASSISTANT_TYPES_TEXT, assistantExt, type AssistantAttachmentView } from "@/contracts/assistant";
import type { MemberContext } from "@/server/auth/context";
import { db, schema } from "@/server/db/client";
import { dataPath, removeDataFile, writeDataFile } from "@/server/files/storage";
import { notFound, Problem } from "@/server/http/problem";
import { extractText, sniff } from "./extract";

const A = schema.assistantAttachment;
type Row = typeof A.$inferSelect;
const PENDING_TTL_MS = 24 * 3600_000;
const MB = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

/** 文件名只留最后一段，去掉控制字符，最多 120 字 */
export function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const chars = [...base.replace(/[\u0000-\u001f\u007f<>]/g, "").trim()];
  return chars.length > 120 ? chars.slice(-120).join("") : chars.join("") || "附件";
}

export function attachmentView(r: Row): AssistantAttachmentView {
  const kept = Math.min(r.chars, ASSISTANT_ATTACH.textChars);
  return { id: r.id, name: r.name, kind: r.kind, format: r.format, size: r.size, url: `/api/v1/assistant/attachments/${r.id}`, width: r.width, height: r.height, chars: r.chars, cut: r.chars - kept };
}

async function removeRows(rows: Pick<Row, "id" | "path">[]) {
  if (!rows.length) return;
  await db()
    .delete(A)
    .where(inArray(A.id, rows.map((r) => r.id)));
  await Promise.all(rows.map((r) => removeDataFile(r.path)));
}

/** POST /assistant/attachments：上传一个附件（multipart，字段 file） */
export async function uploadAttachment(ctx: MemberContext, req: Request, now = new Date()): Promise<AssistantAttachmentView> {
  // 先清掉本人 24 小时前上传、一直没发出去的
  const stale = await db()
    .select({ id: A.id, path: A.path })
    .from(A)
    .where(and(eq(A.membershipId, ctx.membership.id), isNull(A.messageId), lt(A.createdAt, new Date(now.getTime() - PENDING_TTL_MS))));
  await removeRows(stale);
  const [{ n }] = await db()
    .select({ n: count() })
    .from(A)
    .where(and(eq(A.membershipId, ctx.membership.id), isNull(A.messageId)));
  if (n >= ASSISTANT_ATTACH.pending) throw new Problem("rate-limited", { detail: `还有 ${n} 个附件没发出去，先发出去或删掉一些再传。`, code: "assistant_attach_pending" });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new Problem("validation", { detail: "请用 multipart/form-data 上传，字段名 file。" });
  }
  const file = form.get("file");
  if (!file || typeof file === "string") throw new Problem("validation", { detail: "没有收到文件。" });
  const name = cleanName(file.name);
  const ext = assistantExt(name);
  if (!ext) throw new Problem("unsupported-type", { detail: `「${name}」这种文件附不了。能附的有：${ASSISTANT_TYPES_TEXT}。`, code: "assistant_attach_type" });
  if (file.size > ASSISTANT_ATTACH.fileBytes) throw new Problem("too-large", { detail: `「${name}」超过 ${MB(ASSISTANT_ATTACH.fileBytes)}，附不了。`, code: "assistant_attach_size" });
  const buf = Buffer.from(await file.arrayBuffer());
  if (!buf.length) throw new Problem("validation", { detail: `「${name}」是空文件。`, code: "attachment_unreadable" });
  const kind = sniff(ext, buf);
  const extracted = kind.kind === "file" ? await extractText(kind.format, buf) : null;

  const id = uuidv7();
  const rel = `assistant/${ctx.merchant.id}/${ctx.membership.id}/${id}.${kind.format}`;
  await writeDataFile(rel, buf);
  const [row] = await db()
    .insert(A)
    .values({
      id,
      merchantId: ctx.merchant.id,
      membershipId: ctx.membership.id,
      name,
      kind: kind.kind,
      format: kind.format,
      mime: kind.mime,
      size: buf.length,
      path: rel,
      width: kind.kind === "image" ? kind.width : null,
      height: kind.kind === "image" ? kind.height : null,
      text: extracted?.text ?? null,
      chars: extracted?.chars ?? 0,
    })
    .returning();
  return attachmentView(row);
}

async function ownAttachment(ctx: MemberContext, id: string): Promise<Row> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("没有这个附件。");
  const [row] = await db()
    .select()
    .from(A)
    .where(and(eq(A.id, id), eq(A.membershipId, ctx.membership.id)))
    .limit(1);
  if (!row) throw notFound("没有这个附件。");
  return row;
}

/** GET /assistant/attachments/{id}：只给上传人；图片直接显示，其余下载 */
export async function downloadAttachment(ctx: MemberContext, id: string): Promise<Response> {
  const row = await ownAttachment(ctx, id);
  const full = dataPath(row.path);
  const info = await stat(full).catch(() => null);
  if (!info) throw notFound("文件已不存在。");
  return new Response(Readable.toWeb(createReadStream(full)) as ReadableStream<Uint8Array>, {
    headers: {
      "content-type": row.mime,
      "content-length": String(info.size),
      "content-disposition": `${row.kind === "image" ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      "cache-control": "private, max-age=300",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

/** DELETE /assistant/attachments/{id}：只能删还没发出去的（发出去的随对话一起删） */
export async function deleteAttachment(ctx: MemberContext, id: string): Promise<void> {
  const row = await ownAttachment(ctx, id);
  if (row.messageId) throw new Problem("not-allowed", { detail: "这个附件已经发出去了，删对话时会一起删。", code: "assistant_attach_sent" });
  await removeRows([row]);
}

/** 发问时：核对附件都是本人刚上传、还没发出去的，合计不超上限；按提交的顺序返回 */
export async function claimAttachments(ctx: MemberContext, ids: string[]): Promise<Row[]> {
  if (!ids.length) return [];
  const uniq = [...new Set(ids)];
  const rows = await db()
    .select()
    .from(A)
    .where(and(inArray(A.id, uniq), eq(A.membershipId, ctx.membership.id), isNull(A.messageId)));
  if (rows.length !== uniq.length) throw new Problem("validation", { detail: "有附件找不到了，去掉它再发。", code: "assistant_attach_missing" });
  const total = rows.reduce((s, r) => s + r.size, 0);
  if (total > ASSISTANT_ATTACH.totalBytes) throw new Problem("too-large", { detail: `附件合计超过 ${MB(ASSISTANT_ATTACH.totalBytes)}，去掉几个再发。`, code: "assistant_attach_total" });
  return uniq.map((id) => rows.find((r) => r.id === id)!);
}

export async function linkAttachments(rows: Row[], chatId: string, messageId: string) {
  if (!rows.length) return;
  await db()
    .update(A)
    .set({ chatId, messageId })
    .where(
      inArray(
        A.id,
        rows.map((r) => r.id),
      ),
    );
}

export async function unlinkAttachments(rows: Row[]) {
  if (!rows.length) return;
  await db()
    .update(A)
    .set({ chatId: null, messageId: null })
    .where(
      inArray(
        A.id,
        rows.map((r) => r.id),
      ),
    );
}

/** 一批消息的附件，按消息分组 */
export async function attachmentsOf(messageIds: string[]): Promise<Map<string, Row[]>> {
  const out = new Map<string, Row[]>();
  if (!messageIds.length) return out;
  const rows = await db().select().from(A).where(inArray(A.messageId, messageIds)).orderBy(A.createdAt, A.id);
  for (const r of rows) out.set(r.messageId!, [...(out.get(r.messageId!) ?? []), r]);
  return out;
}

/** 删对话前调用：删掉这些对话里的附件和磁盘文件；清空历史时只删已发出去的，输入框里还没发的留着 */
export async function removeChatFiles(where: { chatIds: string[] } | { membershipId: string }) {
  const rows =
    "chatIds" in where
      ? where.chatIds.length
        ? await db().select({ id: A.id, path: A.path }).from(A).where(inArray(A.chatId, where.chatIds))
        : []
      : await db()
          .select({ id: A.id, path: A.path })
          .from(A)
          .where(and(eq(A.membershipId, where.membershipId), isNotNull(A.chatId)));
  await removeRows(rows);
}

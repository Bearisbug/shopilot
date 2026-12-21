// 悬浮助手的替身模型（AI_MODE=stub，DESIGN §8「悬浮助手」）：按问题里的关键词决定调哪个工具，回答由页面快照与工具结果拼成，结果确定，测试可跑。
// 带附件时回答里逐个写出附件名，文件再带开头几个字，图片写明收到了第几张。
// 问题里带「替身出错」时抛模型错误，带「慢慢说」时一段长回答慢慢流出（用来试停止生成）。替身记次数不记 token。
import { AiError, type StreamEvent, type StreamMessage, type StreamTool } from "@/server/ai/client";
import { FOLLOW_MARK, userText } from "./prompt";
import { TOOL_LABELS } from "./tools";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

type Pick = { name: string; args: Record<string, unknown> };

/** 问题 → 工具：只挑这次请求里有的工具 */
function pickTool(question: string, path: string, has: (n: string) => boolean): Pick | null {
  const token = question.match(/[「“"]([^」”"]{2,40})[」”"]/)?.[1] ?? question.match(/[A-Za-z0-9][A-Za-z0-9-]{3,}/)?.[0];
  const conv = path.match(/^\/wb\/([0-9a-f-]{36})/i)?.[1];
  const order = path.match(/[?&]order=([0-9a-f-]{36})/i)?.[1];
  if (has("ask_voc") && /买家之声|问题率|抱怨|VOC/i.test(question)) return { name: "ask_voc", args: { question } };
  if (has("find_orders") && /订单/.test(question)) return { name: "find_orders", args: order && !token ? { order_id: order } : token ? { q: token } : {} };
  if (has("read_conversation") && /会话|聊天|买家说/.test(question) && (conv || UUID.test(question))) return { name: "read_conversation", args: { conversation_id: conv ?? question.match(UUID)![0] } };
  if (has("search_knowledge") && /知识库|问答/.test(question)) return { name: "search_knowledge", args: { q: token ?? "退款" } };
  if (has("search") && /搜|找/.test(question) && token) return { name: "search", args: { q: token } };
  return null;
}

const lastUser = (messages: StreamMessage[]) => {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return i;
  return -1;
};

async function* say(text: string, pace: number): AsyncGenerator<StreamEvent> {
  const chars = [...text];
  for (let i = 0; i < chars.length; i += 6) {
    if (pace) await new Promise((r) => setTimeout(r, pace));
    yield { type: "text", delta: chars.slice(i, i + 6).join("") };
  }
}

export async function* stubAssistant(messages: StreamMessage[], tools: StreamTool[]): AsyncGenerator<StreamEvent> {
  const at = lastUser(messages);
  const user = userText(messages[at]);
  const last = messages[at];
  const images = last.role === "user" && typeof last.content !== "string" ? last.content.filter((p) => p.type === "image_url").length : 0;
  const files = [...user.matchAll(/<attachment name="([^"]*)" type="([^"]*)"[^>]*>\n?([\s\S]*?)\n?<\/attachment>/g)].map((m) =>
    m[2] === "图片" ? `${m[1]}（${m[3].startsWith("随消息附上") ? `图片，收到了 ${images} 张里的一张` : m[3]}）` : `${m[1]}（${m[2]}，开头是：「${[...m[3].replace(/\s+/g, " ").trim()].slice(0, 30).join("")}」）`,
  );
  const attached = files.length ? `附件：${files.join("、")}。` : "";
  const question = user.slice(user.lastIndexOf("问题：") + 3).trim();
  const page = user.match(/<page name="([^"]*)" path="([^"]*)">\n([\s\S]*?)\n<\/page>/);
  const [pageName, path, body] = page ? [page[1], page[2], page[3].replace(/^地址里的参数：.*\n/, "")] : ["当前页面", "/", ""];
  if (question.includes("替身出错")) throw new AiError("model_error", "替身：模型出错");
  const pace = question.includes("慢慢说") ? 150 : 12;
  const after = messages.slice(at + 1);
  const end = (): StreamEvent => ({ type: "end", toolCalls: [], usage: null, model: "stub" });

  if (after.length === 0) {
    const pick = pickTool(question, path, (n) => tools.some((t) => t.name === n));
    if (pick) {
      yield { type: "end", toolCalls: [{ id: "stub_call_1", type: "function", function: { name: pick.name, arguments: JSON.stringify(pick.args) } }], usage: null, model: "stub" };
      return;
    }
    const head = [...body.replace(/\s+/g, " ").trim()].slice(0, 60).join("");
    const long = question.includes("慢慢说") ? "这是一段很长的回答，用来试停止生成。".repeat(20) : "";
    yield* say(`（替身回答）你在看「${pageName}」，页面上读到 ${[...body].length} 个字，开头是：「${head}」。${attached}你问的是「${question}」。${long}\n${FOLLOW_MARK}这页还有什么要注意的|帮我总结一下`, pace);
    yield end();
    return;
  }
  // 工具已经回来了：把每个工具结果的开头拼进回答
  const results = after.filter((m): m is Extract<StreamMessage, { role: "tool" }> => m.role === "tool");
  const calls = after.flatMap((m) => (m.role === "assistant" ? (m.tool_calls ?? []) : []));
  const lines = results.map((r) => {
    const name = calls.find((c) => c.id === r.tool_call_id)?.function.name ?? "";
    return `- ${TOOL_LABELS[name] ?? name}：${[...r.content.replace(/^【[^】]*】\n/, "")].slice(0, 120).join("")}`;
  });
  yield* say(`（替身回答）${attached}查到了：\n${lines.join("\n")}\n${FOLLOW_MARK}再看看别的|换个条件查`, pace);
  yield end();
}

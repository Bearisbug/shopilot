// 悬浮助手的替身模型（AI_MODE=stub，DESIGN §8「悬浮助手」）：按问题里的关键词决定调哪个工具，回答由页面快照与工具结果拼成，结果确定，测试可跑。
// 读数据（read_data）：问题里写「读数据：数据项名」就读那一项；否则按关键词挑（平台口径、看板、店铺、质检、工单、团队、套餐…），都没中而问题在问数时读当前页面的第一个数据项。
// 带附件时回答里逐个写出附件名，文件再带开头几个字，图片写明收到了第几张。
// 问题里带「替身出错」时抛模型错误，带「慢慢说」时一段长回答慢慢流出（用来试停止生成），带「样式示例」时慢慢流出一段用到全部 Markdown 样式的回答（用来验收渲染）。替身记次数不记 token。
import { AiError, type StreamEvent, type StreamMessage, type StreamTool } from "@/server/ai/client";
import { FOLLOW_MARK, userText } from "./prompt";
import { TOOL_LABELS } from "./tools";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

type Pick = { name: string; args: Record<string, unknown> };

/** 问题里的词 → read_data 的数据项 */
const DATA_KEYWORDS: Array<[RegExp, string]> = [
  [/平台口径|回复率|店铺评分/, "dashboard_platform"],
  [/按人|每个人/, "dashboard_people"],
  [/看板|采纳率|首响|转人工/, "dashboard"],
  [/店铺|连接|授权/, "shops"],
  [/质检|抽检/, "quality_overview"],
  [/工单/, "tickets"],
  [/成员|团队|同事/, "members"],
  [/套餐|用量/, "billing"],
  [/接待模式|接待设置/, "reception"],
  [/通知/, "notifications"],
];

/** 问题 → 工具：只挑这次请求里有的工具 */
function pickTool(question: string, path: string, pageItems: string[], has: (n: string) => boolean): Pick | null {
  const token = question.match(/[「“"]([^」”"]{2,40})[」”"]/)?.[1] ?? question.match(/[A-Za-z0-9][A-Za-z0-9-]{3,}/)?.[0];
  const conv = path.match(/^\/wb\/([0-9a-f-]{36})/i)?.[1];
  const order = path.match(/[?&]order=([0-9a-f-]{36})/i)?.[1];
  // 准备操作：「建工单」「转交给「名字」」「存成问答「问法」」
  if (has("prepare_ticket") && /建.{0,4}工单/.test(question) && (conv || order)) return { name: "prepare_ticket", args: { type: "internal", ...(conv ? { conversation_id: conv } : { order_id: order }), note: question } };
  if (has("prepare_transfer") && /转交|改派/.test(question) && conv && token) return { name: "prepare_transfer", args: { conversation_id: conv, to: token } };
  if (has("prepare_qa") && /存.{0,6}问答/.test(question) && token) return { name: "prepare_qa", args: { questions: [token], answer: `关于「${token}」的标准回复（替身写的）`, stage: "any" } };
  if (has("prepare_practice") && /练习|想练|模拟买家/.test(question)) return { name: "prepare_practice", args: token ? { buyer: token } : { scenario: "broken" } };
  if (has("prepare_bench") && /测.{0,6}(AI|准)/.test(question)) return { name: "prepare_bench", args: { set: "qa" } };
  if (has("ask_voc") && /买家之声|问题率|抱怨|VOC/i.test(question)) return { name: "ask_voc", args: { question } };
  if (has("find_orders") && /订单/.test(question)) return { name: "find_orders", args: order && !token ? { order_id: order } : token ? { q: token } : {} };
  if (has("read_conversation") && /会话|聊天|买家说/.test(question) && (conv || UUID.test(question))) return { name: "read_conversation", args: { conversation_id: conv ?? question.match(UUID)![0] } };
  if (has("search_knowledge") && /知识库|问答/.test(question)) return { name: "search_knowledge", args: { q: token ?? "退款" } };
  if (has("search") && /搜|找/.test(question) && token) return { name: "search", args: { q: token } };
  if (has("read_data")) {
    const item = question.match(/读数据[:：]\s*([a-z_]+)/)?.[1] ?? DATA_KEYWORDS.find(([re]) => re.test(question))?.[1] ?? (/多少|几个|几家|怎么样|数据/.test(question) ? pageItems[0] : undefined);
    if (item) return { name: "read_data", args: { item } };
  }
  return null;
}

/** 「样式示例」的固定回答：标题、强调、引用块草稿、代码块草稿、表格、有序与嵌套列表、分隔线、站内与外部链接、长单号 */
const STYLE_SAMPLE = `## 处理建议

买家 **Maria Santos** 问包裹到哪了，*先安抚再给单号*，~~不要承诺具体到货日~~。订单号 \`VD0000001283\`。

> 您好，您的包裹已经从仓库发出，目前在转运途中。
> 物流单号是 SPXPH0123456789012345，可以在物流页面查看最新进度。

\`\`\`text
Hi Maria, your parcel has left our warehouse and is on its way. Tracking number: SPXPH0123456789012345. Thanks for your patience!
\`\`\`

| 订单 | 状态 | 物流单号 | 金额 |
| --- | --- | --- | ---: |
| VD0000001283 | 运输中 | SPXPH0123456789012345 | ₱1,299.00 |
| VD0000001280 | 待发货 | — | ₱560.00 |

1. 先回复上面的草稿
2. 再核对物流：
   - 超过 7 天没更新就开工单
   - 买家要退款先看 [退款规则](/knowledge)
3. 处理完在 [订单 VD0000001283](/orders?order=11111111-1111-1111-1111-111111111111) 里备注

---

外部资料只给文字：[Shopee 卖家中心](https://seller.shopee.ph/portal)。长链接照样折行：https://seller.shopee.ph/portal/sale/order/detail/VD0000001283?tab=logistics&from=assistant

${FOLLOW_MARK}再给一版更短的|换成英文`;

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
  if (question.includes("样式示例")) {
    yield* say(STYLE_SAMPLE, 60);
    yield { type: "end", toolCalls: [], usage: null, model: "stub" };
    return;
  }
  const pace = question.includes("慢慢说") ? 150 : 12;
  const after = messages.slice(at + 1);
  const end = (): StreamEvent => ({ type: "end", toolCalls: [], usage: null, model: "stub" });

  if (after.length === 0) {
    const pageItems = user.match(/这页的数据项：([^\n]*)/)?.[1].split("、") ?? [];
    const pick = pickTool(question, path, pageItems, (n) => tools.some((t) => t.name === n));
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
    return `- ${TOOL_LABELS[name] ?? name}：${[...r.content.replace(/^【[^】]*】\n/, "")].slice(0, 400).join("")}`;
  });
  yield* say(`（替身回答）${attached}查到了：\n${lines.join("\n")}\n${FOLLOW_MARK}再看看别的|换个条件查`, pace);
  yield end();
}

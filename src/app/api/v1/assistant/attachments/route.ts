import { json, route } from "@/server/http/route";
import { uploadAttachment } from "@/server/assistant/attachments";

// API-ASSIST-007 上传助手附件（multipart，字段 file）：类型按内容核对，文件在服务端提取文字；只有上传人能看
export const POST = route({ auth: "member", handler: async ({ ctx, req }) => json(await uploadAttachment(ctx, req), 201) });

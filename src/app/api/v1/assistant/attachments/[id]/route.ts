import { route } from "@/server/http/route";
import { deleteAttachment, downloadAttachment } from "@/server/assistant/attachments";

// API-ASSIST-008 看或下载本人的助手附件：图片直接显示，其余下载
export const GET = route({ auth: "member", handler: ({ ctx, params }) => downloadAttachment(ctx, String(params.id)) });

// API-ASSIST-009 删掉还没发出去的助手附件
export const DELETE = route({ auth: "member", handler: async ({ ctx, params }) => deleteAttachment(ctx, String(params.id)) });

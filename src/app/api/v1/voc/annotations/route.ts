import { vocAnnotationBody, vocAnnotationQuery } from "@/contracts/voc-v2";
import { json, route } from "@/server/http/route";
import { createVocAnnotation, listVocAnnotations } from "@/server/voc/annotations";

// API-VOC-035 趋势图标注：某天发生了什么（发固件、大促），可限定产品或市场
export const GET = route({ auth: "member", perm: "dashboard.view", query: vocAnnotationQuery, handler: ({ ctx, query }) => listVocAnnotations(ctx, query) });

export const POST = route({ auth: "member", perm: "dashboard.view", body: vocAnnotationBody, handler: async ({ ctx, body }) => json(await createVocAnnotation(ctx, body), 201) });

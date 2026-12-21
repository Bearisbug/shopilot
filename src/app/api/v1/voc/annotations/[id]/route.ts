import { route } from "@/server/http/route";
import { deleteVocAnnotation } from "@/server/voc/annotations";

// API-VOC-035 删一条标注：加的人或管理员
export const DELETE = route({
  auth: "member",
  perm: "dashboard.view",
  handler: async ({ ctx, params }) => {
    await deleteVocAnnotation(ctx, String(params.id));
    return new Response(null, { status: 204 });
  },
});

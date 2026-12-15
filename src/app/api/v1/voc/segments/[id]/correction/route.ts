import { vocCorrectionBody } from "@/contracts/voc";
import { route } from "@/server/http/route";
import { clearVocCorrection, saveVocCorrection } from "@/server/voc/service";

// FLOW-VOC 纠错：PUT 保存改后的类别、产品或「不是买家的问题」，和原标签相同等于撤销；DELETE 撤销纠错
export const PUT = route({
  auth: "member",
  perm: "dashboard.view",
  body: vocCorrectionBody,
  idempotency: "optional",
  handler: ({ ctx, params, body }) => saveVocCorrection(ctx, String(params.id), body),
});

export const DELETE = route({ auth: "member", perm: "dashboard.view", idempotency: "optional", handler: ({ ctx, params }) => clearVocCorrection(ctx, String(params.id)) });

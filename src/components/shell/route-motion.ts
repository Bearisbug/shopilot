import { createContext } from "react";
import { moduleOf, type NavModuleId } from "./nav-modules";

/** 换页过渡的种类，对应 motion.css 里的 vt-forward、vt-back、vt-fade；none 不做过渡 */
export type RouteMotion = "none" | "forward" | "back" | "fade";

/** 底栏从左到右的顺序（与 navModules 一致），换模块时往右是 forward、往左是 back */
const ORDER: readonly NavModuleId[] = ["today", "wb", "tickets", "orders", "dashboard", "knowledge", "quality", "voc", "reception", "admin"];

/** 商户设置、接待设置的各分组页地址有深有浅，但彼此并列 */
const PEER_AREAS = ["/settings", "/reception"];

const within = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
const depth = (pathname: string) => pathname.split("/").filter(Boolean).length;

/**
 * 从 from 换到 to（都是不带查询参数的地址）时主内容区用哪种过渡：
 * - 换模块：按底栏顺序左右滑；搜索页、账号页不属于模块，进出时交叉淡化；
 * - 同模块：并列的分组（groupHrefs）、设置分组之间交叉淡化；进详情 forward，退回 back；
 * - 工作台里换分组、开关会话不做：列表要随时能点，也不能在切换中露出上一位买家（REQ-OPS-003），手机上的进出由 motion.css 的 .wb-pane、.wb-list 接管；
 * - 地址相同（只改筛选、页签、对话框参数）不做。
 */
export function routeMotion(from: string, to: string, groupHrefs: readonly string[]): RouteMotion {
  if (from === to) return "none";
  const a = moduleOf(from);
  const b = moduleOf(to);
  if (a !== b) {
    if (!a || !b) return "fade";
    return ORDER.indexOf(b) > ORDER.indexOf(a) ? "forward" : "back";
  }
  if (a === "wb") return "none";
  if (PEER_AREAS.some((p) => within(from, p) && within(to, p))) return "fade";
  if (groupHrefs.includes(from) && groupHrefs.includes(to)) return "fade";
  const d = depth(to) - depth(from);
  return d > 0 ? "forward" : d < 0 ? "back" : "fade";
}

/** 正在进行的这次换页换了模块：桌面底栏的入口随当前模块展开、收起而挪位（app-shell 提供，bottom-bar 读） */
export const ModuleSwitch = createContext(false);

/** 浏览器开了省流量模式或在 2G 上：不主动预取、预读其他页面。服务器渲染时读不到，按不受限算，预取只在浏览器里发生 */
export function constrainedNetwork() {
  if (typeof navigator === "undefined") return false;
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!c && (c.saveData === true || (c.effectiveType ?? "").includes("2g"));
}

/** 给按默认方式预取的 Link：受限网络下关掉预取，其余情况不改 Link 的默认值 */
export const autoPrefetch = () => (constrainedNetwork() ? false : undefined);

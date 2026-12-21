// 三个视图、各抽屉共用的一份上下文：当前成员、时区、地址状态、名称查找、屏上的概览数据。
import type { Me } from "@/contracts/auth";
import type { VocOverview } from "@/contracts/voc";
import type { ShareTarget } from "./share-dialog";
import type { VocNames, VocParams } from "./voc-lib";

export type VocCtx = {
  me: Me;
  tz: string;
  params: VocParams;
  /** 当前视图时段下的概览：名称清单、会话合计、逐周的首尾日 */
  d: VocOverview;
  names: VocNames;
  /** 管理员：能改类别归属、维护对接人与清单、重新生成周简报 */
  isAdmin: boolean;
  openShare: (target: ShareTarget) => void;
};

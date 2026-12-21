// 买家之声页面取数的唯一出口。开发期走 fixtures/ 的假数据；接口到位后把下面一行换成
// `export const vocApi = api;`（import { api } from "@/lib/api"），再删掉 fixtures/ 目录即可，页面与 hook 不用动。
import { fixtureApi } from "./fixtures/server";

export const vocApi = fixtureApi;

import { redirect } from "next/navigation";

/** 今日看板并进「数据看板」的第一个页签；旧地址转过去 */
export default function TodayPage() {
  redirect("/dashboard");
}

import { redirect } from "next/navigation";

/** 老入口：默认进数学，学科切换在页面顶部常驻 */
export default function Home() {
  redirect("/math");
}

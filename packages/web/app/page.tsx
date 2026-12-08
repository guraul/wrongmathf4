import { isSubjectId } from "@wrongmath/core";

import HomeScreen from "./home-screen";

export const dynamic = "force-dynamic";

/** 首页：学科用选择块切换（?subject=english 可直达），不再做学科路由跳转 */
export default async function Home({ searchParams }: { searchParams: Promise<{ subject?: string; fromPaper?: string }> }) {
  const { subject, fromPaper } = await searchParams;
  const initialSubject = subject !== undefined && isSubjectId(subject) && subject === "english" ? "english" : "math";
  const paper = fromPaper !== undefined && /^[\w-]{1,64}$/.test(fromPaper) ? fromPaper : undefined;
  return <HomeScreen initialSubject={initialSubject} fromPaper={paper} />;
}

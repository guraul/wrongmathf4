import { redirect } from "next/navigation";

import { isSubjectId } from "@wrongmath/core";

/** 旧学科链接：/math、/english → 首页并带上学科选择，保持可用 */
export default async function LegacySubjectHome({ params }: { params: Promise<{ subject: string }> }) {
  const { subject } = await params;
  redirect(isSubjectId(subject) ? `/?subject=${subject}` : "/");
}

import { notFound } from "next/navigation";

import { isSubjectId } from "@wrongmath/core";

import HomeScreen from "../home-screen";

export const dynamic = "force-dynamic";

/** 学科入口：/math、/english；未知学科 404 */
export default async function SubjectHome({ params }: { params: Promise<{ subject: string }> }) {
  const { subject } = await params;
  if (!isSubjectId(subject)) notFound();
  return <HomeScreen subject={subject} />;
}

import type { Metadata } from "next";

import { isSubjectId, type SubjectId } from "@wrongmath/core";

import { BankScreen } from "./bank-screen";

export const metadata: Metadata = { title: "错题库 · WrongMath" };
export const dynamic = "force-dynamic";

/** 题库入口：学科走 ?subject=，与首页口径一致（旧链接缺省数学） */
export default function BankPage({ searchParams }: { searchParams: { subject?: string } }) {
  const subject: SubjectId = isSubjectId(searchParams.subject ?? "") ? (searchParams.subject as SubjectId) : "math";
  return <BankScreen initialSubject={subject} />;
}

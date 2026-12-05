"use client";

import Link from "next/link";

import { tokens } from "./ui";

export const SUBJECT_TABS = [
  { id: "math", label: "数学" },
  { id: "english", label: "英语" },
] as const;

export type SubjectTabId = (typeof SUBJECT_TABS)[number]["id"];

/** 常驻学科切换：两个学科一直在，点谁进谁的入口 */
export function SubjectTabs({ current }: { current: SubjectTabId }) {
  return (
    <nav
      aria-label="学科"
      style={{
        display: "flex",
        gap: tokens.space[2],
        marginBottom: tokens.space[5],
        padding: tokens.space[1],
        background: tokens.color.primarySoft,
        borderRadius: tokens.radius.md,
      }}
    >
      {SUBJECT_TABS.map((tab) => {
        const active = tab.id === current;
        return (
          <Link
            key={tab.id}
            href={`/${tab.id}`}
            aria-current={active ? "page" : undefined}
            style={{
              flex: 1,
              textAlign: "center",
              padding: `${tokens.space[2]} ${tokens.space[3]}`,
              borderRadius: tokens.radius.sm,
              fontSize: tokens.font.size.sm,
              fontWeight: active ? tokens.font.weight.semibold : tokens.font.weight.regular,
              color: active ? tokens.color.text : tokens.color.textMuted,
              background: active ? tokens.color.surface : "transparent",
              textDecoration: "none",
            }}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}

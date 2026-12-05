import type { Metadata } from "next";

import { tokens } from "../lib/ui";

export const metadata: Metadata = {
  title: "WrongMath",
  description: "把作业照片变成可打印的错题卷",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body style={{ fontFamily: tokens.font.family.sans, margin: 0 }}>{children}</body>
    </html>
  );
}

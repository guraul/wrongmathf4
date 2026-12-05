import type { Metadata } from "next";

import { tokens } from "../lib/ui";

export const metadata: Metadata = {
  title: "WrongMath",
  description: "把作业照片变成可打印的错题卷",
};

/**
 * 交互态层：内联样式压不过伪类，所以 hover / focus / disabled 这些「态」只能靠全局类。
 * 这里把 token 灌进 CSS 变量，样式块里只写 `var()`，保证颜色/圆角仍然只有一个真源。
 */
const rootVars = `
:root {
  --wm-primary: ${tokens.color.primary};
  --wm-primary-hover: ${tokens.color.primaryHover};
  --wm-on-primary: ${tokens.color.onPrimary};
  --wm-surface: ${tokens.color.surface};
  --wm-sunken: ${tokens.color.sunken};
  --wm-border: ${tokens.color.border};
  --wm-border-strong: ${tokens.color.borderStrong};
  --wm-text: ${tokens.color.text};
  --wm-text-muted: ${tokens.color.textMuted};
  --wm-danger: ${tokens.color.danger};
  --wm-danger-soft: ${tokens.color.dangerSoft};
  --wm-danger-border: ${tokens.color.dangerBorder};
  --wm-info: ${tokens.color.info};
  --wm-radius: ${tokens.radius.sm}px;
  --wm-page-pad: ${tokens.space[6]}px;
}

/* 页面左右内边距：窄屏收到 16px（内联样式取 var()，媒体查询里改值） */
@media (max-width: 480px) {
  :root { --wm-page-pad: ${tokens.space[4]}px; }
}

.wm-interactive { transition: background-color 120ms ease, border-color 120ms ease, box-shadow 120ms ease, opacity 120ms ease; }
.wm-interactive:focus-visible { outline: 2px solid var(--wm-info); outline-offset: 2px; }
.wm-interactive:disabled { opacity: 0.45; cursor: not-allowed; }

/* 组件颜色写在内联样式里（token 唯一真源），内联优先级高于类选择器，
   所以「态」用 !important 覆盖——这是全站唯一允许 !important 的地方，只改颜色相关属性。 */
.wm-primary:hover:not(:disabled) { background: var(--wm-primary-hover) !important; border-color: var(--wm-primary-hover) !important; }
.wm-primary:active:not(:disabled) { transform: translateY(1px); }

.wm-secondary:hover:not(:disabled) { border-color: var(--wm-primary) !important; }
.wm-secondary:active:not(:disabled) { transform: translateY(1px); }

.wm-danger:hover:not(:disabled) { background: var(--wm-danger-soft) !important; }
.wm-danger:active:not(:disabled) { transform: translateY(1px); }

.wm-input:hover:not(:disabled) { border-color: var(--wm-text-muted) !important; }
.wm-input:focus { border-color: var(--wm-primary) !important; box-shadow: 0 0 0 3px var(--wm-border); outline: none; }

.wm-link:hover { text-decoration: underline; }
.wm-link:focus-visible { outline: 2px solid var(--wm-info); outline-offset: 2px; border-radius: 4px; }
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <head>
        <style dangerouslySetInnerHTML={{ __html: rootVars }} />
      </head>
      <body style={{ fontFamily: tokens.font.family.sans, margin: 0, background: tokens.color.sunken }}>
        {children}
      </body>
    </html>
  );
}

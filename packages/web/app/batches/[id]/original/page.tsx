import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { styles, tokens } from "../../../../lib/ui";
import { getBatch } from "../../../../lib/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "原图 · WrongMath",
};

/**
 * 原始卷子照片。
 *
 * 家长对照用：看老师红笔怎么批的、系统为什么挑这道题。
 * 图片走 `/api/batches/<id>/images/<file>`，浏览器原生缩放（点图放大、双指捏合），不做自研查看器。
 */
export default async function OriginalPage({ params }: { params: { id: string } }) {
  const batch = await getBatch(params.id);
  if (batch === null) notFound();

  return (
    <main style={styles.page}>
      <p style={styles.backRow}>
        <Link href={`/batches/${batch.id}`} className="wm-interactive wm-secondary" style={styles.ghost}>
          ← 返回批次
        </Link>
      </p>

      <h1 style={styles.h1}>原图</h1>
      <p style={styles.lead}>
        批次 {batch.id} · 共 {batch.pages.length} 页。点图片可以看原尺寸。
      </p>

      {batch.pages.map((page, index) => (
        <section key={page.file} id={`page-${index + 1}`} style={{ ...styles.card, scrollMarginTop: tokens.space[6] }}>
          <p style={styles.cardTitle}>
            第 {index + 1} 页
            <span style={styles.cardMeta}> · {page.name}</span>
          </p>
          <a
            href={`/api/batches/${batch.id}/images/${encodeURIComponent(page.file)}`}
            target="_blank"
            rel="noreferrer"
            style={{ display: "block", marginTop: tokens.space[3] }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/batches/${batch.id}/images/${encodeURIComponent(page.file)}`}
              alt={`第 ${index + 1} 页原图`}
              // 卷子照片都是竖版 A4 比例；先占好位，避免大图加载完页面往下跳
              width={1000}
              height={1414}
              style={{
                display: "block",
                width: "100%",
                height: "auto",
                borderRadius: tokens.radius.sm,
                border: `1px solid ${tokens.color.border}`,
                background: tokens.color.sunken,
              }}
            />
          </a>
        </section>
      ))}

      <p style={styles.muted}>
        只显示原始照片，不含系统识别结果。识别结果看
        <Link href={`/batches/${batch.id}/answers`} className="wm-link" style={{ color: tokens.color.info }}>
          答案与讲解
        </Link>
        。
      </p>
    </main>
  );
}

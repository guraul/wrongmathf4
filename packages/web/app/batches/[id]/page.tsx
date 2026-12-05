"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { SubjectTabs } from "../../../lib/subject-tabs";
import { statusBadge, statusColor, statusLabel, styles, tokens } from "../../../lib/ui";

interface Question {
  originalNo: string;
  stem: string;
  confidence: number;
  evidence: Record<string, unknown>;
}

interface Batch {
  id: string;
  status: string;
  mode?: "graded" | "ungraded";
  /** 缺省 math（老批次） */
  subject?: "math" | "english";
  createdAt: string;
  pages: Array<{ name: string; status: string; wrong: number; questions: number; error?: string }>;
  wrong: Question[];
  /** 老师有标记、但复核认为没错，所以没进复刻卷的题 */
  excluded?: Array<{
    originalNo: string;
    stem: string;
    studentAnswer: string | null;
    solverAnswer: string | null;
    evidence: Record<string, unknown>;
  }>;
  log: string[];
  error?: string;
}

export default function BatchPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [batch, setBatch] = useState<Batch | null>(null);
  const [missing, setMissing] = useState(false);

  const refresh = useCallback(async () => {
    const res = await fetch(`/api/batches/${params.id}`, { cache: "no-store" });
    if (res.status === 404) {
      setMissing(true);
      return;
    }
    const data = (await res.json()) as { batch: Batch };
    setBatch(data.batch);
  }, [params.id]);

  /** 删除批次：先二次确认，再删（原图、复刻卷、讲解一起没） */
  const remove = useCallback(async () => {
    const ok = window.confirm(
      "删除这个批次后，上传的原图、复刻卷、答案与讲解都会一起删除，无法恢复。\n\n确定删除吗？",
    );
    if (!ok) return;

    setDeleting(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/batches/${params.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (res.status === 409) throw new Error(data.error ?? "批次正在处理中，等它跑完再删");
        throw new Error(data.error ?? `删除失败（HTTP ${res.status}）`);
      }
      // 删完回自己的学科列表，不要把人从英语带到数学
      router.push(batch?.subject === "english" ? "/english" : "/math");
    } catch (error) {
      // 手机上一屏就能看到错误，不弹 alert 打断
      setDeleteError(`删除失败：${(error as Error).message}`);
      setDeleting(false);
    }
  }, [params.id, router, batch?.subject]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (missing) {
    return (
      <main style={styles.page}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: tokens.space[4] }}>
          <p style={styles.muted}>批次 {params.id} 不存在。</p>
          <Link href="/math" className="wm-interactive wm-secondary"
              style={styles.ghost}>
            返回列表
          </Link>
        </div>
      </main>
    );
  }

  if (batch === null) {
    return (
      <main style={styles.page}>
        <p style={styles.muted}>加载中…</p>
      </main>
    );
  }

  const running = batch.status === "queued" || batch.status === "processing";
  /** 已处理 = 跑完的页（成功或失败）；进度条只做确定进度 */
  const processed = batch.pages.filter((page) => page.status === "done" || page.status === "failed").length;
  const percent = batch.pages.length === 0 ? 0 : Math.round((processed / batch.pages.length) * 100);

  return (
    <main style={styles.page}>
      <p style={styles.backRow}>
        <Link
          href={`/${batch.subject === "english" ? "english" : "math"}`}
          className="wm-interactive wm-secondary"
          style={styles.ghost}
        >
          ← 返回列表
        </Link>
      </p>

      <SubjectTabs current={batch.subject === "english" ? "english" : "math"} />

      <h1 style={styles.h1}>{batch.id}</h1>
      <div style={styles.statusRow}>
        <span style={statusBadge(batch.status)}>{statusLabel(batch.status)}</span>
        <span style={styles.muted}>
          {batch.pages.length} 页 · {batch.wrong.length} 道错题
          {batch.subject === "english" ? " · 英语" : ""}
          {batch.mode === "ungraded" ? " · 未批改卷（系统自动批改）" : ""}
        </span>
      </div>

      {running && <p style={styles.noticeBlock}>正在处理，可以关掉页面，稍后回来。</p>}

      {batch.error !== undefined && <p style={styles.errorBlock}>失败原因：{batch.error}</p>}

      {batch.status === "done" && batch.wrong.length > 0 && (
        <>
          <a href={`/api/batches/${batch.id}/pdf`} className="wm-interactive wm-primary"
          style={{ ...styles.button, width: "100%" }}>
            下载 PDF（可打印）
          </a>

          <div style={styles.actionRow}>
            <Link href={`/batches/${batch.id}/answers`} className="wm-interactive wm-secondary"
              style={styles.ghost}>
              查看答案与讲解
            </Link>

            <a
              href={`/batches/${batch.id}/original`}
              className="wm-interactive wm-secondary"
              target="_blank"
              rel="noreferrer"
              style={styles.ghost}
            >
              看原图
            </a>

            <a href={`/api/batches/${batch.id}/download`} className="wm-interactive wm-secondary"
              style={styles.ghost}>
              下载（HTML）
            </a>
          </div>

          {/* 浏览器里直接看卷子，手机上也不用先下载再找文件 */}
          <div style={styles.previewFrame}>
            <iframe
              title="复刻卷预览"
              // 卷子没有脚本，纯展示：加 sandbox 做纵深防御，避免同源 iframe 被意外利用
              sandbox=""
              src={`/api/batches/${batch.id}/download?inline=1&embed=1`}
              style={styles.previewIframe}
            />
          </div>
        </>
      )}

      {(batch.excluded ?? []).length > 0 && (
        <>
          <h2 style={styles.h2}>未收录说明</h2>
          <div style={styles.card}>
            <p style={styles.muted}>
              下面这些题老师有标记，但系统没有判定为错，所以没有收进复刻卷（卷末也有同样说明）。
            </p>
            {(batch.excluded ?? []).map((item) => (
              <div key={item.originalNo} style={{ marginTop: tokens.space[3] }}>
                <div style={{ fontSize: tokens.font.size.sm, fontWeight: tokens.font.weight.semibold }}>
                  {item.originalNo}
                </div>
                <div style={{ ...styles.muted, marginTop: 2 }}>
                  {String(item.evidence.reason ?? "复核未发现错误")}
                </div>
                <div style={{ ...styles.muted, marginTop: 2 }}>
                  学生答案：{item.studentAnswer ?? "—"}　正确答案：{item.solverAnswer ?? "—"}
                  {typeof item.evidence.markNote === "string" ? `　老师标记：${item.evidence.markNote}` : ""}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 style={styles.h2}>逐页进度</h2>
      <div style={styles.card}>
        {batch.pages.length === 0 ? (
          <p style={styles.muted}>还没有页面。</p>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: tokens.space[3],
              }}
            >
              <span style={styles.progressTitle}>
                已处理 {processed} / {batch.pages.length} 页
              </span>
              <span style={styles.muted}>{percent}%</span>
            </div>
            <div style={styles.progressTrack}>
              <div style={{ ...styles.progressFill, width: `${percent}%` }} />
            </div>

            {batch.pages.map((page, index) => (
              <div
                key={`${page.name}-${index}`}
                style={{ ...styles.listItem, ...(index === batch.pages.length - 1 ? styles.listItemLast : null) }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: tokens.space[2] }}>
                  <span
                    style={{ ...styles.dot, background: statusColor[page.status] ?? tokens.color.textMuted }}
                  />
                  <span style={styles.listName}>
                    {index + 1}. {page.name}
                  </span>
                </div>
                <div style={{ ...styles.listMeta, color: statusColor[page.status] ?? tokens.color.textMuted }}>
                  {statusLabel(page.status)}
                  {page.status === "done" && ` · ${page.questions} 题 · ${page.wrong} 道错题`}
                  {page.error !== undefined && ` · ${page.error}`}
                  <a
                    href={`/batches/${batch.id}/original#page-${index + 1}`}
                    target="_blank"
                    rel="noreferrer"
                    className="wm-link"
                    style={{ marginLeft: tokens.space[2], color: tokens.color.info }}
                  >
                    看原图
                  </a>
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      {batch.wrong.length > 0 && (
        <>
          <h2 style={styles.h2}>错题清单</h2>
          <div style={styles.card}>
            {batch.wrong.map((q, index) => (
              <div
                key={`${q.originalNo}-${index}`}
                style={{ ...styles.listItem, ...(index === batch.wrong.length - 1 ? styles.listItemLast : null) }}
              >
                <div style={styles.itemTitle}>
                  <span>{q.originalNo}</span>
                  <span style={styles.muted}>
                    置信 {q.confidence} · {String(q.evidence.reason ?? "")}
                  </span>
                </div>
                <div style={styles.itemBody}>{q.stem}</div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 style={styles.h2}>处理日志</h2>
      <div style={styles.log}>{batch.log.join("\n")}</div>

      {/* 危险动作单独放页尾：描边按钮 + 一句后果说明，不跟主操作抢视觉 */}
      <div style={styles.dangerZone}>
        <div style={{ display: "flex", alignItems: "center", gap: tokens.space[3], flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => void remove()}
            disabled={deleting || running}
            className="wm-interactive wm-danger"
            style={{ ...styles.danger, ...(deleting || running ? styles.disabled : null) }}
          >
            {deleting ? "删除中…" : "删除这个批次"}
          </button>
          <span style={styles.muted}>
            {running ? "处理中，跑完才能删" : "会连原图、复刻卷、讲解一起删除，不能恢复。"}
          </span>
        </div>
        {deleteError !== "" && <p style={styles.errorBlock}>{deleteError}</p>}
      </div>
    </main>
  );
}

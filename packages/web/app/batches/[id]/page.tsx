"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { statusColor, statusText, styles } from "../../../lib/ui";

interface Question {
  originalNo: string;
  stem: string;
  confidence: number;
  evidence: Record<string, unknown>;
}

interface Batch {
  id: string;
  status: string;
  createdAt: string;
  pages: Array<{ name: string; status: string; wrong: number; questions: number; error?: string }>;
  wrong: Question[];
  log: string[];
  error?: string;
}

/** 直接打到局域网打印机：绕过系统打印对话框（用户系统没配打印机） */
function PrintNowButton({ batchId }: { batchId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function print(): Promise<void> {
    setBusy(true);
    setMessage(null);
    setFailed(false);
    try {
      const res = await fetch(`/api/batches/${batchId}/print`, { method: "POST" });
      const data = (await res.json()) as { pages?: number; accepted?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? `打印失败（HTTP ${res.status}）`);
      const pages = data.pages ?? 0;
      setMessage(
        data.accepted === true
          ? `已发送 ${pages} 页，正在出纸（每页约 1 分钟，共 ${pages} 分钟）`
          : `已打印 ${pages} 页`,
      );
    } catch (error) {
      setFailed(true);
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <button type="button" onClick={() => void print()} disabled={busy} style={styles.button}>
        {busy ? "正在发送到打印机…" : "直接打印（HP）"}
      </button>
      {message !== null && (
        <span style={{ color: failed ? "#b3261e" : "#2f7d4f", fontSize: 13, maxWidth: 320 }}>{message}</span>
      )}
    </span>
  );
}

export default function BatchPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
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
    try {
      const res = await fetch(`/api/batches/${params.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (res.status === 409) throw new Error(data.error ?? "批次正在处理中，等它跑完再删");
        throw new Error(data.error ?? `删除失败（HTTP ${res.status}）`);
      }
      router.push("/");
    } catch (error) {
      window.alert(`删除失败：${(error as Error).message}`);
      setDeleting(false);
    }
  }, [params.id, router]);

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
        <p>批次 {params.id} 不存在。</p>
        <Link href="/" style={styles.ghost}>
          返回
        </Link>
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

  return (
    <main style={styles.page}>
      <Link href="/" style={{ ...styles.muted, textDecoration: "none" }}>
        ← 返回
      </Link>

      <h1 style={{ ...styles.h1, marginTop: 12 }}>{batch.id}</h1>
      <p style={styles.lead}>
        <span style={{ color: statusColor[batch.status] ?? "#666", fontWeight: 600 }}>
          {statusText[batch.status] ?? batch.status}
        </span>
        {" · "}
        {batch.pages.length} 页 · {batch.wrong.length} 道错题
        {running && " · 处理中，可关闭页面，稍后回来"}
      </p>

      {batch.status === "done" && (
        <>
          <p style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <PrintNowButton batchId={batch.id} />
            <a
              href={`/api/batches/${batch.id}/download?inline=1&print=1`}
              target="_blank"
              rel="noreferrer"
              style={styles.button}
            >
              打印复刻卷（A4）
            </a>
            <a
              href={`/api/batches/${batch.id}/download?inline=1`}
              target="_blank"
              rel="noreferrer"
              style={styles.ghost}
            >
              预览复刻卷
            </a>
            <Link href={`/batches/${batch.id}/answers`} style={styles.ghost}>
              查看答案与讲解
            </Link>
            <a href={`/api/batches/${batch.id}/download`} style={styles.ghost}>
              下载（HTML）
            </a>
          </p>

          {/* 浏览器里直接看卷子，手机上也不用先下载再找文件 */}
          <div style={styles.previewFrame}>
            <iframe
              title="复刻卷预览"
              // 卷子没有脚本，纯展示：加 sandbox 做纵深防御，避免同源 iframe 被意外利用
              sandbox=""
              src={`/api/batches/${batch.id}/download?inline=1&embed=1`}
              style={{ width: "100%", height: "60vh", border: "none", background: "#fff" }}
            />
          </div>
        </>
      )}

      <p style={{ marginTop: 28 }}>
        <button
          type="button"
          onClick={() => void remove()}
          disabled={deleting || running}
          style={{
            ...styles.ghost,
            borderColor: running ? "#e6e6e3" : "#e5c3c0",
            color: running ? "#aab4bf" : "#b3261e",
            cursor: running ? "not-allowed" : "pointer",
          }}
        >
          {deleting ? "删除中…" : "删除这个批次"}
        </button>
        <span style={{ ...styles.muted, marginLeft: 10 }}>
          {running ? "处理中，跑完才能删" : "会连原图、复刻卷、讲解一起删除"}
        </span>
      </p>

      {batch.error !== undefined && (
        <p style={{ color: "#b3261e", marginBottom: 16 }}>失败原因：{batch.error}</p>
      )}

      <h2 style={{ fontSize: 16, margin: "24px 0 10px" }}>逐页进度</h2>
      <div style={styles.card}>
        {batch.pages.map((page, index) => (
          <div key={`${page.name}-${index}`} style={{ ...styles.row, justifyContent: "space-between" }}>
            <span>
              {index + 1}. {page.name}
            </span>
            <span style={{ ...styles.muted, color: statusColor[page.status] ?? "#666" }}>
              {statusText[page.status] ?? page.status}
              {page.status === "done" && ` · ${page.questions} 题 · ${page.wrong} 道错题`}
              {page.error !== undefined && ` · ${page.error}`}
            </span>
          </div>
        ))}
      </div>

      {batch.wrong.length > 0 && (
        <>
          <h2 style={{ fontSize: 16, margin: "24px 0 10px" }}>错题清单</h2>
          <div style={styles.card}>
            {batch.wrong.map((q, index) => (
              <div key={`${q.originalNo}-${index}`} style={{ marginBottom: 12 }}>
                <div style={{ fontWeight: 600 }}>
                  {q.originalNo}
                  <span style={{ ...styles.muted, fontWeight: 400, marginLeft: 8 }}>
                    置信 {q.confidence} · {String(q.evidence.reason ?? "")}
                  </span>
                </div>
                <div style={{ ...styles.muted, marginTop: 2 }}>{q.stem}</div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2 style={{ fontSize: 16, margin: "24px 0 10px" }}>处理日志</h2>
      <div style={styles.log}>{batch.log.join("\n")}</div>
    </main>
  );
}

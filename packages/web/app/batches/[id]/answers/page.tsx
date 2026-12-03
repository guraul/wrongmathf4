"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { statusColor, statusText, styles } from "../../../../lib/ui";

interface Explanation {
  steps: string[];
  analysis: string;
  lostPoints: string;
  teaching: string;
}

interface Question {
  originalNo: string;
  stem: string;
  studentAnswer: string | null;
  solverAnswer: string | null;
}

interface Batch {
  id: string;
  status: string;
  wrong: Question[];
  explanations?: Array<Explanation | null>;
}

/** 单题的对话区：围绕这道题的讲解继续追问 */
function ChatBox({ batchId, index }: { batchId: string; index: number }) {
  const [messages, setMessages] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  async function send() {
    const text = input.trim();
    if (text === "" || busy) return;

    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setInput("");
    setBusy(true);

    try {
      const res = await fetch(`/api/batches/${batchId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ index, messages: next }),
      });
      const data = (await res.json()) as { reply?: string; error?: string };
      setMessages([...next, { role: "assistant", content: data.reply ?? `出错了：${data.error ?? "未知错误"}` }]);
    } catch (error) {
      setMessages([...next, { role: "assistant", content: `出错了：${(error as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 12, borderTop: "1px dashed #ddd", paddingTop: 12 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {messages.map((m, i) => (
          <div
            key={i}
            style={{
              alignSelf: m.role === "user" ? "flex-end" : "flex-start",
              maxWidth: "88%",
              background: m.role === "user" ? "#111" : "#f6f6f4",
              color: m.role === "user" ? "#fff" : "#111",
              borderRadius: 10,
              padding: "8px 12px",
              whiteSpace: "pre-wrap",
              lineHeight: 1.7,
            }}
          >
            {m.content}
          </div>
        ))}
        {busy && <p style={styles.muted}>老师正在想…</p>}
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void send();
          }}
          placeholder="继续问，比如：这题还有别的解法吗？"
          style={{ flex: 1, padding: "8px 10px", borderRadius: 8, border: "1px solid #ccc", fontSize: 14 }}
        />
        <button type="button" onClick={() => void send()} disabled={busy} style={styles.button}>
          发送
        </button>
      </div>
    </div>
  );
}

const sectionStyle = { marginTop: 10 } as const;
const labelStyle = { fontWeight: 600, marginRight: 6 } as const;

export default function AnswersPage({ params }: { params: { id: string } }) {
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

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (missing) {
    return (
      <main style={styles.page}>
        <p style={styles.muted}>批次不存在</p>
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

  return (
    <main style={styles.page}>
      <Link href={`/batches/${params.id}`} style={{ ...styles.muted, textDecoration: "none" }}>
        ← 返回批次
      </Link>

      <h1 style={{ ...styles.h1, marginTop: 12 }}>答案与讲解</h1>
      <p style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "0 0 16px" }}>
        <Link href={`/batches/${params.id}/answers/print`} style={styles.button}>
          打印讲解（A4）
        </Link>
      </p>

      <p style={styles.lead}>
        {batch.wrong.length} 道错题
        <span style={{ color: statusColor[batch.status] ?? "#666" }}>
          {" · "}
          {statusText[batch.status] ?? batch.status}
        </span>
        {" · 仅供家长查看，打印的卷子不含答案"}
      </p>

      {batch.wrong.map((question, index) => {
        const explanation = batch.explanations?.[index] ?? null;
        return (
          <details key={`${question.originalNo}-${index}`} style={{ ...styles.card, paddingTop: 12 }}>
            <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 16 }}>
              {index + 1}. {question.originalNo} · {question.stem.slice(0, 24)}
              {question.stem.length > 24 ? "…" : ""}
            </summary>

            <p style={{ ...styles.muted, marginTop: 8 }}>
              正确答案：{question.solverAnswer ?? "—"}　学生答案：{question.studentAnswer ?? "—"}
            </p>

            {explanation === null ? (
              <p style={{ color: "#b3261e" }}>这道题的讲解没有生成成功，可以重新跑这个批次。</p>
            ) : (
              <div style={{ lineHeight: 1.8 }}>
                <div style={sectionStyle}>
                  <span style={labelStyle}>解法</span>
                  <ol style={{ margin: "4px 0 0 18px", padding: 0 }}>
                    {explanation.steps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>
                <div style={sectionStyle}>
                  <span style={labelStyle}>题目分析</span>
                  {explanation.analysis}
                </div>
                <div style={sectionStyle}>
                  <span style={labelStyle}>失分原因</span>
                  {explanation.lostPoints}
                </div>
                <div style={sectionStyle}>
                  <span style={labelStyle}>怎么跟孩子讲</span>
                  {explanation.teaching}
                </div>
              </div>
            )}

            <ChatBox batchId={params.id} index={index} />
          </details>
        );
      })}
    </main>
  );
}

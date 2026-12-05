"use client";

import Link from "next/link";
import { FIGURE_CSS, renderFigure } from "@wrongmath/core";
import { useCallback, useEffect, useState } from "react";

import type { Animation, Figure } from "@wrongmath/core";

import { statusColor, statusText, styles } from "../../../../lib/ui";
import AnimPlayer from "./AnimPlayer";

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
  figures?: Figure[];
}

interface Batch {
  id: string;
  status: string;
  wrong: Question[];
  explanations?: Array<Explanation | null>;
  animations?: Array<Animation | null>;
}

/**
 * 追问气泡里的正文。
 *
 * 模型偶尔会带 `**加粗**` 或 markdown 标题，直接当纯文本显示会露出星号；
 * 这里只认加粗与分段——数学讲解不需要更复杂的排版，多余语法一律当普通字符。
 */
function RichText({ text }: { text: string }) {
  const paragraphs = text.split(/\n{2,}/);
  return (
    <>
      {paragraphs.map((paragraph, index) => (
        <p key={index} style={{ margin: index === 0 ? 0 : "8px 0 0" }}>
          {paragraph.split(/(\*\*[^*]+\*\*)/g).map((piece, pieceIndex) => {
            const bold = /^\*\*[^*]+\*\*$/.test(piece);
            if (!bold) return <span key={pieceIndex}>{piece}</span>;
            return (
              <strong key={pieceIndex} style={{ fontWeight: 600 }}>
                {piece.slice(2, -2)}
              </strong>
            );
          })}
        </p>
      ))}
    </>
  );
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
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div
              key={i}
              style={{
                alignSelf: "flex-end",
                maxWidth: "82%",
                background: "#111",
                color: "#fff",
                borderRadius: "14px 14px 4px 14px",
                padding: "9px 14px",
                lineHeight: 1.65,
                fontSize: 14.5,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {m.content}
            </div>
          ) : (
            <div key={i} style={{ alignSelf: "flex-start", maxWidth: "92%", display: "flex", gap: 8 }}>
              <div
                aria-hidden
                style={{
                  flex: "0 0 auto",
                  width: 26,
                  height: 26,
                  marginTop: 2,
                  borderRadius: "50%",
                  background: "#e8eef7",
                  color: "#3b67a8",
                  fontSize: 12,
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                师
              </div>
              <div
                style={{
                  background: "#fff",
                  border: "1px solid #e6e6e3",
                  boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
                  borderRadius: "4px 14px 14px 14px",
                  padding: "10px 14px",
                  color: "#1a1a1a",
                  lineHeight: 1.78,
                  fontSize: 14.5,
                  wordBreak: "break-word",
                }}
              >
                <RichText text={m.content} />
              </div>
            </div>
          ),
        )}
        {busy && (
          <div style={{ alignSelf: "flex-start", display: "flex", gap: 8, alignItems: "center" }}>
            <div
              aria-hidden
              style={{
                width: 26,
                height: 26,
                borderRadius: "50%",
                background: "#e8eef7",
                color: "#3b67a8",
                fontSize: 12,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              师
            </div>
            <span style={{ ...styles.muted, fontSize: 13 }}>老师正在想…</span>
          </div>
        )}
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void send();
          }}
          placeholder="继续问，比如：这题还有别的解法吗？"
          style={{
            flex: 1,
            padding: "11px 14px",
            borderRadius: 999,
            border: "1.5px solid #dcdcd8",
            fontSize: 14.5,
            outline: "none",
            background: "#fff",
          }}
        />
        <button type="button" onClick={() => void send()} disabled={busy} style={styles.button}>
          发送
        </button>
      </div>
    </div>
  );
}

/**
 * 单题动画区。
 *
 * 动画按题生成：点「看动画」才请求，12–20 秒出结果；已生成过的直接播。
 * 关闭时只卸载播放器，不丢 batch.json 里的缓存。
 */
function AnimSection({
  batchId,
  index,
  figures,
  cached,
}: {
  batchId: string;
  index: number;
  figures: Figure[];
  cached: Animation | null;
}) {
  // 弦图题：直接用手调模板动画（不需要模型），分镜版整套不渲染
  const hasChord = figures.some((figure) => figure.type === "chord");
  const [animation, setAnimation] = useState<Animation | null>(hasChord ? null : cached);
  const [open, setOpen] = useState(!hasChord && cached !== null);
  const [chordOpen, setChordOpen] = useState(false);
  const [chordHeight, setChordHeight] = useState(620);
  const [busy, setBusy] = useState(false);
  const [waited, setWaited] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // 动画页把自己的高度报上来，iframe 跟着撑开（否则手机上控制条会被裁）
  useEffect(() => {
    function onMessage(event: MessageEvent): void {
      const data = event.data as { type?: string; height?: number } | null;
      if (data === null || data.type !== "wrongmath-anim-height") return;
      if (typeof data.height === "number" && data.height > 200 && data.height < 2000) {
        setChordHeight(Math.min(900, Math.max(240, Math.ceil(data.height) + 8)));
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // 生成通常 8–20 秒，但网关偶尔很慢：把已等秒数显示出来，别让人以为卡死
  useEffect(() => {
    if (!busy) {
      setWaited(0);
      return;
    }
    const timer = setInterval(() => setWaited((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  async function load(refresh: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/batches/${batchId}/animations/${index}${refresh ? "?refresh=1" : ""}`, {
        method: "POST",
      });
      const data = (await res.json()) as { animation?: Animation; error?: string };
      if (!res.ok || data.animation === undefined) throw new Error(data.error ?? `生成失败（HTTP ${res.status}）`);
      setAnimation(data.animation);
      setOpen(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {!hasChord && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (animation !== null) {
              setOpen(!open);
              return;
            }
            void load(false);
          }}
          style={styles.button}
        >
          {busy
            ? `正在生成动画…已等 ${waited} 秒`
            : open
              ? "收起动画"
              : "看动画"}
        </button>
        )}
        {!hasChord && open && animation !== null && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void load(true)}
            style={{ ...styles.ghost, fontSize: 13 }}
          >
            重新生成
          </button>
        )}
        {error !== null && <span style={{ color: "#b3261e", fontSize: 13 }}>{error}</span>}
      </div>

      {hasChord && (
        <>
          <button
            type="button"
            onClick={() => setChordOpen((value) => !value)}
            style={styles.button}
          >
            {chordOpen ? "收起动画" : "看动画（弦图）"}
          </button>
          <span style={{ color: "#5d7285", fontSize: 13, marginLeft: 8 }}>本地调好的那版，边看边讲</span>
        </>
      )}

      {chordOpen && (
        <iframe
          src={`/api/batches/${batchId}/animations/${index}/view?embed=1`}
          title={`第 ${index + 1} 题弦图动画`}
          style={{ width: "100%", height: chordHeight, border: "1px solid #cfe0ef", borderRadius: 14, marginTop: 10 }}
          sandbox="allow-scripts"
        />
      )}

      {!hasChord && open && animation !== null && <AnimPlayer animation={animation} figures={figures} />}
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
          导出讲解 PDF
        </Link>
      </p>

      <style dangerouslySetInnerHTML={{ __html: FIGURE_CSS }} />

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
            <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 16, lineHeight: 1.7 }}>
              {index + 1}. {question.originalNo} · {question.stem}
            </summary>

            {(question.figures ?? []).length > 0 && (
              <div style={{ marginTop: 10 }}>
                {(question.figures ?? []).map((figure, figureIndex) => (
                  <div
                    key={figureIndex}
                    style={{ marginTop: figureIndex === 0 ? 0 : 8 }}
                    dangerouslySetInnerHTML={{ __html: renderFigure(figure) }}
                  />
                ))}
              </div>
            )}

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

            <AnimSection
              batchId={params.id}
              index={index}
              figures={question.figures ?? []}
              cached={batch.animations?.[index] ?? null}
            />

            <ChatBox batchId={params.id} index={index} />
          </details>
        );
      })}
    </main>
  );
}

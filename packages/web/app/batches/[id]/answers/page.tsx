"use client";

import Link from "next/link";
import { elapsedHint, useElapsed } from "../../../../lib/use-elapsed";
import { FIGURE_CSS, groupSubQuestions, renderFigure, type Question as CoreQuestion } from "@wrongmath/core";
import { useCallback, useEffect, useState } from "react";

import type { Animation, Figure } from "@wrongmath/core";

import { statusBadge, statusLabel, styles, tokens } from "../../../../lib/ui";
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
  /** 缺省 math（老批次） */
  subject?: "math" | "english";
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
        <p key={index} style={index === 0 ? styles.bubbleParagraphFirst : styles.bubbleParagraph}>
          {paragraph.split(/(\*\*[^*]+\*\*)/g).map((piece, pieceIndex) => {
            const bold = /^\*\*[^*]+\*\*$/.test(piece);
            if (!bold) return <span key={pieceIndex}>{piece}</span>;
            return (
              <strong key={pieceIndex} style={{ fontWeight: tokens.font.weight.semibold }}>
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
  const busySeconds = useElapsed(busy);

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
    <div style={styles.section}>
      <div style={{ display: "flex", flexDirection: "column", gap: tokens.space[3] }}>
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} style={styles.bubbleUser}>
              {m.content}
            </div>
          ) : (
            <div key={i} style={styles.avatarRow}>
              <div aria-hidden style={styles.avatar}>
                师
              </div>
              <div style={styles.bubbleAssistant}>
                <RichText text={m.content} />
              </div>
            </div>
          ),
        )}
        {busy && (
          <div style={{ ...styles.avatarRow, alignItems: "center" }}>
            <div aria-hidden style={styles.avatar}>
              师
            </div>
            <span style={styles.muted}>老师正在想…{elapsedHint(busySeconds)}</span>
          </div>
        )}
      </div>

      {/* 引导语单独一行：窄屏上占位文字会截断，说明放这里就不会丢 */}
      <p style={styles.chatHint}>没看懂的地方，可以继续问老师。</p>
      {/* 输入框与发送按钮都是 44 高、8 圆角；placeholder 短一点，360px 屏也不截断 */}
      <div style={styles.chatRow}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void send();
          }}
          placeholder="还有别的解法吗？"
          className="wm-interactive wm-input"
          style={{ ...styles.input, flex: 1, width: "auto" }}
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={busy}
          className="wm-interactive wm-primary"
          style={{ ...styles.button, ...(busy ? styles.disabled : null) }}
        >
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
    <div style={styles.section}>
      <div style={{ display: "flex", alignItems: "center", gap: tokens.space[3], flexWrap: "wrap" }}>
        {hasChord ? (
          <>
            <button type="button" onClick={() => setChordOpen((value) => !value)} className="wm-interactive wm-secondary"
            style={styles.buttonSecondary}>
              {chordOpen ? "收起动画" : "看动画（弦图）"}
            </button>
            <span style={styles.muted}>本地调好的那版，边看边讲</span>
          </>
        ) : (
          <>
            {/* 次级主按钮：一眼能看见，但不跟「导出 PDF」抢主操作 */}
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
              style={{ ...styles.buttonSecondary, ...(busy ? styles.disabled : null) }}
            >
              {busy ? `正在生成动画…已等 ${waited} 秒` : open ? "收起动画" : "看动画"}
            </button>
            {!busy && open && animation !== null && (
              <button type="button" disabled={busy} onClick={() => void load(true)} style={styles.ghost}>
                重新生成
              </button>
            )}
            {!busy && (animation === null || !open) && (
              <span style={styles.muted}>12–20 秒生成，边看边讲</span>
            )}
            {error !== null && <span style={styles.errorText}>{error}</span>}
          </>
        )}
      </div>

      {chordOpen && (
        <iframe
          src={`/api/batches/${batchId}/animations/${index}/view?embed=1`}
          title={`第 ${index + 1} 题弦图动画`}
          style={{ ...styles.animFrame, height: chordHeight }}
          sandbox="allow-scripts"
        />
      )}

      {!hasChord && open && animation !== null && <AnimPlayer animation={animation} figures={figures} />}
    </div>
  );
}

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
      <p style={styles.backRow}>
        <Link href={`/batches/${params.id}`} style={styles.ghost}>
          ← 返回批次
        </Link>
      </p>

      <h1 style={styles.h1}>答案与讲解</h1>
      <div style={styles.statusRow}>
        <span style={statusBadge(batch.status)}>{statusLabel(batch.status)}</span>
        <span style={styles.muted}>
          {batch.wrong.length} 道错题
          {batch.subject === "english" ? " · 英语" : ""}
        </span>
      </div>

      <Link href={`/batches/${params.id}/answers/print?print=1`} className="wm-interactive wm-primary"
        style={{ ...styles.button, width: "100%" }}>
        打印讲解（A4）
      </Link>
      <p style={styles.hintBlock}>仅供家长查看，打印的复刻卷不含答案。</p>

      <style dangerouslySetInnerHTML={{ __html: FIGURE_CSS }} />

      {groupSubQuestions(batch.wrong as unknown as CoreQuestion[]).map((group, groupIndex) => {
        const { question } = group;
        const index = group.indices[0] ?? 0;
        return (
          <details key={`${question.originalNo}-${groupIndex}`} style={styles.card}>
            <summary style={styles.summary}>
              <span style={styles.summaryMeta}>
                第 {groupIndex + 1} 题 · 原题号 {question.originalNo}
                {group.indices.length > 1 ? `（${group.indices.length} 个小问）` : ""}
              </span>
              <span style={styles.summaryStem}>{question.stem}</span>
            </summary>

            <div style={styles.answerBody}>
              {(question.figures ?? []).length > 0 && (
                <div style={styles.figureBlock}>
                  {(question.figures ?? []).map((figure, figureIndex) => (
                    <div key={figureIndex} dangerouslySetInnerHTML={{ __html: renderFigure(figure) }} />
                  ))}
                </div>
              )}

              {group.indices.map((originalIndex, subIndex) => {
                const subQuestion = batch.wrong[originalIndex];
                const explanation = batch.explanations?.[originalIndex] ?? null;
                if (subQuestion === undefined) return null;
                return (
                  <div key={originalIndex} style={subIndex > 0 ? styles.subQuestionDivider : undefined}>
                    {group.indices.length > 1 && (
                      <p style={styles.explainLabelFirst}>小问 {subQuestion.originalNo}</p>
                    )}
                    <p style={styles.answerLine}>
                      正确答案：{subQuestion.solverAnswer ?? "—"}　学生答案：{subQuestion.studentAnswer ?? "—"}
                    </p>

                    {explanation === null ? (
                      <p style={styles.errorBlock}>这道题的讲解没有生成成功，可以重新跑这个批次。</p>
                    ) : (
                      <>
                        <p style={styles.explainLabel}>解法</p>
                        <ol style={styles.explainList}>
                          {explanation.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                        <p style={styles.explainLabel}>题目分析</p>
                        <p style={styles.explainText}>{explanation.analysis}</p>
                        <p style={styles.explainLabel}>失分原因</p>
                        <p style={styles.explainText}>{explanation.lostPoints}</p>
                        <p style={styles.explainLabel}>怎么跟孩子讲</p>
                        <p style={styles.explainText}>{explanation.teaching}</p>
                      </>
                    )}
                  </div>
                );
              })}

              {/* 英语首版不做讲解动画：入口直接不渲染 */}
              {batch.subject !== "english" && (
                <AnimSection
                  batchId={params.id}
                  index={index}
                  figures={question.figures ?? []}
                  cached={batch.animations?.[index] ?? null}
                />
              )}

              <ChatBox batchId={params.id} index={index} />
            </div>
          </details>
        );
      })}
    </main>
  );
}

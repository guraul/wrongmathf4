"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { styles, tokens } from "../../../../../lib/ui";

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

/**
 * 打印版讲解：全部展开、A4 排版，家长打出来拿着讲。
 *
 * 和答案页同数据，但这里不做折叠、不带对话框——纸上没有交互。
 */
export default function PrintAnswersPage({ params }: { params: { id: string } }) {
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
        <p>批次不存在</p>
      </main>
    );
  }

  if (batch === null) {
    return (
      <main style={styles.page}>
        <p>加载中…</p>
      </main>
    );
  }

  return (
    <main style={styles.page} className="print-sheet">
      <div className="toolbar">
        <Link href={`/batches/${params.id}/answers`} style={styles.ghost}>
          ← 返回答案页
        </Link>
        <button type="button" onClick={() => window.print()} style={styles.button}>
          打印
        </button>
        <span style={styles.muted}>共 {batch.wrong.length} 道题 · 供家长使用</span>
      </div>

      <h1 style={styles.h1}>错题讲解</h1>
      <p style={{ ...styles.muted, margin: "0 0 18px" }}>
        共 {batch.wrong.length} 道错题 · 打印版
      </p>

      {batch.wrong.map((question, index) => {
        const explanation = batch.explanations?.[index] ?? null;
        return (
          <section key={`${question.originalNo}-${index}`} className="question">
            <h2>
              {index + 1}. {question.originalNo}
            </h2>
            <p className="stem">{question.stem}</p>
            <p className="answers">
              正确答案：{question.solverAnswer ?? "—"}
              <span className="gap" />
              学生答案：{question.studentAnswer ?? "—"}
            </p>

            {explanation === null ? (
              <p className="missing">这道题的讲解没有生成成功（重新跑这个批次即可）。</p>
            ) : (
              <>
                <p className="label">解法</p>
                <ol className="steps">
                  {explanation.steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
                <p className="block">
                  <span className="label">题目分析</span>
                  {explanation.analysis}
                </p>
                <p className="block">
                  <span className="label">失分原因</span>
                  {explanation.lostPoints}
                </p>
                <p className="block">
                  <span className="label">怎么跟孩子讲</span>
                  {explanation.teaching}
                </p>
              </>
            )}
          </section>
        );
      })}

      <style jsx global>{`
        /* 纸张排版：字号/行高走 token；左右 28px、底部 80px 是 A4 边距的视觉补偿，属版面数值 */
        .print-sheet {
          max-width: 820px;
          margin: 0 auto;
          padding: ${tokens.space[8]}px 28px ${tokens.space[20]}px;
          line-height: ${tokens.font.lineHeight.relaxed};
          color: ${tokens.color.text};
          font-family: "Songti SC", "SimSun", "Noto Serif CJK SC", serif;
        }
        .print-sheet .toolbar {
          display: flex;
          gap: ${tokens.space[3]}px;
          align-items: center;
          margin-bottom: ${tokens.space[4]}px;
        }
        .print-sheet .question {
          break-inside: avoid;
          page-break-inside: avoid;
          border-bottom: 1px solid ${tokens.color.divider};
          padding: ${tokens.space[3]}px 0 ${tokens.space[4]}px;
        }
        .print-sheet .question:last-child {
          border-bottom: none;
        }
        .print-sheet h2 {
          font-size: ${tokens.font.size.lg}px;
          margin: 0 0 ${tokens.space[2]}px;
        }
        .print-sheet .stem {
          margin: 0 0 8px;
          text-align: justify;
        }
        .print-sheet .answers {
          margin: 0 0 ${tokens.space[3]}px;
          font-size: ${tokens.font.size.base}px;
          color: ${tokens.color.textSecondary};
        }
        .print-sheet .gap {
          display: inline-block;
          width: 24px;
        }
        .print-sheet .label {
          display: inline-block;
          font-weight: 700;
          margin-right: 6px;
          color: ${tokens.color.danger};
        }
        .print-sheet .steps {
          margin: 2px 0 10px 20px;
          padding: 0;
        }
        .print-sheet .steps li {
          margin-bottom: 4px;
        }
        .print-sheet .block {
          margin: 0 0 8px;
          text-align: justify;
        }
        .print-sheet .missing {
          color: ${tokens.color.danger};
        }

        @page {
          size: A4;
          margin: 0;
        }
        @media print {
          body {
            padding: 14mm;
          }
          .print-sheet {
            max-width: none;
            padding: 0;
            font-size: 11pt;
          }
          .print-sheet .toolbar {
            display: none;
          }
        }
      `}</style>
    </main>
  );
}

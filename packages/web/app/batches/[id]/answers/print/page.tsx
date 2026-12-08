import Link from "next/link";
import { notFound } from "next/navigation";

import {
  FIGURE_CSS,
  groupSubQuestions,
  renderFigure,
  type Explanation,
  type Question as CoreQuestion,
} from "@wrongmath/core";

import { getBatch } from "../../../../../lib/store";

export const dynamic = "force-dynamic";

/** 讲解打印页：A4 家长版，纯静态、无交互，直接调浏览器打印 */
export default function AnswersPrintPage({ params }: { params: { id: string } }) {
  return <PrintContent id={params.id} />;
}

function PrintContent({ id }: { id: string }) {
  const batchPromise = getBatch(id);
  return <PrintBody id={id} batchPromise={batchPromise} />;
}

async function PrintBody({
  id,
  batchPromise,
}: {
  id: string;
  batchPromise: ReturnType<typeof getBatch>;
}) {
  const batch = await batchPromise;
  if (batch === null) notFound();

  const groups = groupSubQuestions(batch.wrong as unknown as CoreQuestion[]);
  const title = `${batch.subject === "english" ? "英语" : "数学"} 错题讲解`;
  const meta = `${groups.length} 道题 · ${batch.createdAt.slice(0, 10)}`;

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS + FIGURE_CSS }} />
      <button type="button" className="print-fab" id="print-button">
        打印（A4）
      </button>
      <script
        dangerouslySetInnerHTML={{
          __html: `(function(){
  var params = new URLSearchParams(location.search);
  var button = document.getElementById("print-button");
  if (button) button.addEventListener("click", function(){ window.print(); });
  if (params.get("print") === "1" && button) { button.remove(); window.print(); }
})();`,
        }}
      />
      <header>
          <h1>{title}</h1>
          <p className="meta">
            {meta} · 批次 {id}
          </p>
          <p className="note">仅供家长查看。复刻卷不含答案；这份是讲解稿，打印后可拿着给孩子讲。</p>
        </header>
        <main>
          {groups.map((group, groupIndex) => {
            const { question } = group;
            return (
              <section className="block" key={`${question.originalNo}-${groupIndex}`}>
                <h2>
                  第 {groupIndex + 1} 题
                  <span className="muted"> · 原题号 {question.originalNo}</span>
                </h2>
                <p className="stem">{question.stem}</p>

                {(question.figures ?? []).length > 0 && (
                  <div className="figures">
                    {(question.figures ?? []).map((figure, figureIndex) => (
                      <div key={figureIndex} dangerouslySetInnerHTML={{ __html: renderFigure(figure) }} />
                    ))}
                  </div>
                )}

                {group.indices.map((originalIndex, subIndex) => {
                  const subQuestion = batch.wrong[originalIndex];
                  if (subQuestion === undefined) return null;
                  const explanation: Explanation | null = batch.explanations?.[originalIndex] ?? null;
                  return (
                    <div className={subIndex > 0 ? "subquestion divider" : "subquestion"} key={originalIndex}>
                      {group.indices.length > 1 && <p className="label">小问 {subQuestion.originalNo}</p>}
                      <p className="answer">
                        正确答案：{subQuestion.solverAnswer ?? "—"}　学生答案：{subQuestion.studentAnswer ?? "—"}
                      </p>

                      {explanation === null ? (
                        <p className="missing">讲解未生成（可以在页面上重跑这个批次）</p>
                      ) : (
                        <>
                          <p className="label">解法</p>
                          <ol>
                            {explanation.steps.map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ol>
                          <p className="label">题目分析</p>
                          <p className="text">{explanation.analysis}</p>
                          <p className="label">失分原因</p>
                          <p className="text">{explanation.lostPoints}</p>
                          <p className="label">怎么跟孩子讲</p>
                          <p className="text">{explanation.teaching}</p>
                        </>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })}
        </main>
      <footer>
        <p>
          <Link href={`/batches/${id}/answers`}>← 返回答案与讲解</Link>
        </p>
      </footer>
    </>
  );
}

/**
 * 打印排版：与复刻卷同一套边距口径（@page margin 0 + body padding 14mm），
 * 保证浏览器直接打印和「渲成 A4 图」两条路版心一致。
 */
const PRINT_CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
body {
  margin: 0; padding: 24px 28px; background: #fff; color: #111;
  font-family: "Songti SC", "SimSun", "Noto Serif CJK SC", serif;
  font-size: 10.5pt; line-height: 1.75;
}
header { margin-bottom: 14px; border-bottom: 1px solid #ddd; padding-bottom: 8px; }
h1 { margin: 0; font-size: 16pt; font-weight: 600; letter-spacing: 1px; }
.meta { margin: 4px 0 0; font-size: 9pt; color: #666; }
.note { margin: 6px 0 0; font-size: 9pt; color: #666; }
.block { break-inside: avoid; page-break-inside: avoid; margin: 0 0 16px; padding-bottom: 10px; border-bottom: 1px solid #eee; }
h2 { margin: 0 0 4px; font-size: 11.5pt; font-weight: 600; }
h2 .muted { font-size: 9.5pt; color: #777; font-weight: 400; }
.stem { margin: 0 0 6px; text-align: justify; }
.figures { margin: 6px 0 8px; text-align: center; }
.figures img { max-width: 70%; }
.subquestion { margin-top: 6px; }
.divider { border-top: 1px dashed #ddd; padding-top: 6px; }
.answer { margin: 0 0 4px; }
.label { margin: 6px 0 2px; font-weight: 600; color: #333; }
.text { margin: 0 0 2px; text-align: justify; }
ol { margin: 0 0 2px; padding-left: 1.4em; }
ol li { margin: 2px 0; }
.missing { margin: 4px 0; color: #a33; }
.print-fab {
  position: fixed; top: 14px; right: 14px; z-index: 10;
  padding: 9px 18px; border-radius: 999px; border: 1px solid #1673c4;
  background: #1673c4; color: #fff; font-size: 14px; cursor: pointer;
  box-shadow: 0 4px 14px rgba(20, 40, 70, .18);
}
.print-fab:hover { background: #125c9e; }
@media print { body { padding: 14mm; } .print-fab { display: none; } footer { display: none; } }
`;

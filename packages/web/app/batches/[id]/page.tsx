"use client";

import Link from "next/link";

import { BankPassedSection } from "./bank-passed-section";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { isActiveStatus } from "../../../lib/polling";
import { usePolling } from "../../../lib/use-polling";
import { statusBadge, statusColor, statusLabel, styles, tokens } from "../../../lib/ui";

interface Question {
  originalNo: string;
  stem: string;
  confidence: number;
  evidence: Record<string, unknown>;
}

interface AllQuestionsGroup {
  page: number;
  name: string;
  questions: Array<{
    originalNo: string;
    stem: string;
    verdict: string;
    studentAnswer?: string | null;
    evidence?: Record<string, unknown>;
  }>;
}

interface Batch {
  id: string;
  status: string;
  mode?: "graded" | "ungraded";
  kind?: "upload" | "bank-paper";
  fromPaper?: string;
  passedBankIds?: string[];
  /** 缺省 math（老批次） */
  subject?: "math" | "english";
  createdAt: string;
  pages: Array<{ name: string; status: string; wrong: number; questions: number; error?: string }>;
  /** 每页识别出的全部题目（含判对/判错的）；旧批次没有 */
  allQuestions?: AllQuestionsGroup[];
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
  /** 疑似错题里勾选的条目（excluded 下标） */
  const [picked, setPicked] = useState<number[]>([]);
  const [including, setIncluding] = useState(false);
  const [includeNotice, setIncludeNotice] = useState("");
  /** 加入错题库 */
  const [banking, setBanking] = useState(false);
  const [bankNotice, setBankNotice] = useState("");
  /** 逐题勾选加入错题库 */
  const [bankPicked, setBankPicked] = useState<number[]>([]);
  /** 补录未判错的题（引用 allQuestions 的 page + 页内下标） */
  const [extraPicked, setExtraPicked] = useState<Array<{ page: number; index: number }>>([]);
  const [extraBanking, setExtraBanking] = useState(false);
  const [extraNotice, setExtraNotice] = useState("");

  const load = useCallback(async (isCurrent: () => boolean) => {
    const res = await fetch(`/api/batches/${params.id}`, { cache: "no-store" });
    // 404 是终止态：页面显示「不存在」后不再重试
    if (res.status === 404) {
      if (isCurrent()) setMissing(true);
      return "stop" as const;
    }
    // 非 ok（500 等）不能把 batch 写成 undefined，保持上一次成功状态并慢速重试
    if (!res.ok) return "retry" as const;
    const data = (await res.json()) as { batch?: Batch };
    if (!isCurrent()) return "ok" as const;
    if (data.batch === undefined) return "retry" as const;
    setBatch(data.batch);
    return "ok" as const;
  }, [params.id]);

  /** 只有批次还在排队/处理中才轮询；完成/失败后自动停 */
  const active = batch !== null && isActiveStatus(batch.status);
  const refresh = usePolling(load, { active, identity: params.id });

  /** 把勾选的疑似错题加入复刻卷，成功后刷新批次 */
  const includePicked = useCallback(async () => {
    if (picked.length === 0) return;
    setIncluding(true);
    setIncludeNotice("");
    try {
      const res = await fetch(`/api/batches/${params.id}/include`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ indices: picked }),
      });
      const data = (await res.json().catch(() => ({}))) as { batch?: Batch; error?: string };
      if (!res.ok) throw new Error(data.error ?? `加入失败（HTTP ${res.status}）`);
      // 先作废可能还在飞的旧轮询，避免它晚到覆盖刚并入后的状态
      void refresh();
      if (data.batch !== undefined) setBatch(data.batch);
      setPicked([]);
      setIncludeNotice(`已加入 ${picked.length} 道，复刻卷和 PDF 已更新。`);
    } catch (error) {
      setIncludeNotice(`加入失败：${(error as Error).message}`);
    } finally {
      setIncluding(false);
    }
  }, [params.id, picked, refresh]);

  /** 把整批错题加入错题库（重复的靠去重键跳过） */
  const addToBank = useCallback(async () => {
    setBanking(true);
    setBankNotice("");
    try {
      const res = await fetch("/api/bank", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ batchId: batch?.id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        added?: number;
        skipped?: number;
        restored?: number;
        total?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? `加入失败（HTTP ${res.status}）`);
      const parts = [`新增 ${data.added ?? 0} 道`];
      if ((data.skipped ?? 0) > 0) parts.push(`已在题库 ${data.skipped} 道`);
      if ((data.restored ?? 0) > 0) parts.push(`恢复 ${data.restored} 道`);
      parts.push(`题库共 ${data.total ?? 0} 道`);
      setBankNotice(`已加入错题库：${parts.join("，")}`);
    } catch (error) {
      setBankNotice(`加入失败：${(error as Error).message}`);
    } finally {
      setBanking(false);
    }
  }, [batch?.id]);

  /** 把勾选的错题加入错题库 */
  const addPickedToBank = useCallback(async () => {
    if (bankPicked.length === 0 || batch === null) return;
    setBanking(true);
    setBankNotice("");
    try {
      const res = await fetch("/api/bank", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ batchId: batch.id, indices: bankPicked }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        added?: number;
        skipped?: number;
        restored?: number;
        total?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? `加入失败（HTTP ${res.status}）`);
      setBankNotice(`已加入错题库：新增 ${data.added ?? 0} 道，跳过 ${data.skipped ?? 0} 道，题库共 ${data.total ?? 0} 道`);
      setBankPicked([]);
    } catch (error) {
      setBankNotice(`加入失败：${(error as Error).message}`);
    } finally {
      setBanking(false);
    }
  }, [bankPicked, batch]);

  /** 把勾选的未判错题补录进错题库（不动本批复刻卷） */
  const addExtraToBank = useCallback(async () => {
    if (extraPicked.length === 0 || batch === null) return;
    setExtraBanking(true);
    setExtraNotice("");
    try {
      const res = await fetch("/api/bank", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ batchId: batch.id, indices: [], extra: extraPicked }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        added?: number;
        skipped?: number;
        restored?: number;
        total?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? `补录失败（HTTP ${res.status}）`);
      const parts = [`新增 ${data.added ?? 0} 道`];
      if ((data.skipped ?? 0) > 0) parts.push(`已在题库 ${data.skipped} 道`);
      if ((data.restored ?? 0) > 0) parts.push(`恢复 ${data.restored} 道`);
      parts.push(`题库共 ${data.total ?? 0} 道`);
      setExtraNotice(`已补录进错题库：${parts.join("，")}`);
      setExtraPicked([]);
    } catch (error) {
      setExtraNotice(`补录失败：${(error as Error).message}`);
    } finally {
      setExtraBanking(false);
    }
  }, [extraPicked, batch]);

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
          href={batch.subject === "english" ? "/?subject=english" : "/"}
          className="wm-interactive wm-secondary"
          style={styles.ghost}
        >
          ← 返回列表
        </Link>
      </p>

      <h1 style={styles.h1}>{batch.id}</h1>
      <div style={styles.statusRow}>
        <span style={statusBadge(batch.status)}>{statusLabel(batch.status)}</span>
        <span style={styles.muted}>
          {batch.kind === "bank-paper"
            ? `错题库组卷 · ${batch.wrong.length} 道题`
            : `${batch.pages.length} 页 · ${batch.wrong.length} 道错题`}
          {batch.subject === "english" ? " · 英语" : ""}
          {batch.mode === "ungraded" ? " · 未批改卷（系统自动批改）" : ""}
        </span>
      </div>

      {running && <p style={styles.noticeBlock}>正在处理，可以关掉页面，稍后回来。</p>}

      {batch.error !== undefined && <p style={styles.errorBlock}>失败原因：{batch.error}</p>}

      {batch.passedBankIds !== undefined && batch.passedBankIds.length > 0 && (
        <BankPassedSection ids={batch.passedBankIds} />
      )}

      {batch.status === "done" && batch.wrong.length > 0 && (
        <>
          <a href={`/api/batches/${batch.id}/pdf`} className="wm-interactive wm-primary"
          style={{ ...styles.button, width: "100%" }}>
            下载 PDF（可打印）
          </a>

          {batch.kind === "bank-paper" && (
            <Link
              href={`/?subject=${batch.subject === "english" ? "english" : "math"}&fromPaper=${batch.id}`}
              className="wm-interactive wm-secondary"
              style={{ ...styles.ghost, width: "100%" }}
            >
              批改做完的卷子（上传照片自动回写题库）
            </Link>
          )}

          <div style={styles.actionRow}>
            {batch.kind !== "bank-paper" && (
              <button
                type="button"
                className="wm-interactive wm-secondary"
                style={{ ...styles.ghost, opacity: banking ? 0.5 : 1 }}
                disabled={banking}
                onClick={() => void addToBank()}
              >
                {banking ? "加入中…" : "加入错题库"}
              </button>
            )}
            <Link href={`/bank?subject=${batch.subject === "english" ? "english" : "math"}`} className="wm-interactive wm-secondary" style={styles.ghost}>
              打开错题库
            </Link>
          </div>
          {bankNotice !== "" && <p style={styles.noticeBlock}>{bankNotice}</p>}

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
          <h2 style={styles.h2}>疑似错题（请勾选确认）</h2>
          <div style={styles.card}>
            <p style={styles.muted}>
              下面这些题老师有标记，但系统没能确定判错，所以先没放进复刻卷。
              确认哪几道是错题就勾上，点「加入复刻卷」——复刻卷和 PDF 会立刻更新。
            </p>
            {(batch.excluded ?? []).map((item, index) => (
              <label
                key={`${item.originalNo}-${index}`}
                style={{
                  display: "flex",
                  gap: tokens.space[3],
                  alignItems: "flex-start",
                  marginTop: tokens.space[3],
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={picked.includes(index)}
                  onChange={() =>
                    setPicked((current) =>
                      current.includes(index) ? current.filter((value) => value !== index) : [...current, index],
                    )
                  }
                  style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0 }}
                />
                <span style={{ flex: 1 }}>
                  <span style={{ display: "block", fontSize: tokens.font.size.sm, fontWeight: tokens.font.weight.semibold }}>
                    {item.originalNo}
                  </span>
                  <span style={{ ...styles.muted, display: "block", marginTop: 2 }}>
                    {String(item.evidence.reason ?? "复核未发现错误")}
                  </span>
                  <span style={{ ...styles.muted, display: "block", marginTop: 2 }}>
                    学生答案：{item.studentAnswer ?? "—"}　正确答案：{item.solverAnswer ?? "—"}
                    {typeof item.evidence.markNote === "string" ? `　老师标记：${item.evidence.markNote}` : ""}
                  </span>
                </span>
              </label>
            ))}
            <div style={{ display: "flex", gap: tokens.space[3], alignItems: "center", marginTop: tokens.space[4] }}>
              <button
                type="button"
                onClick={() => void includePicked()}
                disabled={picked.length === 0 || including}
                style={{ ...styles.button, opacity: picked.length === 0 || including ? 0.5 : 1 }}
              >
                {including ? "正在加入…" : `加入复刻卷（已选 ${picked.length} 道）`}
              </button>
              {includeNotice !== "" && <span style={styles.muted}>{includeNotice}</span>}
            </div>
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
          <div style={styles.actionRow}>
            <button
              type="button"
              className="wm-interactive wm-secondary"
              style={{ ...styles.ghost, opacity: banking || bankPicked.length === 0 ? 0.5 : 1 }}
              disabled={banking || bankPicked.length === 0}
              onClick={() => void addPickedToBank()}
            >
              加入选中的 {bankPicked.length} 道
            </button>
            <button
              type="button"
              className="wm-interactive wm-secondary"
              style={styles.ghost}
              onClick={() =>
                setBankPicked(bankPicked.length === batch.wrong.length ? [] : batch.wrong.map((_, index) => index))
              }
            >
              {bankPicked.length === batch.wrong.length ? "取消全选" : "全选"}
            </button>
          </div>
          <div style={styles.card}>
            {batch.wrong.map((q, index) => (
              <div
                key={`${q.originalNo}-${index}`}
                style={{ ...styles.listItem, ...(index === batch.wrong.length - 1 ? styles.listItemLast : null) }}
              >
                <div style={styles.itemTitle}>
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={bankPicked.includes(index)}
                      onChange={() =>
                        setBankPicked((current) =>
                          current.includes(index)
                            ? current.filter((value) => value !== index)
                            : [...current, index],
                        )
                      }
                      style={{ width: 18, height: 18 }}
                    />
                    {q.originalNo}
                  </span>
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

      {batch.status === "done" && batch.allQuestions === undefined && (
        <p style={styles.muted}>
          这个批次是旧版本跑的，没有保存全部识别题目；重新跑一次批次后，可以把系统漏判的题补进错题库。
        </p>
      )}
      {batch.status === "done" &&
        (batch.allQuestions ?? []).some((group) =>
          group.questions.some(
            (q) => q.verdict !== "wrong" && q.evidence?.excludedBySubject !== true,
          ),
        ) && (
          <>
            <h2 style={styles.h2}>补录未判错的题</h2>
            <p style={styles.muted}>
              下面这些题系统没有判错，没进错题清单。如果你确认它是错题，可以勾选后补进错题库（只进错题库，不改本批复刻卷）。
            </p>
            <div style={styles.actionRow}>
              <button
                type="button"
                className="wm-interactive wm-secondary"
                style={{ ...styles.ghost, opacity: extraBanking || extraPicked.length === 0 ? 0.5 : 1 }}
                disabled={extraBanking || extraPicked.length === 0}
                onClick={() => void addExtraToBank()}
              >
                {extraBanking ? "补录中…" : `加入选中的 ${extraPicked.length} 道`}
              </button>
            </div>
            {extraNotice !== "" && <p style={styles.noticeBlock}>{extraNotice}</p>}
            <div style={styles.card}>
              {(batch.allQuestions ?? []).flatMap((group) =>
                group.questions
                  .map((q, index) => ({ ...q, page: group.page, name: group.name, index }))
                  .filter((q) => q.verdict !== "wrong" && q.evidence?.excludedBySubject !== true),
              ).length === 0 ? (
                <p style={styles.muted}>没有可补录的题目。</p>
              ) : (
                (batch.allQuestions ?? []).flatMap((group) =>
                  group.questions
                    .map((q, index) => ({ ...q, page: group.page, name: group.name, index }))
                    .filter((q) => q.verdict !== "wrong" && q.evidence?.excludedBySubject !== true),
                ).map((q, itemIndex, allItems) => {
                  const checked = extraPicked.some((item) => item.page === q.page && item.index === q.index);
                  return (
                    <label
                      key={`${q.page}-${q.index}`}
                      style={{
                        ...styles.listItem,
                        ...(itemIndex === allItems.length - 1 ? styles.listItemLast : null),
                        display: "flex",
                        gap: tokens.space[2],
                        alignItems: "flex-start",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setExtraPicked((current) =>
                            checked
                              ? current.filter((item) => !(item.page === q.page && item.index === q.index))
                              : [...current, { page: q.page, index: q.index }],
                          )
                        }
                        style={{ width: 18, height: 18, marginTop: 2, flexShrink: 0 }}
                      />
                      <span style={{ flex: 1 }}>
                        <span style={styles.itemTitle}>
                          第 {q.page} 页 · {q.originalNo}
                        </span>
                        <div style={styles.itemBody}>{q.stem}</div>
                      </span>
                    </label>
                  );
                })
              )}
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

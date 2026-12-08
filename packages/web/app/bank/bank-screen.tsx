"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { styles, tokens } from "../../lib/ui";
import { SUBJECT_OPTIONS } from "../../lib/subject";
import type { SubjectId } from "@wrongmath/core";

interface BankItem {
  id: string;
  subject: SubjectId;
  stem: string;
  answer: string | null;
  originalNo: string;
  status: "active" | "removed";
  createdAt: string;
  passedAt?: string;
  askedCount: number;
  source: { batchId: string };
}

function fmtDay(iso: string): string {
  return iso.slice(0, 10);
}

export function BankScreen({ initialSubject }: { initialSubject: SubjectId }) {
  const [subject, setSubject] = useState<SubjectId>(initialSubject);
  const [items, setItems] = useState<BankItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [showRemoved, setShowRemoved] = useState(false);
  /** 勾选待组卷的题库条目 */
  const [picked, setPicked] = useState<string[]>([]);
  const [makingPaper, setMakingPaper] = useState(false);

  const refresh = useCallback(async (target: SubjectId) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/bank?subject=${target}&include=all`, { cache: "no-store" });
      const data = (await res.json()) as { items?: BankItem[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? `加载失败（HTTP ${res.status}）`);
      setItems(data.items ?? []);
    } catch (error) {
      // 列表加载失败时清空，避免残留上一个学科的旧数据误导
      setItems([]);
      setNotice(`加载失败：${(error as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh(subject);
  }, [subject, refresh]);

  async function act(id: string, action: "remove" | "restore") {
    try {
      const res = await fetch(`/api/bank/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? `操作失败（HTTP ${res.status}）`);
      setNotice(action === "remove" ? "已从题库删除（可在「已删除」里复原）" : "已复原到题库");
      await refresh(subject);
    } catch (error) {
      setNotice(`操作失败：${(error as Error).message}`);
    }
  }

  async function makePaper() {
    if (picked.length === 0) return;
    setMakingPaper(true);
    setNotice("");
    try {
      const res = await fetch("/api/bank/papers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subject, ids: picked }),
      });
      const data = (await res.json().catch(() => ({}))) as { batchId?: string; count?: number; error?: string };
      if (!res.ok) throw new Error(data.error ?? `组卷失败（HTTP ${res.status}）`);
      setPicked([]);
      if (data.batchId !== undefined) window.location.href = `/batches/${data.batchId}`;
    } catch (error) {
      setNotice(`组卷失败：${(error as Error).message}`);
    } finally {
      setMakingPaper(false);
    }
  }

  const active = items.filter((item) => item.status === "active");
  const removed = items.filter((item) => item.status === "removed");

  return (
    <main style={styles.page}>
      <p style={styles.backRow}>
        <Link href={subject === "english" ? "/?subject=english" : "/"} className="wm-interactive wm-secondary" style={styles.ghost}>
          ← 返回首页
        </Link>
      </p>

      <h1 style={styles.h1}>错题库</h1>
      <p style={styles.lead}>收藏做错过的题，之后随时抽题组卷重做。</p>

      <div style={styles.actionRow}>
        {SUBJECT_OPTIONS.map((option) => {
          const selected = option.id === subject;
          return (
            <Link
              key={option.id}
              href={`/bank?subject=${option.id}`}
              className="wm-interactive wm-secondary"
              style={{ ...styles.ghost, ...(selected ? { borderColor: tokens.color.primary, color: tokens.color.primary } : {}) }}
              onClick={() => setSubject(option.id)}
            >
              {option.label}
            </Link>
          );
        })}
      </div>

      {notice !== "" && <p style={styles.noticeBlock}>{notice}</p>}

      <div style={styles.actionRow}>
        <button
          type="button"
          className="wm-interactive wm-primary"
          style={{ ...styles.button, opacity: picked.length === 0 || makingPaper ? 0.5 : 1 }}
          disabled={picked.length === 0 || makingPaper}
          onClick={() => void makePaper()}
        >
          {makingPaper ? "生成中…" : `生成卷子（已选 ${picked.length} 道）`}
        </button>
        {active.length > 0 && (
          <button
            type="button"
            className="wm-interactive wm-secondary"
            style={styles.ghost}
            onClick={() => setPicked(picked.length === active.length ? [] : active.map((item) => item.id))}
          >
            {picked.length === active.length ? "取消全选" : "全选"}
          </button>
        )}
      </div>

      <h2 style={styles.h2}>待复习（{active.length} 道）</h2>
      {loading ? (
        <p style={styles.muted}>加载中…</p>
      ) : active.length === 0 ? (
        <p style={styles.noticeBlock}>还没有错题。先去批次页点「加入错题库」。</p>
      ) : (
        <div style={styles.card}>
          {active.map((item) => (
            <div key={item.id} style={{ padding: `${tokens.space[3]}px 0`, borderBottom: `1px solid ${tokens.color.border}` }}>
              <label style={{ display: "flex", gap: tokens.space[2], alignItems: "flex-start", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={picked.includes(item.id)}
                  onChange={() =>
                    setPicked((current) =>
                      current.includes(item.id) ? current.filter((value) => value !== item.id) : [...current, item.id],
                    )
                  }
                  style={{ width: 18, height: 18, marginTop: 4, flexShrink: 0 }}
                />
                <span style={{ flex: 1 }}>
                  <span style={{ display: "block", fontSize: tokens.font.size.sm, fontWeight: tokens.font.weight.semibold }}>
                    {item.originalNo}　
                    <span style={styles.muted}>
                      收录 {fmtDay(item.createdAt)}
                      {item.passedAt === undefined ? "" : ` · 上次做对 ${fmtDay(item.passedAt)}`}
                      {item.askedCount > 0 ? ` · 出过 ${item.askedCount} 次` : ""}
                    </span>
                  </span>
                  <span style={{ display: "block", marginTop: 4, lineHeight: 1.6 }}>{item.stem.slice(0, 160)}</span>
                  <span style={{ ...styles.muted, display: "block", marginTop: 2 }}>
                    正确答案：{item.answer ?? "—"}　
                    <button
                      type="button"
                      className="wm-interactive wm-secondary"
                      style={{ ...styles.ghost, minHeight: 32, padding: `0 ${tokens.space[3]}px` }}
                      onClick={() => void act(item.id, "remove")}
                    >
                      删除
                    </button>
                  </span>
                </span>
              </label>
            </div>
          ))}
        </div>
      )}

      {removed.length > 0 && (
        <>
          <h2 style={styles.h2}>
            已删除（{removed.length} 道）
            <button
              type="button"
              style={{ ...styles.ghost, minHeight: 32, marginLeft: tokens.space[3], padding: `0 ${tokens.space[3]}px` }}
              onClick={() => setShowRemoved((value) => !value)}
            >
              {showRemoved ? "收起" : "展开"}
            </button>
          </h2>
          {showRemoved && (
            <div style={styles.card}>
              {removed.map((item) => (
                <div key={item.id} style={{ padding: `${tokens.space[3]}px 0`, borderBottom: `1px solid ${tokens.color.border}` }}>
                  <div style={{ fontSize: tokens.font.size.sm, fontWeight: tokens.font.weight.semibold }}>{item.originalNo}</div>
                  <div style={{ marginTop: 4, lineHeight: 1.6 }}>{item.stem.slice(0, 120)}</div>
                  <button
                    type="button"
                    className="wm-interactive wm-secondary"
                    style={{ ...styles.ghost, minHeight: 32, marginTop: tokens.space[2], padding: `0 ${tokens.space[3]}px` }}
                    onClick={() => void act(item.id, "restore")}
                  >
                    复原
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}

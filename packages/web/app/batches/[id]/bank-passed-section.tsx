"use client";

import { useEffect, useState } from "react";

import { bankIdsKey } from "../../../lib/bank-ids";
import { styles, tokens } from "../../../lib/ui";

interface BankItem {
  id: string;
  originalNo: string;
  stem: string;
}

/**
 * 批改回写结果：本次做对的题已经在题库里记了「上次做对」。
 * 做对的题默认全部勾选，点一下就移出题库（软删，可在题库页复原）。
 */
export function BankPassedSection({ ids }: { ids: string[] }) {
  const [items, setItems] = useState<BankItem[]>([]);
  const [picked, setPicked] = useState<string[]>(ids);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  /**
   * 父组件每次轮询都会拿到新的 ids 数组；直接把它放进 effect 依赖会导致
   * 每次轮询都把整个题库重新拉一遍。这里按内容拼 key，内容没变就不重拉。
   */
  const idsKey = bankIdsKey(ids);

  useEffect(() => {
    const wanted = new Set(idsKey === "" ? [] : idsKey.split("\u0000"));
    setPicked(idsKey === "" ? [] : Array.from(wanted));
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/bank?include=all", { cache: "no-store" });
        const data = (await res.json()) as { items?: BankItem[] };
        if (!cancelled) setItems((data.items ?? []).filter((item) => wanted.has(item.id)));
      } catch {
        // 列表拿不到不影响主流程，静默
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  async function removePicked() {
    if (picked.length === 0) return;
    setBusy(true);
    setNotice("");
    try {
      for (const id of picked) {
        const res = await fetch(`/api/bank/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "remove" }),
        });
        if (!res.ok) throw new Error(`移出失败（HTTP ${res.status}）`);
      }
      setNotice(`已移出题库 ${picked.length} 道（题库页「已删除」里可复原）`);
      setPicked([]);
    } catch (error) {
      setNotice(`移出失败：${(error as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={styles.card}>
      <p style={{ margin: 0, fontWeight: tokens.font.weight.semibold }}>
        这次做对了 {ids.length} 道，已回写题库（记「上次做对」）
      </p>
      <p style={{ ...styles.muted, margin: `${tokens.space[2]}px 0` }}>
        做对的题可以顺手移出题库，避免下次组卷再抽到。
      </p>

      {items.map((item) => (
        <label
          key={item.id}
          style={{ display: "flex", gap: tokens.space[2], alignItems: "flex-start", padding: `${tokens.space[2]}px 0` }}
        >
          <input
            type="checkbox"
            checked={picked.includes(item.id)}
            onChange={() =>
              setPicked((current) =>
                current.includes(item.id) ? current.filter((value) => value !== item.id) : [...current, item.id],
              )
            }
            style={{ width: 18, height: 18, marginTop: 3, flexShrink: 0 }}
          />
          <span style={{ flex: 1, fontSize: tokens.font.size.sm }}>
            {item.originalNo}　{item.stem.slice(0, 80)}
          </span>
        </label>
      ))}

      {notice !== "" && <p style={styles.noticeBlock}>{notice}</p>}

      <button
        type="button"
        className="wm-interactive wm-secondary"
        style={{ ...styles.ghost, opacity: busy || picked.length === 0 ? 0.5 : 1 }}
        disabled={busy || picked.length === 0}
        onClick={() => void removePicked()}
      >
        {busy ? "移出中…" : `从题库移除（已选 ${picked.length} 道）`}
      </button>
    </div>
  );
}

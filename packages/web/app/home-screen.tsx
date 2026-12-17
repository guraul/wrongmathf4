"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { elapsedHint, useElapsed } from "../lib/use-elapsed";

import { hasActiveStatus } from "../lib/polling";
import { usePolling } from "../lib/use-polling";
import { statusBadge, statusLabel, styles, tokens } from "../lib/ui";
import { sameSubjectSearch, subjectSearchFor, SUBJECT_OPTIONS } from "../lib/subject";

interface PageRecord {
  name: string;
  status: string;
  wrong: number;
}

interface BatchSummary {
  id: string;
  createdAt: string;
  status: string;
  pages: PageRecord[];
  /** 列表接口只给数量，不再传整份 wrong 数组 */
  wrongCount: number;
}

/** 手机上看得清又不占地方的时间：12/5 10:52 */
function shortTime(iso: string): string {
  const time = new Date(iso);
  if (Number.isNaN(time.getTime())) return "时间未知";
  return time.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** 一次最多几张：与服务端校验保持一致 */
const MAX_IMAGES = 5;
const MAX_PDFS = 5;
const MAX_FILES = 10;

interface HomeScreenProps {
  /** 初始学科（来自 ?subject=），之后由页面内的选择块控制 */
  initialSubject?: "math" | "english";
  /** 批改错题库组卷时带上来源批次 id，批完自动回写题库 */
  fromPaper?: string;
}

export default function HomeScreen({ initialSubject = "math", fromPaper }: HomeScreenProps) {
  const [subject, setSubject] = useState<"math" | "english">(initialSubject);
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  /** 提示分两档：错误红字、成功/信息用淡蓝，家长一眼能分清 */
  const [messageTone, setMessageTone] = useState<"info" | "error">("info");
  const [fileCount, setFileCount] = useState(0);
  const [pdfCount, setPdfCount] = useState(0);
  const [pdfIssue, setPdfIssue] = useState("");
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (isCurrent: () => boolean) => {
    const res = await fetch(`/api/batches?subject=${subject}`, { cache: "no-store" });
    // 非 2xx 视为暂时失败，让状态机慢速重试，别停在空态
    if (!res.ok) return "retry" as const;
    const data = (await res.json()) as { batches?: BatchSummary[] };
    // 慢响应可能对应切走的学科/更早的状态，过期就丢弃
    if (!isCurrent()) return "ok" as const;
    if (!Array.isArray(data.batches)) return "retry" as const;
    setBatches(data.batches);
    return "ok" as const;
  }, [subject]);

  /** 只有还有排队/处理中的批次才轮询；完成/失败后定时器自动停 */
  const active = hasActiveStatus(batches);
  const refresh = usePolling(load, { active, identity: subject });

  // 切换学科时把选择写进 URL：刷新、返回都还能落回同一个学科，且不触发整页跳转
  useEffect(() => {
    // 当前查询串已经表达同一个学科就不要动：直达 /?subject=math 不会被改写成 /
    if (sameSubjectSearch(window.location.search, subjectSearchFor(subject))) return;
    const url = new URL(window.location.href);
    url.search = subjectSearchFor(subject);
    window.history.replaceState(null, "", url);
  }, [subject]);

  const [mode, setMode] = useState<"graded" | "ungraded" | "manual">("graded");
  const [fileIssue, setFileIssue] = useState("");
  const uploadSeconds = useElapsed(uploading);
  
  /** 选完立刻校验，错误提示贴在「卷子照片」这一块，不等到提交 */
  function checkFiles(files: File[]): string {
    if (files.length > MAX_IMAGES) return `一次最多 ${MAX_IMAGES} 张，现在选了 ${files.length} 张`;
    const notImage = files.find((file) => !file.type.startsWith("image/"));
    if (notImage !== undefined) return `只支持图片，${notImage.name} 不是图片`;
    return "";
  }

  function onPickFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    setFileCount(files.length);
    setFileIssue(checkFiles(files));
    // 照片数量变了：用当前已选的 PDF 重新算一次配对提示，别留旧文案
    const currentPdfs = pdfInputRef.current?.files ? Array.from(pdfInputRef.current.files) : [];
    setPdfIssue(checkPdfs(currentPdfs, files.length));
  }

  /** 擦除 PDF 可选：给了就必须每页一个，与照片数量一致 */
  function checkPdfs(pdfs: File[], imageCount: number): string {
    if (pdfs.length > MAX_PDFS) return `一次最多 ${MAX_PDFS} 个 PDF，现在选了 ${pdfs.length} 个`;
    const notPdf = pdfs.find((file) => file.type !== "application/pdf");
    if (notPdf !== undefined) return `只支持 PDF，${notPdf.name} 不是 PDF`;
    if (pdfs.length > 0 && pdfs.length !== imageCount) {
      return `擦除 PDF 要每页一个：照片 ${imageCount} 张，PDF ${pdfs.length} 个`;
    }
    return "";
  }

  function onPickPdfs(event: React.ChangeEvent<HTMLInputElement>) {
    const pdfs = Array.from(event.currentTarget.files ?? []);
    setPdfCount(pdfs.length);
    setPdfIssue(mode === "manual" ? checkManualPdfs(pdfs) : checkPdfs(pdfs, fileCount));
  }

  /** 按错题号整理：只要 PDF，不要求和照片配对 */
  function checkManualPdfs(pdfs: File[]): string {
    if (pdfs.length === 0) return "请选择手写擦除 PDF";
    if (pdfs.length > MAX_PDFS) return `一次最多 ${MAX_PDFS} 个 PDF，现在选了 ${pdfs.length} 个`;
    const notPdf = pdfs.find((file) => file.type !== "application/pdf");
    if (notPdf !== undefined) return `只支持 PDF，${notPdf.name} 不是 PDF`;
    return "";
  }

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const pdfInput = event.currentTarget.elements.namedItem("pdfs") as HTMLInputElement | null;
    const pdfs = pdfInput?.files ? Array.from(pdfInput.files) : [];

    if (mode === "manual") {
      const wrongInput = event.currentTarget.elements.namedItem("wrongNos") as HTMLTextAreaElement | null;
      const wrongNos = (wrongInput?.value ?? "").trim();
      const pdfProblems = checkManualPdfs(pdfs);
      if (pdfProblems !== "") {
        setPdfIssue(pdfProblems);
        setMessageTone("error");
        setMessage(pdfProblems);
        return;
      }
      if (wrongNos === "") {
        setMessageTone("error");
        setMessage("填一下错题号，每页一行，例如 2: II.1 II.5");
        return;
      }
      setUploading(true);
      setMessage("");
      const form = new FormData();
      form.append("mode", "manual");
      form.append("subject", subject);
      for (const pdf of pdfs) form.append("pdfs", pdf);
      form.append("wrongNos", wrongNos);
      try {
        const res = await fetch("/api/batches", { method: "POST", body: form });
        const data = (await res.json()) as { id?: string; error?: string };
        if (!res.ok) throw new Error(data.error ?? `上传失败 HTTP ${res.status}`);
        setMessageTone("info");
        setMessage(`已提交，批次 ${data.id}。整理题干大约 1–2 分钟。`);
        await refresh();
      } catch (error) {
        setMessageTone("error");
        setMessage(error instanceof Error ? error.message : String(error));
      } finally {
        setUploading(false);
      }
      return;
    }

    const input = event.currentTarget.elements.namedItem("images") as HTMLInputElement | null;
    const files = input?.files;
    if (!files || files.length === 0) {
      setMessageTone("error");
      setMessage("先选几张卷子照片");
      return;
    }

    // 前端先拦一道：张数、格式、PDF 配对，不用等服务端来回
    const issues = checkFiles(Array.from(files));
    if (issues !== "") {
      setFileIssue(issues);
      setMessageTone("error");
      setMessage(issues);
      return;
    }
    const pdfProblems = checkPdfs(pdfs, files.length);
    if (pdfProblems !== "") {
      setPdfIssue(pdfProblems);
      setMessageTone("error");
      setMessage(pdfProblems);
      return;
    }

    setUploading(true);
    setMessage("");

    const form = new FormData();
    form.append("mode", mode);
    for (const file of Array.from(files)) form.append("images", file);
    for (const pdf of pdfs) form.append("pdfs", pdf);

    try {
      form.append("subject", subject);
      if (fromPaper !== undefined) form.append("fromPaper", fromPaper);
      const res = await fetch("/api/batches", { method: "POST", body: form });
      const data = (await res.json()) as { id?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? `上传失败 HTTP ${res.status}`);
      setMessageTone("info");
      setMessage(`已提交，批次 ${data.id}。一页大约 5–9 分钟，可以先去做别的。`);
      await refresh();
    } catch (error) {
      setMessageTone("error");
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setUploading(false);
    }
  }

  return (
    <main style={styles.page}>
      <p style={styles.brand}>
        WrongMath
        <Link
          href={`/bank?subject=${subject}`}
          className="wm-interactive wm-secondary"
          style={{ ...styles.ghost, marginLeft: tokens.space[3], minHeight: 32, padding: `0 ${tokens.space[3]}px`, fontSize: "14px" }}
        >
          错题库
        </Link>
      </p>
      <h1 style={styles.h1}>上传{subject === "english" ? "英语" : "数学"}卷子，生成重做卷</h1>
      <p style={styles.lead}>上传作业照片，自动挑出老师打了叉的题，整理成可打印、可重做的卷子。</p>
      {fromPaper !== undefined && (
        <p style={styles.noticeBlock}>这是在批改错题库组卷：做完的题判对后会自动回写题库（记「上次做对」）。</p>
      )}

      <form
        onSubmit={upload}
        style={{ ...styles.card, display: "flex", flexDirection: "column", gap: tokens.space[5] }}
      >
        <fieldset style={styles.fieldset}>
          <legend style={styles.fieldLabel}>学科</legend>
          <div style={{ display: "flex", flexDirection: "column", gap: tokens.space[2] }}>
            {SUBJECT_OPTIONS.map((option) => {
              const active = subject === option.id;
              return (
                <label
                  key={option.id}
                  style={{ ...styles.option, ...(active ? styles.optionActive : null) }}
                >
                  <input
                    type="radio"
                    name="subject"
                    value={option.id}
                    checked={active}
                    onChange={() => {
                    setSubject(option.id);
                    if (option.id !== "english" && mode === "manual") setMode("graded");
                    // 切到数学会卸载 PDF 输入框，已选文件随之丢失，计数与提示一起复位
                    if (option.id !== "english") {
                      setPdfCount(0);
                      setPdfIssue("");
                    }
                  }}
                    style={styles.radio}
                  />
                  <span>
                    <span style={styles.optionTitle}>{option.label}</span>
                    <span style={styles.optionHint}>{option.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset style={styles.fieldset}>
          <legend style={styles.fieldLabel}>卷子类型</legend>
          <div style={{ display: "flex", flexDirection: "column", gap: tokens.space[2] }}>
            <label style={{ ...styles.option, ...(mode === "graded" ? styles.optionActive : null) }}>
              <input
                type="radio"
                name="mode"
                value="graded"
                checked={mode === "graded"}
                onChange={() => setMode("graded")}
                style={styles.radio}
              />
              <span>
                <span style={styles.optionTitle}>老师已批改</span>
                <span style={styles.optionHint}>找红叉错题，适合老师已经判过的卷子</span>
              </span>
            </label>
            <label style={{ ...styles.option, ...(mode === "ungraded" ? styles.optionActive : null) }}>
              <input
                type="radio"
                name="mode"
                value="ungraded"
                checked={mode === "ungraded"}
                onChange={() => setMode("ungraded")}
                style={styles.radio}
              />
              <span>
                <span style={styles.optionTitle}>未批改</span>
                <span style={styles.optionHint}>系统先自动批改，再找错题</span>
              </span>
            </label>
            {subject === "english" && (
              <label style={{ ...styles.option, ...(mode === "manual" ? styles.optionActive : null) }}>
                <input
                  type="radio"
                  name="mode"
                  value="manual"
                  checked={mode === "manual"}
                  onChange={() => setMode("manual")}
                  style={styles.radio}
                />
                <span>
                  <span style={styles.optionTitle}>按错题号整理</span>
                  <span style={styles.optionHint}>上传手写擦除 PDF 并填写错题号，只整理题干，不自动判对错</span>
                </span>
              </label>
            )}
          </div>
        </fieldset>

        {mode !== "manual" && (
        <div>
          <p style={styles.fieldLabel}>卷子照片</p>
          <div style={{ display: "flex", alignItems: "center", gap: tokens.space[3], flexWrap: "wrap" }}>
            {/* 原生文件框太矮，用 label 做 44px 的点击区，和下面的主按钮同高 */}
            <label className="wm-interactive wm-secondary" style={{ ...styles.ghost, position: "relative" }}>
              选择照片
              <input
                name="images"
                type="file"
                accept="image/*"
                multiple
                style={styles.fileInput}
                onChange={onPickFiles}
              />
            </label>
            <span style={styles.muted}>{fileCount > 0 ? `已选 ${fileCount} 张` : "还没有选择"}</span>
            {fileIssue !== "" && <span style={styles.errorText}>{fileIssue}</span>}
          </div>
          <p style={styles.hintBelow}>一次最多 {MAX_IMAGES} 张，同一批生成一份复刻卷</p>
        </div>
        )}

        {subject === "english" && (
          <div>
            <p style={styles.fieldLabel}>
              {mode === "manual" ? "手写擦除 PDF（必填，可多页）" : "擦除 PDF（可选，每页一个）"}
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: tokens.space[3], flexWrap: "wrap" }}>
              <label className="wm-interactive wm-secondary" style={{ ...styles.ghost, position: "relative" }}>
                选择 PDF
                <input
                  ref={pdfInputRef}
                  name="pdfs"
                  type="file"
                  accept="application/pdf"
                  multiple
                  style={styles.fileInput}
                  onChange={onPickPdfs}
                />
              </label>
              <span style={styles.muted}>{pdfCount > 0 ? `已选 ${pdfCount} 个` : "还没有选择"}</span>
              {pdfIssue !== "" && <span style={styles.errorText}>{pdfIssue}</span>}
            </div>
            <p style={styles.hintBelow}>
              {mode === "manual"
                ? "上传豆包爱学「手写擦除」导出的 PDF；页号按文件顺序从 1 开始"
                : `用豆包爱学「手写擦除」导出，原图 + PDF 合计最多 ${MAX_FILES} 个文件；给了 PDF 就必须每页一个`}
            </p>
            {mode === "manual" && (
              <div style={{ marginTop: tokens.space[5] }}>
                <label style={styles.fieldLabel} htmlFor="wrongNos">
                  错题号（每页一行）
                </label>
                <textarea
                  id="wrongNos"
                  name="wrongNos"
                  rows={5}
                  placeholder={"2: II.1 II.5\n3: IV.1 IV.2 IV.6\n4: II任务一1 II任务一2 II任务一4 III任务二3"}
                  style={{
                    display: "block",
                    width: "100%",
                    boxSizing: "border-box",
                    padding: tokens.space[3],
                    border: `1px solid ${tokens.color.borderStrong}`,
                    borderRadius: tokens.radius.sm,
                    fontFamily: "inherit",
                    fontSize: tokens.font.size.base,
                    lineHeight: tokens.font.lineHeight.normal,
                    color: tokens.color.text,
                    background: tokens.color.surface,
                  }}
                />
                <p style={styles.hintBelow}>
                  格式：页号: 错题号（空格或逗号隔开）；页号是 PDF 的第几页，从 1 开始
                </p>
              </div>
            )}
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: tokens.space[3] }}>
          <button
            type="submit"
            disabled={uploading}
            className="wm-interactive wm-primary"
            style={{ ...styles.button, ...(uploading ? styles.disabled : null) }}
          >
            {uploading ? `上传中…${elapsedHint(uploadSeconds)}` : "开始处理"}
          </button>
          {message !== "" && (
            <p style={messageTone === "error" ? styles.errorText : styles.notice}>{message}</p>
          )}
        </div>
      </form>

      <h2 style={styles.h2}>历史批次</h2>

      {batches.length === 0 && <p style={styles.muted}>还没有批次，上面选好照片就能开始。</p>}

      {batches.map((batch) => (
        <Link key={batch.id} href={`/batches/${batch.id}`} style={styles.cardLink}>
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: tokens.space[3],
            }}
          >
            <div>
              <div style={styles.cardTitle}>{batch.id}</div>
              <div style={styles.cardMeta}>
                {batch.pages.length} 页 · {batch.wrongCount} 道错题
              </div>
              <div style={styles.cardTime}>{shortTime(batch.createdAt)}</div>
            </div>
            <span style={statusBadge(batch.status)}>{statusLabel(batch.status)}</span>
          </div>
        </Link>
      ))}
    </main>
  );
}

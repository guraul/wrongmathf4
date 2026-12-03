"use client";

import { renderFigure, type Animation, type Figure } from "@wrongmath/core";
import { useEffect, useMemo, useRef, useState } from "react";

interface Props {
  animation: Animation;
  figures: Figure[];
}

/** 0.6 倍速：25 秒的讲解拉长到约 42 秒，给小朋友跟上（与样张一致） */
const RATE = 0.6;

/**
 * 讲解动画播放器。
 *
 * 按分镜的 `at` 切画面：左边看图形，右边公式卡，底部字幕。
 * 分镜只描述"这一镜讲什么"，具体画面复用题目自带的图形（几何题），
 * 计算题不显示图，只留公式卡与字幕。
 */
export default function AnimPlayer({ animation, figures }: Props) {
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const startedAt = useRef(0);
  const raf = useRef(0);

  const duration = animation.duration;

  const stepIndex = useMemo(() => {
    let index = 0;
    animation.steps.forEach((step, i) => {
      if (elapsed >= step.at) index = i;
    });
    return index;
  }, [animation.steps, elapsed]);

  const step: Animation["steps"][number] | undefined = animation.steps[stepIndex] ?? animation.steps[0];

  const figureHtml = useMemo(() => {
    if (step === undefined || !step.showFigure) return null;
    const figure = figures.find((item) => item.type !== "image") ?? figures[0];
    if (figure === undefined) return null;
    if (figure.type === "image") return null;
    return renderFigure(figure);
  }, [figures, step]);

  const imageFigure = useMemo(
    () => figures.find((item) => item.type === "image") as Extract<Figure, { type: "image" }> | undefined,
    [figures],
  );

  useEffect(() => {
    if (!playing) return;
    const tick = (now: number) => {
      const next = Math.min(duration, ((now - startedAt.current) / 1000) * RATE);
      setElapsed(next);
      if (next >= duration) {
        setPlaying(false);
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, duration]);

  function play(): void {
    // 播完后重播：elapsed 归零后也要把起始时间一起重置，否则首个 tick 立刻又到终点
    const from = elapsed >= duration ? 0 : elapsed;
    if (from !== elapsed) setElapsed(from);
    startedAt.current = performance.now() - (from / RATE) * 1000;
    setPlaying(true);
  }

  function pause(): void {
    setPlaying(false);
  }

  function seek(value: number): void {
    setElapsed(value);
    if (playing) startedAt.current = performance.now() - (value / RATE) * 1000;
  }

  if (animation.animatable === false) {
    return (
      <div style={boxStyle}>
        <p style={{ margin: 0, color: "#5d7285" }}>
          这题不适合做动画：{animation.reason === "" ? "没有可讲的图形过程，看上面的文字讲解就好。" : animation.reason}
        </p>
      </div>
    );
  }

  const answerOn = elapsed >= duration - 3;

  return (
    <div style={boxStyle}>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        <div style={stageStyle}>
          {step?.showFigure === true && figureHtml !== null ? (
            <div
              style={{ width: "100%", textAlign: "center" }}
              // 图形是 core 渲染出的 SVG 字符串，来源可信（本地生成的题目数据）
              dangerouslySetInnerHTML={{ __html: figureHtml }}
            />
          ) : step?.showFigure === true && imageFigure?.src !== undefined ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageFigure.src} alt={imageFigure.alt} style={{ maxWidth: "100%" }} />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14, alignItems: "center", color: "#1b2a3a", padding: "0 10px" }}>
              <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.5, textAlign: "center" }}>
                {step?.caption ?? ""}
              </div>
              {step !== undefined && step.sub !== "" && (
                <div style={{ fontSize: 15, color: "#5d7285", lineHeight: 1.6, textAlign: "center" }}>{step.sub}</div>
              )}
              <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
                {animation.steps.map((_, i) => (
                  <span
                    key={i}
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      background: i <= stepIndex ? "#1673c4" : "#d8e4ef",
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <div style={panelStyle}>
          {(step?.title ?? "") === "" && (step?.formula ?? "") === "" && (step?.note ?? "") === "" && (
            <div style={{ fontSize: 14, color: "#9aa9b8", lineHeight: 1.6 }}>这一步没有公式，看字幕听讲解</div>
          )}
          <div style={{ fontSize: 15, fontWeight: 700, color: "#1673c4", minHeight: 22 }}>{step?.title ?? ""}</div>
          <div style={{ fontSize: 21, fontWeight: 700, lineHeight: 1.4, minHeight: 30 }}>{step?.formula ?? ""}</div>
          <div style={{ fontSize: 14, color: "#3d556c", lineHeight: 1.6 }}>{step?.note ?? ""}</div>
          {answerOn && (
            <div style={answerStyle}>
              <div style={{ color: "#c2410c", fontWeight: 700, fontSize: 14 }}>答案</div>
              {animation.answer.primary !== "" && <div style={{ fontWeight: 700 }}>{animation.answer.primary}</div>}
              {animation.answer.secondary !== "" && <div style={{ fontWeight: 700 }}>{animation.answer.secondary}</div>}
              {animation.answer.hint !== "" && (
                <div style={{ color: "#8a6a4a", fontSize: 13, marginTop: 4 }}>{animation.answer.hint}</div>
              )}
            </div>
          )}
        </div>
      </div>

      <div style={subsStyle}>
        <div style={{ fontSize: 19, fontWeight: 700 }}>{step?.caption ?? ""}</div>
        {step !== undefined && step.sub !== "" && (
          <div style={{ fontSize: 14, color: "#b9c9d8", marginTop: 3 }}>{step.sub}</div>
        )}
      </div>

      <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 12 }}>
        <button type="button" onClick={() => (playing ? pause() : play())} style={buttonStyle}>
          {playing ? "暂停" : "播放"}
        </button>
        <button
          type="button"
          onClick={() => {
            pause();
            setElapsed(0);
          }}
          style={{ ...buttonStyle, background: "#fff", color: "#1673c4", border: "1px solid #b8d5ee" }}
        >
          停止
        </button>
        <input
          type="range"
          min={0}
          max={duration}
          step={0.1}
          value={elapsed}
          onChange={(event) => seek(Number(event.target.value))}
          style={{ flex: 1, accentColor: "#1673c4" }}
          aria-label="动画进度"
        />
        <span style={{ fontSize: 13, color: "#5d7285", fontVariantNumeric: "tabular-nums", minWidth: 78, textAlign: "right" }}>
          {elapsed.toFixed(1)} / {duration.toFixed(1)}s
        </span>
      </div>
    </div>
  );
}

const boxStyle = {
  marginTop: 12,
  border: "1px solid #e6eef6",
  borderRadius: 14,
  padding: 16,
  background: "#fbfdff",
} as const;

const stageStyle = {
  flex: "1 1 300px",
  minWidth: 260,
  minHeight: 200,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: "#fff",
  borderRadius: 12,
  border: "1px solid #eef3f8",
  padding: 12,
} as const;

const panelStyle = {
  flex: "0 1 240px",
  display: "flex",
  flexDirection: "column",
  gap: 8,
  background: "#f4f9fe",
  border: "1px solid #cfe0ef",
  borderRadius: 12,
  padding: 14,
} as const;

const answerStyle = {
  marginTop: "auto",
  background: "#fff7ed",
  border: "1px solid #f2c99a",
  borderRadius: 10,
  padding: "8px 10px",
  fontSize: 14,
  lineHeight: 1.6,
} as const;

const subsStyle = {
  marginTop: 12,
  background: "rgba(18, 33, 47, .94)",
  borderRadius: 12,
  padding: "10px 14px",
  color: "#fff",
  minHeight: 56,
} as const;

const buttonStyle = {
  padding: "7px 14px",
  borderRadius: 999,
  border: "1px solid #1673c4",
  background: "#1673c4",
  color: "#fff",
  cursor: "pointer",
  fontSize: 14,
} as const;

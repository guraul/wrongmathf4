"use client";

import { renderFigure, type Animation, type Figure } from "@wrongmath/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { tokens } from "../../../../lib/ui";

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
        <p style={{ margin: 0, color: tokens.color.textSecondary }}>
          这题不适合做动画：{animation.reason === "" ? "没有可讲的图形过程，看上面的文字讲解就好。" : animation.reason}
        </p>
      </div>
    );
  }

  const answerOn = elapsed >= duration - 3;

  return (
    <div style={boxStyle}>
      <div style={{ display: "flex", gap: tokens.space[3], flexWrap: "wrap" }}>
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
            <div style={{ display: "flex", flexDirection: "column", gap: tokens.space[3], alignItems: "center", color: tokens.color.text, padding: `0 ${tokens.space[3]}px` }}>
              <div style={{ fontSize: tokens.font.size.xl, fontWeight: tokens.font.weight.bold, lineHeight: tokens.font.lineHeight.snug, textAlign: "center" }}>
                {step?.caption ?? ""}
              </div>
              {step !== undefined && step.sub !== "" && (
                <div style={{ fontSize: tokens.font.size.base, color: tokens.color.textSecondary, lineHeight: tokens.font.lineHeight.normal, textAlign: "center" }}>{step.sub}</div>
              )}
              <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
                {animation.steps.map((_, i) => (
                  <span
                    key={i}
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: tokens.radius.pill,
                      background: i <= stepIndex ? tokens.color.info : tokens.color.infoBorder,
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <div style={panelStyle}>
          {(step?.title ?? "") === "" && (step?.formula ?? "") === "" && (step?.note ?? "") === "" && (
            <div style={{ fontSize: tokens.font.size.base, color: tokens.color.textMuted, lineHeight: tokens.font.lineHeight.normal }}>这一步没有公式，看字幕听讲解</div>
          )}
          <div style={{ fontSize: tokens.font.size.base, fontWeight: tokens.font.weight.bold, color: tokens.color.info, minHeight: 22 }}>{step?.title ?? ""}</div>
          <div style={{ fontSize: tokens.font.size.xl, fontWeight: tokens.font.weight.bold, lineHeight: tokens.font.lineHeight.tight, minHeight: 30 }}>{step?.formula ?? ""}</div>
          <div style={{ fontSize: tokens.font.size.base, color: tokens.color.textSecondary, lineHeight: tokens.font.lineHeight.normal }}>{step?.note ?? ""}</div>
          {answerOn && (
            <div style={answerStyle}>
              <div style={{ color: tokens.color.warning, fontWeight: tokens.font.weight.bold, fontSize: tokens.font.size.base }}>答案</div>
              {animation.answer.primary !== "" && <div style={{ fontWeight: tokens.font.weight.bold }}>{animation.answer.primary}</div>}
              {animation.answer.secondary !== "" && <div style={{ fontWeight: tokens.font.weight.bold }}>{animation.answer.secondary}</div>}
              {animation.answer.hint !== "" && (
                <div style={{ color: tokens.color.warning, fontSize: tokens.font.size.sm, marginTop: tokens.space[1] }}>{animation.answer.hint}</div>
              )}
            </div>
          )}
        </div>
      </div>

      <div style={subsStyle}>
        <div style={{ fontSize: tokens.font.size.lg, fontWeight: tokens.font.weight.bold }}>{step?.caption ?? ""}</div>
        {step !== undefined && step.sub !== "" && (
          <div style={{ fontSize: tokens.font.size.base, color: tokens.color.textDisabled, marginTop: tokens.space[1] }}>{step.sub}</div>
        )}
      </div>

      {/* 控制行允许换行：360px 下「播放/停止」与「滑杆+时间」分两行，否则时间会被挤出视口 */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: tokens.space[2],
          alignItems: "center",
          marginTop: tokens.space[3],
        }}
      >
        <div style={{ display: "flex", gap: tokens.space[2], flexShrink: 0 }}>
          <button type="button" onClick={() => (playing ? pause() : play())} style={buttonStyle}>
            {playing ? "暂停" : "播放"}
          </button>
          <button
            type="button"
            onClick={() => {
              pause();
              setElapsed(0);
            }}
            style={{
              ...buttonStyle,
              background: tokens.color.surface,
              color: tokens.color.info,
              border: `1px solid ${tokens.color.infoBorder}`,
            }}
          >
            停止
          </button>
        </div>
        <div style={{ display: "flex", flex: "1 1 180px", minWidth: 0, alignItems: "center", gap: tokens.space[2] }}>
          <input
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={elapsed}
            onChange={(event) => seek(Number(event.target.value))}
            style={{ flex: 1, minWidth: 0, accentColor: tokens.color.info }}
            aria-label="动画进度"
          />
          <span
            style={{
              fontSize: tokens.font.size.sm,
              color: tokens.color.textSecondary,
              fontVariantNumeric: "tabular-nums",
              minWidth: 64,
              flexShrink: 0,
              textAlign: "right",
            }}
          >
            {elapsed.toFixed(1)} / {duration.toFixed(1)}s
          </span>
        </div>
      </div>
    </div>
  );
}

const boxStyle = {
  marginTop: tokens.space[3],
  border: `1px solid ${tokens.color.border}`,
  borderRadius: tokens.radius.md,
  padding: tokens.space[4],
  background: tokens.color.sunken,
} as const;

const stageStyle = {
  // 窄屏（360px）实测：minWidth 260 + 控制行不换行会让播放器横向溢出 31px
  flex: "1 1 300px",
  minWidth: 0,
  minHeight: 200,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  background: tokens.color.surface,
  borderRadius: tokens.radius.md,
  border: `1px solid ${tokens.color.border}`,
  padding: tokens.space[3],
} as const;

const panelStyle = {
  flex: "1 1 220px",
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  gap: tokens.space[2],
  background: tokens.color.infoSoft,
  border: `1px solid ${tokens.color.infoBorder}`,
  borderRadius: tokens.radius.md,
  padding: tokens.space[3],
} as const;

const answerStyle = {
  marginTop: "auto",
  background: tokens.color.warningSoft,
  border: `1px solid ${tokens.color.warningBorder}`,
  borderRadius: tokens.radius.sm,
  padding: `${tokens.space[2]}px ${tokens.space[3]}px`,
  fontSize: tokens.font.size.base,
  lineHeight: tokens.font.lineHeight.normal,
} as const;

const subsStyle = {
  marginTop: tokens.space[3],
  background: tokens.color.primary,
  borderRadius: tokens.radius.md,
  padding: `${tokens.space[3]}px ${tokens.space[3]}px`,
  color: tokens.color.onPrimary,
  minHeight: 56,
} as const;

const buttonStyle = {
  padding: `${tokens.space[2]}px ${tokens.space[3]}px`,
  borderRadius: tokens.radius.pill,
  border: `1px solid ${tokens.color.info}`,
  background: tokens.color.info,
  color: tokens.color.onPrimary,
  cursor: "pointer",
  fontSize: tokens.font.size.base,
} as const;

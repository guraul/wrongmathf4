/**
 * 「弦图」动画模板：正方形由四个全等直角三角形 + 中间小正方形拼成。
 *
 * 直接用 2026-12-03 手调的那版（test/compare/2026-12-03/animation/q9-2d.html），
 * 只把几何参数与文案换成变量——参数直接取自题目的 chord 图形（legA/legB/unit），
 * 不再让模型生成分镜，因此画面、字幕、进度天然对得上。
 */
import { escapeHtml } from "../render/escape.js";

export interface ChordAnimationInput {
  /** 直角边（长短顺序不限） */
  legA: number;
  legB: number;
  /** 单位，如 cm */
  unit?: string;
  /** 标题，如「第 5 题 · 拼一拼，算一算」 */
  heading: string;
  /** 副标题（题干摘要） */
  meta: string;
  /** 播放倍速默认 0.6（给小朋友跟上） */
  rate?: number;
}

const TEMPLATE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{{TITLE}}</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; min-height: 100%; background: #eef3f8; font-family: "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", system-ui, sans-serif; color: #1b2a3a; }
  #app { width: 100%; max-width: 1080px; margin: 0 auto; padding: 6px 0 18px; }
  h1 { font-size: 20px; margin: 14px 0 2px; }
  .meta { color: #5d7285; font-size: 14px; margin: 0 0 12px; }
  #stage { position: relative; background: #fff; border-radius: 18px; overflow: hidden; box-shadow: 0 16px 36px rgba(20, 40, 70, .12); }
  svg { display: block; width: 100%; height: auto; max-height: 380px; margin: 0 auto; }
  #bar { display: flex; gap: 10px; align-items: center; padding: 12px 2px 0; flex-wrap: nowrap; }
  @media (max-width: 400px) {
    #bar { gap: 6px; }
    button { padding: 6px 10px; font-size: 13px; }
    #t { min-width: 52px; font-size: 11px; }
  }
  @media (max-width: 520px) {
    button { padding: 7px 14px; font-size: 14px; white-space: nowrap; }
    h1 { font-size: 17px; }
    .meta { font-size: 13px; }
    #t { min-width: 62px; font-size: 12px; }
  }
  button { font: inherit; padding: 9px 18px; border-radius: 999px; border: 1px solid #1673c4; background: #1673c4; color: #fff; cursor: pointer; }
  button.ghost { background: #fff; color: #1673c4; border-color: #b8d5ee; }
  #seek { flex: 1; min-width: 0; -webkit-appearance: none; appearance: none; height: 26px; background: transparent; cursor: pointer; }
  #seek::-webkit-slider-runnable-track { height: 8px; border-radius: 999px; background: #d8e4ef; }
  #seek::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; margin-top: -5px; border-radius: 50%; background: #1673c4; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
  #seek::-moz-range-track { height: 8px; border-radius: 999px; background: #d8e4ef; }
  #seek::-moz-range-thumb { width: 16px; height: 16px; border-radius: 50%; background: #1673c4; border: 2px solid #fff; }
  #seek:focus { outline: none; }
  .ctrl-hint { color: #8195a8; font-size: 12px; }
  #t { font-size: 13px; color: #5d7285; flex: 0 0 auto; min-width: 80px; text-align: right; font-variant-numeric: tabular-nums; }
</style>
</head>
<body>
<div id="app">
  <h1>{{HEADING}}</h1>
  <p class="meta">{{META}}</p>

  <div id="stage">
    <svg id="svg" viewBox="0 0 1000 700" aria-label="弦图拼装动画">
      <g id="geo"></g>
      <g id="side"></g>
      <g id="subs"></g>
    </svg>
  </div>

  <div id="bar">
    <button id="play">播放</button>
    <button id="stop" class="ghost">停止</button>
    <input id="seek" type="range" min="0" max="25" step="0.1" value="0" aria-label="进度条，可拖动跳转" />
    <span id="t">0.0 / 25.0s</span>
  </div>
</div>

<script>
const NS = "http://www.w3.org/2000/svg";
const geo = document.getElementById("geo");
const side = document.getElementById("side");
const subs = document.getElementById("subs");

const el = (name, attrs = {}) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};
const add = (parent, node) => { parent.appendChild(node); return node; };
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

// ---------- 几何：与卷面同向（A 左上、D 右上、C 右下、B 左下） ----------
const a = {{A}}, b = {{B}}, c = {{C}};
const A = [0, 0], D = [c, 0], C = [c, c], B = [0, c];
const V1 = [(a * a) / c, (a * b) / c];
const rot = ([x, y]) => [c - y, x];
const V2 = rot(V1), V3 = rot(V2), V4 = rot(V3);

const S = 33, OX = 72, OY = 86;
const P = ([x, y]) => [OX + x * S, OY + y * S];
const pts = (arr) => arr.map((p) => P(p).map((n) => n.toFixed(2)).join(",")).join(" ");

const COLORS = ["#8ec5f0", "#f7b7ae", "#a9dfc0", "#fbdc8a"];
const TRI = [
  { v: [A, V1, D], color: COLORS[0] },
  { v: [D, V2, C], color: COLORS[1] },
  { v: [C, V3, B], color: COLORS[2] },
  { v: [B, V4, A], color: COLORS[3] },
];
const FLY = [[-260, -210], [280, -200], [280, 210], [-260, 220]];

const triNodes = TRI.map((t, i) => {
  const g = add(geo, el("g", { opacity: 0 }));
  add(g, el("polygon", {
    points: pts(t.v), fill: t.color, "fill-opacity": 0.6,
    stroke: "#1b2a3a", "stroke-width": 2.4, "stroke-linejoin": "round",
  }));
  return { g, offset: FLY[i] };
});

const frame = add(geo, el("polygon", {
  points: pts([A, D, C, B]), fill: "none", stroke: "#1b2a3a", "stroke-width": 3.4,
  "stroke-linejoin": "round", opacity: 0,
}));

const inner = add(geo, el("polygon", {
  points: pts([V1, V2, V3, V4]), fill: "#c8d3de", "fill-opacity": 0,
  stroke: "#1b2a3a", "stroke-width": 2.4, opacity: 0,
}));

const VERTEX = { A, B, C, D };
const vertexNodes = Object.entries(VERTEX).map(([name, p]) => {
  const [x, y] = P(p);
  const dx = name === "A" || name === "B" ? -24 : 24;
  const dy = name === "A" || name === "D" ? -16 : 32;
  const node = add(geo, el("text", {
    x: x + dx, y: y + dy, "font-size": 24, "font-weight": 700, "text-anchor": "middle",
    fill: "#1b2a3a", opacity: 0,
  }));
  node.textContent = name;
  return node;
});

const labelStyle = { "font-size": 21, "font-weight": 700, fill: "#c2410c", "text-anchor": "middle", opacity: 0 };
const leg8 = add(geo, el("text", { ...labelStyle }));
leg8.textContent = "{{A_LABEL}}";
leg8.setAttribute("text-anchor", "end");
const leg6 = add(geo, el("text", { ...labelStyle }));
leg6.textContent = "{{B_LABEL}}";
leg6.setAttribute("text-anchor", "start");
const side10 = add(geo, el("text", { ...labelStyle }));
side10.textContent = "{{C_LABEL}}";

const innerLeader = add(geo, el("line", { stroke: "#1b2a3a", "stroke-width": 1.6, "stroke-dasharray": "5 5", opacity: 0 }));
const innerText = add(geo, el("text", { "font-size": 19, "font-weight": 700, fill: "#1b2a3a", "text-anchor": "start", opacity: 0 }));
innerText.textContent = "{{INNER_TEXT}}";

// ---------- 右侧公式面板 ----------
const PX = 470;
const panelGroup = add(side, el("g", { opacity: 0 }));
add(panelGroup, el("rect", { x: PX, y: 64, width: 470, height: 246, rx: 20, fill: "#f4f9fe", stroke: "#cfe0ef", "stroke-width": 1.5 }));
const panelTitle = add(panelGroup, el("text", { x: PX + 26, y: 108, "font-size": 19, "font-weight": 700, fill: "#1673c4" }));
const panelFormula = add(panelGroup, el("text", { x: PX + 26, y: 164, "font-size": 27, "font-weight": 700, fill: "#1b2a3a" }));
const panelNote1 = add(panelGroup, el("text", { x: PX + 26, y: 208, "font-size": 18, fill: "#3d556c" }));
const panelNote2 = add(panelGroup, el("text", { x: PX + 26, y: 240, "font-size": 18, fill: "#3d556c" }));
const panelNote3 = add(panelGroup, el("text", { x: PX + 26, y: 272, "font-size": 18, fill: "#3d556c" }));

// 终版答案卡
const answerGroup = add(side, el("g", { opacity: 0 }));
add(answerGroup, el("rect", { x: PX, y: 336, width: 470, height: 190, rx: 20, fill: "#fff7ed", stroke: "#f2c99a", "stroke-width": 1.5 }));
const answerTitle = add(answerGroup, el("text", { x: PX + 26, y: 380, "font-size": 19, "font-weight": 700, fill: "#c2410c" }));
answerTitle.textContent = "答案";
const answerLine1 = add(answerGroup, el("text", { x: PX + 26, y: 424, "font-size": 24, "font-weight": 700, fill: "#1b2a3a" }));
const answerLine2 = add(answerGroup, el("text", { x: PX + 26, y: 462, "font-size": 24, "font-weight": 700, fill: "#1b2a3a" }));
const answerHint = add(answerGroup, el("text", { x: PX + 26, y: 496, "font-size": 16, fill: "#8a6a4a" }));
answerHint.textContent = "{{ANSWER_HINT}}";

// ---------- 字幕 ----------
const subBg = add(subs, el("rect", { x: 24, y: 540, width: 952, height: 118, rx: 20, fill: "#12212f", opacity: 0.94 }));
const subMain = add(subs, el("text", { x: 56, y: 590, "font-size": 26, "font-weight": 700, fill: "#fff" }));
const subHint = add(subs, el("text", { x: 56, y: 628, "font-size": 19, fill: "#b9c9d8" }));

// ---------- 时间轴 ----------
const DURATION = 25;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInOut = (x) => (clamp01(x) < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * clamp01(x) + 2, 3) / 2);
const seg = (t, s, e) => clamp01((t - s) / (e - s));

const STEPS = {{STEPS}};

const SUBTITLES = {{SUBTITLES}};

function currentStep(t) {
  let index = 0;
  STEPS.forEach((step, i) => { if (t >= step.at) index = i; });
  return index;
}

function render(t) {
  // 1) 三角板飞入
  triNodes.forEach((tri, i) => {
    const fly = easeInOut(seg(t, 0.2 + i * 0.28, 2.2 + i * 0.28));
    const [dx, dy] = tri.offset;
    tri.g.setAttribute("transform", \`translate(\${(dx * (1 - fly)).toFixed(1)}, \${(dy * (1 - fly)).toFixed(1)})\`);
    tri.g.setAttribute("opacity", (0.15 + 0.8 * fly).toFixed(3));
  });

  // 2) 外框与顶点
  frame.setAttribute("opacity", easeOut(seg(t, 3.4, 4.6)).toFixed(3));
  vertexNodes.forEach((node, i) => {
    node.setAttribute("opacity", easeOut(seg(t, 3.8 + i * 0.12, 4.4 + i * 0.12)).toFixed(3));
  });

  // 3) 中间小方块
  const hole = easeOut(seg(t, 4.8, 6.2));
  inner.setAttribute("opacity", hole.toFixed(3));
  inner.setAttribute("fill-opacity", (0.7 * hole).toFixed(3));

  // 4) 直角边标注
  const [l6x, l6y] = P([2.1, 2.9]);
  leg8.setAttribute("x", l6x);
  leg8.setAttribute("y", l6y);
  leg8.setAttribute("opacity", easeOut(seg(t, 2.2, 3.0)).toFixed(3));

  const [l8x, l8y] = P([8.4, 2.5]);
  leg6.setAttribute("x", l8x);
  leg6.setAttribute("y", l8y);
  leg6.setAttribute("opacity", easeOut(seg(t, 2.5, 3.3)).toFixed(3));

  // 5) 讲小方块边长时，让小方块闪一下
  const pulse = seg(t, 7.8, 8.2) * (1 - seg(t, 10.2, 10.8));
  inner.setAttribute("fill-opacity", (0.7 * hole + 0.25 * pulse).toFixed(3));
  inner.setAttribute("stroke-width", (2.4 + 2.4 * pulse).toFixed(2));

  // 6) 大正方形边长 10 厘米
  const [sx, sy] = P([5, -0.9]);
  side10.setAttribute("x", sx);
  side10.setAttribute("y", sy);
  side10.setAttribute("opacity", easeOut(seg(t, 19.0, 20.0)).toFixed(3));

  // 7) 公式面板
  const step = currentStep(t);
  const panelIn = easeOut(seg(t, 0.6, 1.4));
  panelGroup.setAttribute("opacity", panelIn.toFixed(3));
  const stepData = STEPS[step];
  setText(panelTitle, stepData.title);
  setText(panelFormula, stepData.formula);
  setText(panelNote1, stepData.note1);
  setText(panelNote2, stepData.note2);
  setText(panelNote3, stepData.note3);

  // 8) 答案卡
  const answerIn = easeOut(seg(t, 23.2, 24.0));
  answerGroup.setAttribute("opacity", answerIn.toFixed(3));
  setText(answerLine1, "{{ANSWER_LINE1}}");
  setText(answerLine2, "{{ANSWER_LINE2}}");

  // 9) 字幕
  const item = SUBTITLES.find(([from, to]) => t >= from && t < to) ?? SUBTITLES[SUBTITLES.length - 1];
  const [from, to, main, hint] = item;
  const fadeIn = easeOut(seg(t, from, from + 0.25));
  const fadeOut = 1 - seg(t, to - 0.2, to);
  subBg.setAttribute("opacity", (0.94 * Math.min(fadeIn, fadeOut)).toFixed(3));
  subMain.setAttribute("opacity", Math.min(fadeIn, fadeOut).toFixed(3));
  subHint.setAttribute("opacity", Math.min(fadeIn, fadeOut).toFixed(3));
  setText(subMain, main);
  setText(subHint, hint);
}

// ---------- 播放控制 ----------
const seek = document.getElementById("seek");
const timeLabel = document.getElementById("t");
const playBtn = document.getElementById("play");
const stopBtn = document.getElementById("stop");

// 0.6 倍速：25 秒的讲解拉长到约 42 秒，给小朋友跟上
const RATE = {{RATE}};
let playing = false, startedAt = 0, elapsed = 0, raf = 0;

function syncSeek() {
  seek.value = String(elapsed.toFixed(1));
  timeLabel.textContent = \`\${elapsed.toFixed(1)} / \${DURATION.toFixed(1)}s\`;
}

function loop(now) {
  if (!playing) return;
  elapsed = Math.min(DURATION, ((now - startedAt) / 1000) * RATE);
  render(elapsed);
  syncSeek();
  if (elapsed >= DURATION) {
    playing = false;
    playBtn.textContent = "播放";
    return;
  }
  raf = requestAnimationFrame(loop);
}

function play() {
  if (elapsed >= DURATION) elapsed = 0;
  playing = true;
  playBtn.textContent = "暂停";
  startedAt = performance.now() - (elapsed / RATE) * 1000;
  raf = requestAnimationFrame(loop);
}

function pause() {
  playing = false;
  playBtn.textContent = "播放";
  cancelAnimationFrame(raf);
}

// 拖动进度条：松手前后都从新位置继续
seek.addEventListener("input", () => {
  elapsed = Number(seek.value);
  render(elapsed);
  syncSeek();
  if (playing) {
    cancelAnimationFrame(raf);
    startedAt = performance.now() - (elapsed / RATE) * 1000;
    raf = requestAnimationFrame(loop);
  }
});

playBtn.onclick = () => (playing ? pause() : play());
stopBtn.onclick = () => {
  pause();
  elapsed = 0;
  render(0);
  syncSeek();
};
// 空格键播放/暂停
window.addEventListener("keydown", (event) => {
  if (event.code === "Space") {
    event.preventDefault();
    playing ? pause() : play();
  }
});

// 嵌在答案页里时，标题和题干外层已经显示过，不再重复一遍
if (new URLSearchParams(location.search).get("embed") === "1") {
  const heading = document.querySelector("h1");
  if (heading) heading.remove();
  const meta = document.querySelector(".meta");
  if (meta) meta.remove();
}

render(0);
syncSeek();
setTimeout(play, 500);

// 把实际内容高度告诉父页面，iframe 按这个高度撑开，避免控制条被裁
function reportHeight() {
  try {
    const app = document.getElementById("app");
    const height = Math.ceil((app ? app.getBoundingClientRect().height : 0) + 12);
    parent.postMessage({ type: "wrongmath-anim-height", height }, "*");
  } catch (error) {
    // 单独打开时不发也没关系
  }
}
reportHeight();
setInterval(reportHeight, 800);
window.addEventListener("resize", reportHeight);
</script>
</body>
</html>
`;

const UNIT_TEXT: Record<string, string> = { cm: "厘米", m: "米", dm: "分米", mm: "毫米" };

function unitText(unit: string): string {
  return UNIT_TEXT[unit] ?? unit;
}

/** 把数字写成「整数优先、必要时一位小数」 */
function num(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function renderChordAnimation(input: ChordAnimationInput): string {
  if (!Number.isFinite(input.legA) || !Number.isFinite(input.legB) || input.legA <= 0 || input.legB <= 0) {
    throw new Error(`直角边必须是正数（收到 ${input.legA}/${input.legB}）`);
  }
  const long = Math.max(input.legA, input.legB);
  const short = Math.min(input.legA, input.legB);
  const squareArea = long * long + short * short;
  const side = Math.sqrt(squareArea);
  if (!Number.isInteger(side)) {
    throw new Error(`直角边 ${long}/${short} 拼不出整边长，跳过弦图动画`);
  }

  const innerSide = long - short;
  const innerArea = innerSide * innerSide;
  const triangleArea = (long * short) / 2;
  const fourTriangles = triangleArea * 4;
  const perimeter = side * 4;
  const unit = escapeHtml(unitText(input.unit ?? "cm"));
  const unit2 = `${unit}²`;

  const steps = [
    {
      at: 0.2,
      title: "读题",
      formula: "四个一样的直角三角形",
      note1: `直角边 ${short} 和 ${long} ${unit}`,
      note2: "+ 一个小正方形",
      note3: "",
    },
    {
      at: 7.6,
      title: "先找小方块的边",
      formula: `${long} − ${short} = ${innerSide}（${unit}）`,
      note1: "两条直角边差多少，",
      note2: "小方块的边就是多少",
      note3: "",
    },
    {
      at: 11.8,
      title: "正方形面积公式",
      formula: "面积 = 边长 × 边长",
      note1: `${innerSide} × ${innerSide} = ${innerArea}`,
      note2: `小正方形面积是 ${innerArea} ${unit2}`,
      note3: "",
    },
    {
      at: 15.6,
      title: "三角形面积公式",
      formula: "面积 = 底 × 高 ÷ 2",
      note1: `${short} × ${long} ÷ 2 = ${num(triangleArea)}`,
      note2: `四个一共 ${num(triangleArea)} × 4 = ${fourTriangles}`,
      note3: "",
    },
    {
      at: 18.6,
      title: "大正方形有多大",
      formula: `${fourTriangles} + ${innerArea} = ${squareArea}`,
      note1: `${side} × ${side} = ${squareArea}`,
      note2: `所以大正方形的边是 ${side} ${unit}`,
      note3: "",
    },
    {
      at: 21.2,
      title: "正方形周长公式",
      formula: "周长 = 边长 × 4",
      note1: `${side} × 4 = ${perimeter}（${unit}）`,
      note2: "四条边一样长",
      note3: "",
    },
  ];

  const subtitles: Array<[number, number, string, string]> = [
    [0, 3.6, "我们先看这四个三角形", `它们长得一模一样，直角边是 ${short} 和 ${long}`],
    [3.6, 7.6, "把四个三角形围一圈", "拼成一个正方形 ABCD，中间空出一个小方块"],
    [7.6, 11.8, "小方块的边是多长？", `${long} − ${short} = ${innerSide} ${unit}（两条直角边相差多少）`],
    [11.8, 15.6, "算小正方形的面积", `正方形面积 = 边长 × 边长 → ${innerSide} × ${innerSide} = ${innerArea}`],
    [15.6, 18.6, "再算四个三角形一共多大", `每个 ${short} × ${long} ÷ 2 = ${num(triangleArea)}，四个就是 ${fourTriangles}`],
    [18.6, 21.2, "合起来是大正方形的面积", `${fourTriangles} + ${innerArea} = ${squareArea}，也就是 ${side} × ${side}，边长 ${side}`],
    [21.2, 23.6, "最后算周长", `周长 = 边长 × 4 → ${side} × 4 = ${perimeter}`],
    [23.6, 25, "做完啦", `面积 ${innerArea} ${unit2}，周长 ${perimeter} ${unit}`],
  ];

  // 标题/题干来自试卷解析结果，插入 HTML 前必须转义（view 路由是同源 text/html）
  const heading = escapeHtml(input.heading);
  const meta = escapeHtml(input.meta);

  return TEMPLATE.replaceAll("{{TITLE}}", heading)
    .replaceAll("{{HEADING}}", heading)
    .replaceAll("{{META}}", meta)
    .replaceAll("{{A}}", String(long))
    .replaceAll("{{B}}", String(short))
    .replaceAll("{{C}}", String(side))
    .replaceAll("{{A_LABEL}}", `${long} ${unit}`)
    .replaceAll("{{B_LABEL}}", `${short} ${unit}`)
    .replaceAll("{{C_LABEL}}", `${side} ${unit}`)
    .replaceAll("{{INNER_TEXT}}", `小正方形边长 ${long} − ${short} = ${innerSide} ${unit}`)
    .replaceAll("{{ANSWER_HINT}}", "周长别忘乘 4，容易漏！")
    .replaceAll("{{STEPS}}", JSON.stringify(steps))
    .replaceAll("{{SUBTITLES}}", JSON.stringify(subtitles))
    .replaceAll("{{ANSWER_LINE1}}", `小正方形面积：${innerArea} ${unit2}`)
    .replaceAll("{{ANSWER_LINE2}}", `正方形 ABCD 周长：${perimeter} ${unit}`)
    .replaceAll("{{RATE}}", String(input.rate ?? 0.6));
}

"use client";

import { useEffect, useState } from "react";

/**
 * 长操作已等秒数。
 *
 * 家长在手机上等一会儿就会怀疑卡住，10 秒后把秒数显示出来，比转圈动画更能让人安心。
 * `running` 变 false 自动清零，重试用同一个按钮时不会带着旧秒数。
 */
export function useElapsed(running: boolean): number {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!running) {
      setSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);

  return seconds;
}

/** 超过 10 秒才显示「已等 N 秒」，10 秒以内不加噪音 */
export function elapsedHint(seconds: number): string {
  return seconds >= 10 ? `（已等 ${seconds} 秒）` : "";
}

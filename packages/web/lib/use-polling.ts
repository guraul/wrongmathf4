"use client";

import { useCallback, useEffect, useRef } from "react";

import { createPollRunner, type PollRunner } from "./polling";

export interface PollingOptions {
  /** 存在 queued/processing 时为 true；false 只做首次/手动取数，不挂定时器 */
  active: boolean;
  /** 学科或批次 id；变化时作废旧请求并立即重拉 */
  identity: string;
  /** 轮询间隔，默认 3 秒 */
  intervalMs?: number;
}

export type PollingLoad = (isCurrent: () => boolean) => Promise<void>;

/**
 * 按需轮询：
 * - `active=false` 时不建定时器，完成/失败后自然停下；
 * - 页面重新可见时补一次（仅活动期间）；
 * - 同一时刻只保留一个请求，身份切换/手动 refresh 会作废旧响应。
 *
 * 返回的 refresh 是强制刷新，用于上传成功、页面重新可见和手动动作之后。
 */
export function usePolling(load: PollingLoad, { active, identity, intervalMs = 3000 }: PollingOptions) {
  const loadRef = useRef(load);
  loadRef.current = load;

  const runnerRef = useRef<PollRunner | null>(null);
  if (runnerRef.current === null) {
    runnerRef.current = createPollRunner((isCurrent) => loadRef.current(isCurrent));
  }

  const run = useCallback((force = false): Promise<void> => {
    return runnerRef.current!.run(force);
  }, []);

  // 身份变化：旧请求作废，立即重拉一次（切换学科/批次）
  useEffect(() => {
    runnerRef.current!.invalidate();
    void run(true);
  }, [identity, run]);

  // 只有还有活动批次时才轮询；页面重新可见时补一次
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      void run();
    }, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, intervalMs, run]);

  const refresh = useCallback((): Promise<void> => run(true), [run]);
  return refresh;
}

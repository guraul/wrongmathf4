"use client";

import { useCallback, useEffect, useRef } from "react";

import { createPollMachine, type PollMachine, type PollOutcome } from "./polling";

export interface PollingOptions {
  /** 存在 queued/processing 时为 true；false 时稳定后不再挂定时器 */
  active: boolean;
  /** 学科或批次 id；变化时作废旧请求并立即重拉 */
  identity: string;
  /** 有活动批次时的正常轮询间隔，默认 3 秒 */
  intervalMs?: number;
  /** 首拉失败/待确认时的慢速重试间隔，默认 10 秒 */
  retryMs?: number;
}

export type PollingLoad = (isCurrent: () => boolean) => Promise<PollOutcome>;

/**
 * 按需轮询：
 * - `active=false` 且已成功加载过时停表；完成/失败后自然停下；
 * - 首拉失败、最近一次失败或上传/手动动作待确认时，按更慢的节奏受控重试；
 * - 页面重新可见时补一次（仅活动期间）；
 * - 同一时刻只保留一个请求，身份切换/卸载/手动 refresh 会作废旧响应。
 *
 * 返回的 refresh 用于上传成功、手动动作之后：它会把结果标记为「待确认」，
 * 即使这次请求失败，也会继续慢速重试直到成功拿到新状态。
 */
export function usePolling(
  load: PollingLoad,
  { active, identity, intervalMs = 3000, retryMs = 10000 }: PollingOptions,
) {
  const loadRef = useRef(load);
  loadRef.current = load;
  const activeRef = useRef(active);
  activeRef.current = active;
  const machineRef = useRef<PollMachine | null>(null);

  // 身份变化：作废旧请求，换一台新状态机重新开始
  useEffect(() => {
    const machine = createPollMachine({
      load: (isCurrent) => loadRef.current(isCurrent),
      intervalMs,
      retryMs,
    });
    machineRef.current = machine;
    machine.setActive(activeRef.current);
    machine.start();

    const onVisible = () => {
      // 保持原有节奏：只有还有活动批次时才在重新可见时补一次；
      // 未稳定/待确认的情况交给状态机自己的慢速重试。
      if (activeRef.current && document.visibilityState === "visible") void machine.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      machine.stop();
      if (machineRef.current === machine) machineRef.current = null;
    };
  }, [identity, intervalMs, retryMs]);

  // 活动批次出现/消失时重排下一次；完成/失败由状态机自己停
  useEffect(() => {
    machineRef.current?.setActive(active);
  }, [active]);

  return useCallback((): Promise<void> => {
    return machineRef.current?.refresh({ pending: true }) ?? Promise.resolve();
  }, []);
}

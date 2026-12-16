import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getJob, runToolJob } from "../lib/api";
import type { ToolJob } from "../types";

/**
 * 通用异步工具任务 Hook。
 * 负责启动 Tauri 后台任务并实时监听 `mtototools://job-updated` 进度与日志事件。
 */
export function useToolJob<TResult = unknown>(toolName: string) {
  const [job, setJob] = useState<ToolJob<TResult> | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;

    listen<ToolJob<TResult>>("mtototools://job-updated", (event) => {
      const updated = event.payload;
      if (activeJobId && updated.id === activeJobId) {
        setJob(updated);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) {
        unlisten();
      }
    };
  }, [activeJobId]);

  const startJob = useCallback(
    async (payload: Record<string, unknown>) => {
      setSubmitting(true);
      setSubmitError(null);
      try {
        const response = await runToolJob(toolName, payload);
        setActiveJobId(response.jobId);
        // 启动后拉取一次快照，防止极快任务在事件监听绑定前已完成
        const snapshot = await getJob<TResult>(response.jobId);
        setJob(snapshot);
        return response.jobId;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setSubmitError(message);
        return null;
      } finally {
        setSubmitting(false);
      }
    },
    [toolName]
  );

  const resetJob = useCallback(() => {
    setJob(null);
    setActiveJobId(null);
    setSubmitError(null);
  }, []);

  const isRunning = submitting || job?.status === "running";

  return {
    job,
    isRunning,
    submitError,
    startJob,
    resetJob
  };
}

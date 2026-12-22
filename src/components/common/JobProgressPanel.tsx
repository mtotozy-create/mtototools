import { useI18n } from "../../i18n";
import type { ToolJob } from "../../types";

interface JobProgressPanelProps {
  job: ToolJob | null;
  submitError: string | null;
}

/**
 * 通用异步任务进度与日志流展示面板
 */
export function JobProgressPanel({ job, submitError }: JobProgressPanelProps) {
  const { dict } = useI18n();

  if (!job && !submitError) {
    return null;
  }

  return (
    <section className="card job-panel">
      <div className="job-header">
        <div className="job-title">
          {submitError
            ? dict.job.submitFailed
            : job?.status === "running"
              ? dict.job.running
              : job?.status === "succeeded"
                ? dict.job.succeeded
                : dict.job.failed}
        </div>
        {job && <span className="job-percent">{job.progress}%</span>}
      </div>

      {job && (
        <div className="progress-track">
          <div
            className={`progress-fill ${job.status}`}
            style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }}
          />
        </div>
      )}

      {submitError && <div className="alert error">{submitError}</div>}
      {job?.error && <div className="alert error">{job.error}</div>}
      {job && !job.error && <div className="job-message">{job.message}</div>}

      {job && job.logs.length > 0 && (
        <div className="job-logs">
          {job.logs.slice(-8).map((log, idx) => (
            <div key={`${log.timestamp}-${idx}`} className={`job-log-line ${log.level}`}>
              {log.message}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

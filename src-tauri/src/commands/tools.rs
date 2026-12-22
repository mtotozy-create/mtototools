use chrono::Utc;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

use crate::models::{JobLog, JobStatus, RunToolJobResponse, ToolJob, WorkerEvent};
use crate::python_bridge::run_worker;
use crate::state::AppState;

/// 同步类工具命令白名单（快速查询、预览、元信息读取）
fn validate_sync_command(command: &str) -> Result<&'static str, String> {
    match command {
        "audio_probe_and_waveform" => Ok("audio_probe_and_waveform"),
        "batch_rename_scan_dir" => Ok("batch_rename_scan_dir"),
        "batch_rename_preview" => Ok("batch_rename_preview"),
        "batch_rename_history" => Ok("batch_rename_history"),
        "batch_rename_undo" => Ok("batch_rename_undo"),
        _ => Err(format!("Unsupported sync command: {command}")),
    }
}

/// 异步长任务命令白名单（需要进度流与日志推送）
fn validate_job_command(tool: &str) -> Result<&'static str, String> {
    match tool {
        "audio_split" => Ok("audio_split"),
        "batch_rename_apply" => Ok("batch_rename_apply"),
        _ => Err(format!("Unsupported async tool job: {tool}")),
    }
}

fn apply_worker_event(job: &mut ToolJob, event: &WorkerEvent) {
    match event.event_type.as_str() {
        "progress" => {
            if let Some(percent) = event.percent {
                job.progress = percent.min(100);
            }
            if let Some(message) = &event.message {
                job.message = message.clone();
            }
        }
        "log" => {
            let level = event
                .level
                .clone()
                .unwrap_or_else(|| "info".to_string());
            let message = event.message.clone().unwrap_or_default();
            if !message.is_empty() {
                job.logs.push(JobLog {
                    level,
                    message,
                    timestamp: Utc::now(),
                });
            }
        }
        "result" => {
            if event.ok == Some(true) {
                job.result = event.result.clone();
            } else if let Some(error) = &event.error {
                job.error = Some(error.clone());
            }
        }
        _ => {}
    }
}

#[tauri::command]
pub fn invoke_tool_sync(command: String, payload: Value) -> Result<Value, String> {
    let valid_cmd = validate_sync_command(&command)?;
    run_worker(valid_cmd, payload, |_| {})
}

#[tauri::command]
pub fn run_tool_job(
    app: AppHandle,
    state: State<'_, AppState>,
    tool: String,
    payload: Value,
) -> Result<RunToolJobResponse, String> {
    let valid_cmd = validate_job_command(&tool)?;
    let job_id = Uuid::new_v4().to_string();

    {
        let mut jobs = state
            .jobs
            .lock()
            .map_err(|_| "Failed to lock job state".to_string())?;
        jobs.insert(job_id.clone(), ToolJob::new(job_id.clone(), tool.clone()));
    }

    let state_clone = state.inner().clone();
    let app_clone = app.clone();
    let job_id_for_thread = job_id.clone();

    std::thread::spawn(move || {
        let result = run_worker(valid_cmd, payload, |event| {
            if let Ok(mut jobs) = state_clone.jobs.lock() {
                if let Some(job) = jobs.get_mut(&job_id_for_thread) {
                    apply_worker_event(job, &event);
                    let _ = app_clone.emit("mtototools://job-updated", job.clone());
                }
            }
        });

        if let Ok(mut jobs) = state_clone.jobs.lock() {
            if let Some(job) = jobs.get_mut(&job_id_for_thread) {
                job.finished_at = Some(Utc::now());
                match result {
                    Ok(value) => {
                        job.status = JobStatus::Succeeded;
                        job.progress = 100;
                        job.message = "Completed".to_string();
                        job.result = Some(value);
                    }
                    Err(error) => {
                        job.status = JobStatus::Failed;
                        job.error = Some(error.clone());
                        job.message = error;
                    }
                }
                let _ = app_clone.emit("mtototools://job-updated", job.clone());
            }
        }
    });

    Ok(RunToolJobResponse { job_id })
}

#[tauri::command]
pub fn get_job(state: State<'_, AppState>, job_id: String) -> Result<ToolJob, String> {
    let jobs = state
        .jobs
        .lock()
        .map_err(|_| "Failed to lock job state".to_string())?;
    jobs.get(&job_id)
        .cloned()
        .ok_or_else(|| format!("Job not found: {job_id}"))
}

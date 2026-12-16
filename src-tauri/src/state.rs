use std::collections::HashMap;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex};

use crate::models::ToolJob;

#[derive(Clone, Default)]
pub struct AppState {
    pub jobs: Arc<Mutex<HashMap<String, ToolJob>>>,
    /// 文件查找请求递增序号，用于取消被新输入覆盖的旧搜索任务
    pub finder_search_seq: Arc<AtomicU64>,
    /// 当前正在运行的 Spotlight 子进程 PID，新搜索到来时主动终止
    pub finder_active_pid: Arc<Mutex<Option<u32>>>,
}

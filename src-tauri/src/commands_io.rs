use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::show::model::{ShowProject, MAX_SHOW_JSON_BYTES};

pub fn default_dialog_dir() -> PathBuf {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".to_string());
    let downloads = PathBuf::from(&home).join("Downloads");
    if downloads.is_dir() {
        downloads
    } else {
        PathBuf::from(home)
    }
}

pub fn pick_or_resolve_open_path(explicit: Option<String>) -> Option<PathBuf> {
    if let Some(raw) = explicit.filter(|s| !s.trim().is_empty()) {
        return Some(PathBuf::from(raw));
    }
    rfd::FileDialog::new()
        .set_title("Mở tệp Kịch bản LEDStage (*.json)")
        .set_directory(default_dialog_dir())
        .add_filter("LEDStage Show (*.json)", &["json"])
        .pick_file()
}

pub fn pick_or_resolve_save_path(explicit: Option<String>, default_name: &str) -> Option<PathBuf> {
    if let Some(raw) = explicit.filter(|s| !s.trim().is_empty()) {
        return Some(PathBuf::from(raw));
    }
    rfd::FileDialog::new()
        .set_title("Lưu tệp Kịch bản LEDStage")
        .set_directory(default_dialog_dir())
        .set_file_name(default_name)
        .add_filter("LEDStage Show (*.json)", &["json"])
        .save_file()
}

pub fn pick_or_resolve_bundle_dir(explicit: Option<String>) -> Option<PathBuf> {
    if let Some(raw) = explicit.filter(|s| !s.trim().is_empty()) {
        return Some(PathBuf::from(raw));
    }
    rfd::FileDialog::new()
        .set_title("Chọn thư mục Đóng gói Kịch bản Show (./media/)")
        .set_directory(default_dialog_dir())
        .pick_folder()
}

pub fn read_bounded_show_file(path: &Path) -> Result<ShowProject, String> {
    let meta = fs::metadata(path)
        .map_err(|e| format!("Không thể truy cập tệp '{}': {e}", path.display()))?;
    if meta.len() > MAX_SHOW_JSON_BYTES as u64 {
        return Err("Tệp kịch bản vượt giới hạn tối đa 1MB".to_string());
    }

    let file = File::open(path)
        .map_err(|e| format!("Không thể mở tệp '{}': {e}", path.display()))?;
    let mut raw = String::new();
    file.take((MAX_SHOW_JSON_BYTES + 1) as u64)
        .read_to_string(&mut raw)
        .map_err(|e| format!("Lỗi đọc nội dung JSON: {e}"))?;
    if raw.len() > MAX_SHOW_JSON_BYTES {
        return Err("Nội dung kịch bản vượt giới hạn tối đa 1MB".to_string());
    }

    let parsed: ShowProject = serde_json::from_str(&raw)
        .map_err(|e| format!("Định dạng JSON kịch bản không hợp lệ: {e}"))?;
    parsed.validate()?;
    Ok(parsed)
}

pub fn write_show_file(path: &Path, project: &ShowProject) -> Result<String, String> {
    project.validate()?;
    let serialized = serde_json::to_string_pretty(project)
        .map_err(|e| format!("Không thể tuần tự hóa kịch bản: {e}"))?;
    if serialized.len() > MAX_SHOW_JSON_BYTES {
        return Err("Kích thước kịch bản vượt giới hạn tối đa 1MB".to_string());
    }
    fs::write(path, serialized)
        .map_err(|e| format!("Không thể ghi tệp '{}': {e}", path.display()))?;
    Ok(path.to_string_lossy().to_string())
}

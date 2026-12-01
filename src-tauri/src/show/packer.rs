use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::show::model::{CueSource, ShowProject};

const STREAM_BUFFER_BYTES: usize = 65_536;
const MAX_SINGLE_MEDIA_BYTES: u64 = 4 * 1024 * 1024 * 1024; // 4 GiB stage video guard
const ALLOWED_MEDIA_EXTENSIONS: &[&str] = &[
    "mp4", "mov", "mkv", "webm", "avi", "m4v", "png", "jpg", "jpeg", "webp",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackShowSummary {
    pub bundle_dir: String,
    pub show_file_path: String,
    pub copied_files_count: usize,
    pub deduplicated_references_count: usize,
    pub total_bytes_copied: u64,
}

pub fn validate_no_path_traversal(raw_path: &str) -> Result<(), String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("Đường dẫn tệp media không được để trống".to_string());
    }
    if trimmed.contains('\0') {
        return Err("Đường dẫn tệp media chứa ký tự không hợp lệ".to_string());
    }
    if trimmed.starts_with("\\\\?\\") || trimmed.starts_with("\\\\.\\") {
        return Err("Từ chối đường dẫn thiết bị hệ thống không an toàn".to_string());
    }

    let normalized = trimmed.replace('\\', "/");
    for segment in normalized.split('/') {
        if segment == ".." {
            return Err(format!(
                "Từ chối đường dẫn chứa '..' (Path Traversal): {raw_path}"
            ));
        }
    }

    for component in Path::new(trimmed).components() {
        if matches!(component, Component::ParentDir) {
            return Err(format!(
                "Từ chối đường dẫn vượt cấp thư mục cha: {raw_path}"
            ));
        }
    }
    Ok(())
}

fn resolve_safe_media_file(raw_path: &str, base_dir: Option<&Path>) -> Result<PathBuf, String> {
    validate_no_path_traversal(raw_path)?;

    let input_path = Path::new(raw_path.trim());
    let candidate = if input_path.is_absolute() {
        input_path.to_path_buf()
    } else if let Some(base) = base_dir {
        base.join(input_path)
    } else {
        return Err(format!(
            "Không thể xác định thư mục gốc cho đường dẫn tương đối: {raw_path}"
        ));
    };

    let symlink_meta = fs::symlink_metadata(&candidate)
        .map_err(|e| format!("Không tìm thấy tệp media '{}': {}", candidate.display(), e))?;
    if symlink_meta.file_type().is_symlink() {
        return Err(format!(
            "Từ chối tệp liên kết tượng trưng (symlink) khi đóng gói: {}",
            candidate.display()
        ));
    }
    if !symlink_meta.is_file() {
        return Err(format!(
            "Đường dẫn media không phải là tệp hợp lệ: {}",
            candidate.display()
        ));
    }
    if symlink_meta.len() > MAX_SINGLE_MEDIA_BYTES {
        return Err(format!(
            "Kích thước tệp vượt giới hạn an toàn 4GB: {}",
            candidate.display()
        ));
    }

    let ext = candidate
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .ok_or_else(|| format!("Tệp media thiếu phần mở rộng: {}", candidate.display()))?;

    if !ALLOWED_MEDIA_EXTENSIONS.contains(&ext.as_str()) {
        return Err(format!("Định dạng tệp '.{ext}' không nằm trong danh sách cho phép"));
    }

    let canonical_file = fs::canonicalize(&candidate)
        .map_err(|e| format!("Không thể chuẩn hóa đường dẫn '{}': {}", candidate.display(), e))?;

    if !input_path.is_absolute() {
        if let Some(base) = base_dir {
            let canonical_base = fs::canonicalize(base)
                .map_err(|e| format!("Thư mục gốc không hợp lệ: {e}"))?;
            if !canonical_file.starts_with(&canonical_base) {
                return Err(format!(
                    "Phát hiện truy cập vượt ngoài thư mục gốc: {}",
                    raw_path
                ));
            }
        }
    }

    Ok(canonical_file)
}

fn hash_file_stream(path: &Path) -> Result<(String, u64), String> {
    let mut file =
        File::open(path).map_err(|e| format!("Không thể mở tệp '{}': {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; STREAM_BUFFER_BYTES];
    let mut total_bytes: u64 = 0;

    loop {
        let read_count = file
            .read(&mut buffer)
            .map_err(|e| format!("Lỗi đọc tệp '{}': {e}", path.display()))?;
        if read_count == 0 {
            break;
        }
        total_bytes += read_count as u64;
        if total_bytes > MAX_SINGLE_MEDIA_BYTES {
            return Err("Tệp vượt quá dung lượng tối đa khi đọc luồng".to_string());
        }
        hasher.update(&buffer[..read_count]);
    }

    let digest = hasher.finalize();
    let hex_digest: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    Ok((hex_digest, total_bytes))
}

fn sanitize_stem(stem: &str) -> String {
    let cleaned: String = stem
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('_');
    if trimmed.is_empty() {
        "asset".to_string()
    } else {
        trimmed.chars().take(48).collect()
    }
}

fn copy_stream_bounded(src: &Path, dst: &Path) -> Result<u64, String> {
    let mut reader =
        File::open(src).map_err(|e| format!("Không mở được nguồn '{}': {e}", src.display()))?;
    let mut writer =
        File::create(dst).map_err(|e| format!("Không tạo được đích '{}': {e}", dst.display()))?;
    let mut buffer = vec![0_u8; STREAM_BUFFER_BYTES];
    let mut copied: u64 = 0;

    loop {
        let count = reader
            .read(&mut buffer)
            .map_err(|e| format!("Lỗi đọc dữ liệu đóng gói: {e}"))?;
        if count == 0 {
            break;
        }
        writer
            .write_all(&buffer[..count])
            .map_err(|e| format!("Lỗi ghi dữ liệu đóng gói: {e}"))?;
        copied += count as u64;
    }
    writer
        .flush()
        .map_err(|e| format!("Lỗi đồng bộ đĩa khi đóng gói: {e}"))?;
    Ok(copied)
}

struct BundleDeduplicator {
    media_dir: PathBuf,
    hash_to_rel_path: HashMap<String, String>,
    copied_files_count: usize,
    deduplicated_references_count: usize,
    total_bytes_copied: u64,
}

impl BundleDeduplicator {
    fn pack_one(&mut self, raw_path: &str, source_base_dir: Option<&Path>) -> Result<String, String> {
        let resolved = resolve_safe_media_file(raw_path, source_base_dir)?;
        let (digest, _len) = hash_file_stream(&resolved)?;

        if let Some(existing_rel) = self.hash_to_rel_path.get(&digest) {
            self.deduplicated_references_count += 1;
            return Ok(existing_rel.clone());
        }

        let stem = resolved
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("media");
        let ext = resolved
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("bin")
            .to_ascii_lowercase();
        let short_hash = &digest[..8];
        let dest_filename = format!("{}_{}.{}", sanitize_stem(stem), short_hash, ext);
        let dest_path = self.media_dir.join(&dest_filename);

        if resolved != dest_path {
            let written = copy_stream_bounded(&resolved, &dest_path)?;
            self.total_bytes_copied += written;
        }
        self.copied_files_count += 1;

        let rel_path = format!("./media/{dest_filename}");
        self.hash_to_rel_path.insert(digest, rel_path.clone());
        Ok(rel_path)
    }

    fn rewrite_source(
        &mut self,
        source: &mut CueSource,
        source_base_dir: Option<&Path>,
    ) -> Result<(), String> {
        match source {
            CueSource::Video { path, .. } | CueSource::Image { path, .. } => {
                let rewritten = self.pack_one(path, source_base_dir)?;
                *path = rewritten;
            }
            CueSource::Color { .. }
            | CueSource::CaptureCard { .. }
            | CueSource::Screen { .. }
            | CueSource::Ndi { .. }
            | CueSource::Web { .. } => {}
        }
        Ok(())
    }
}

pub fn pack_show_to_directory(
    project: &ShowProject,
    bundle_dir: &Path,
    source_base_dir: Option<&Path>,
) -> Result<(ShowProject, PackShowSummary), String> {
    project.validate()?;

    if bundle_dir.as_os_str().is_empty() {
        return Err("Thư mục đích đóng gói không hợp lệ".to_string());
    }
    let media_dir = bundle_dir.join("media");
    fs::create_dir_all(&media_dir)
        .map_err(|e| format!("Không thể tạo thư mục media '{}': {e}", media_dir.display()))?;

    let mut packed_project = project.clone();
    let mut deduplicator = BundleDeduplicator {
        media_dir,
        hash_to_rel_path: HashMap::new(),
        copied_files_count: 0,
        deduplicated_references_count: 0,
        total_bytes_copied: 0,
    };

    for cue in &mut packed_project.cues {
        deduplicator.rewrite_source(&mut cue.source, source_base_dir)?;
    }

    for trigger in &mut packed_project.quick_triggers {
        if let Some(ref mut src) = trigger.source {
            deduplicator.rewrite_source(src, source_base_dir)?;
        }
    }

    let show_file_path = bundle_dir.join("show.ledstage.json");
    let serialized = serde_json::to_string_pretty(&packed_project)
        .map_err(|e| format!("Lỗi tuần tự hóa JSON Show: {e}"))?;
    fs::write(&show_file_path, serialized)
        .map_err(|e| format!("Không thể ghi '{}': {e}", show_file_path.display()))?;

    let summary = PackShowSummary {
        bundle_dir: bundle_dir.to_string_lossy().to_string(),
        show_file_path: show_file_path.to_string_lossy().to_string(),
        copied_files_count: deduplicator.copied_files_count,
        deduplicated_references_count: deduplicator.deduplicated_references_count,
        total_bytes_copied: deduplicator.total_bytes_copied,
    };

    Ok((packed_project, summary))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::show::model::{CueItem, FitMode, LoopMode, PlayMusicBinding, StageColor, TransitionSpec};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_test_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("ledstage_packer_{tag}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp test dir");
        dir
    }

    #[test]
    fn rejects_parent_directory_path_traversal_variants() {
        assert!(validate_no_path_traversal("../secret.png").is_err());
        assert!(validate_no_path_traversal("media/../../etc/passwd").is_err());
        assert!(validate_no_path_traversal("..\\..\\Windows\\win.ini").is_err());
        assert!(validate_no_path_traversal("\\\\?\\C:\\secret.png").is_err());
        assert!(validate_no_path_traversal("./media/opening.mp4").is_ok());
    }

    #[test]
    fn packs_and_deduplicates_media_rewriting_relative_paths() {
        let root = make_temp_test_dir("dedup");
        let src_dir = root.join("source");
        let out_dir = root.join("bundle");
        fs::create_dir_all(&src_dir).expect("create src dir");

        let img_a = src_dir.join("backdrop_a.png");
        let img_dup = src_dir.join("backdrop_copy.png");
        let payload = b"\x89PNG\r\n\x1a\nsynthetic_stage_png_bytes";
        fs::write(&img_a, payload).expect("write img_a");
        fs::write(&img_dup, payload).expect("write img_dup");

        let mut show = ShowProject::default();
        show.cues = vec![
            CueItem {
                id: "c1".to_string(),
                title: "Cảnh 1".to_string(),
                keymap: "F1".to_string(),
                linked_audio_slot_id: None,
                linked_audio_label: None,
                notes: String::new(),
                color: StageColor::Blue,
                source: CueSource::Image {
                    path: "backdrop_a.png".to_string(),
                    duration_ms: None,
                    object_url: None,
                },
                fit_mode: FitMode::Cover,
                loop_mode: LoopMode::Once,
                in_point_ms: 0,
                out_point_ms: None,
                transition: TransitionSpec::default(),
                volume: 1.0,
                muted: true,
                fade_audio: false,
                overlay: None,
                play_music: PlayMusicBinding::default(),
            },
            CueItem {
                id: "c2".to_string(),
                title: "Cảnh 2 trùng nội dung".to_string(),
                keymap: "F2".to_string(),
                linked_audio_slot_id: None,
                linked_audio_label: None,
                notes: String::new(),
                color: StageColor::Emerald,
                source: CueSource::Image {
                    path: "backdrop_copy.png".to_string(),
                    duration_ms: None,
                    object_url: None,
                },
                fit_mode: FitMode::Cover,
                loop_mode: LoopMode::Once,
                in_point_ms: 0,
                out_point_ms: None,
                transition: TransitionSpec::default(),
                volume: 1.0,
                muted: true,
                fade_audio: false,
                overlay: None,
                play_music: PlayMusicBinding::default(),
            },
        ];

        let (packed, summary) =
            pack_show_to_directory(&show, &out_dir, Some(&src_dir)).expect("pack show");

        assert_eq!(summary.copied_files_count, 1);
        assert_eq!(summary.deduplicated_references_count, 1);
        assert!(Path::new(&summary.show_file_path).exists());

        let path_1 = match &packed.cues[0].source {
            CueSource::Image { path, .. } => path.clone(),
            _ => panic!("expected image source"),
        };
        let path_2 = match &packed.cues[1].source {
            CueSource::Image { path, .. } => path.clone(),
            _ => panic!("expected image source"),
        };
        assert_eq!(path_1, path_2);
        assert!(path_1.starts_with("./media/"));

        let _ = fs::remove_dir_all(&root);
    }
}

use crate::show::model::{
    CueItem, CueSource, FitMode, LoopMode, OutputConfig, OutputMode, OverlaySpec, PlayMusicAction,
    PlayMusicBinding, QuickTriggerItem, QuickTriggerKind, ShowProject, StageColor, TransitionKind,
    TransitionSpec, MAX_CUES_PER_SHOW, MAX_CUSTOM_DIMENSION_PX,
};

pub fn default_quick_triggers() -> Vec<QuickTriggerItem> {
    vec![QuickTriggerItem {
        id: "freeze".to_string(),
        label: "Đóng băng".to_string(),
        kind: QuickTriggerKind::Freeze,
        active: false,
        color: StageColor::Cyan,
        source: None,
        shortcut: String::new(),
        subtitle: "Giữ nguyên khung hình hiện tại".to_string(),
    }]
}

#[allow(dead_code)]
pub fn default_demo_cues() -> Vec<CueItem> {
    vec![
        CueItem {
            id: "cue-1".to_string(),
            title: "Visual Đón Khách".to_string(),
            keymap: "F1".to_string(),
            linked_audio_slot_id: None,
            linked_audio_label: None,
            notes: String::new(),
            color: StageColor::Slate,
            source: CueSource::Image {
                path: "./media/welcome_backdrop.png".to_string(),
                duration_ms: Some(0),
                object_url: None,
            },
            fit_mode: FitMode::Cover,
            loop_mode: LoopMode::Loop,
            in_point_ms: 0,
            out_point_ms: None,
            transition: TransitionSpec::default(),
            volume: 1.0,
            muted: true,
            fade_audio: true,
            overlay: None,
            play_music: PlayMusicBinding::default(),
        },
        CueItem {
            id: "cue-2".to_string(),
            title: "TVC Khai Mạc".to_string(),
            keymap: "F2".to_string(),
            linked_audio_slot_id: Some(1),
            linked_audio_label: Some("Nhạc Khai Mạc Sự Kiện".to_string()),
            notes: String::new(),
            color: StageColor::Slate,
            source: CueSource::Video {
                path: "./media/opening_tvc.mp4".to_string(),
                duration_ms: Some(90_000),
                has_audio: true,
                object_url: None,
            },
            fit_mode: FitMode::Contain,
            loop_mode: LoopMode::Loop,
            in_point_ms: 0,
            out_point_ms: Some(90_000),
            transition: TransitionSpec {
                kind: TransitionKind::Fade,
                duration_ms: 600,
            },
            volume: 1.0,
            muted: false,
            fade_audio: true,
            overlay: None,
            play_music: PlayMusicBinding {
                enabled: false,
                action: PlayMusicAction::Play,
                slot_id: None,
                fade_ms: 600,
                auto_duck_play_music: true,
                duck_ratio: 0.15,
            },
        },
    ]
}

pub fn validate_show_project(project: &ShowProject) -> Result<(), String> {
    if project.name.trim().is_empty() {
        return Err("Tên kịch bản Show không được để trống".to_string());
    }
    if project.cues.len() > MAX_CUES_PER_SHOW {
        return Err(format!(
            "Số lượng tiết mục vượt giới hạn tối đa ({MAX_CUES_PER_SHOW})"
        ));
    }
    if let OutputMode::CustomRect { width, height, .. } = project.output.target {
        if width == 0
            || height == 0
            || width > MAX_CUSTOM_DIMENSION_PX
            || height > MAX_CUSTOM_DIMENSION_PX
        {
            return Err("Kích thước vùng màn hình LED tùy chỉnh không hợp lệ".to_string());
        }
    }
    let mut seen_ids = std::collections::HashSet::with_capacity(project.cues.len());
    for cue in &project.cues {
        if cue.id.trim().is_empty() || !seen_ids.insert(cue.id.as_str()) {
            return Err(format!("Mã tiết mục bị trống hoặc trùng lặp: '{}'", cue.id));
        }
        if !(0.0..=1.0).contains(&cue.volume) {
            return Err(format!(
                "Âm lượng tiết mục '{}' phải nằm trong [0.0, 1.0]",
                cue.title
            ));
        }
        if !(0.0..=1.0).contains(&cue.play_music.duck_ratio) {
            return Err(format!(
                "Tỷ lệ giảm nhạc nền của '{}' không hợp lệ",
                cue.title
            ));
        }
        if let Some(slot_id) = cue.linked_audio_slot_id {
            if slot_id == 0 {
                return Err(format!(
                    "Mã ô nhạc liên kết của '{}' phải >= 1",
                    cue.title
                ));
            }
        }
        if let Some(out_ms) = cue.out_point_ms {
            if out_ms > 0 && out_ms <= cue.in_point_ms {
                return Err(format!(
                    "Điểm kết thúc phải lớn hơn điểm bắt đầu ở '{}'",
                    cue.title
                ));
            }
        }
    }
    let _ = (OutputConfig::default(), OverlaySpec::default());
    Ok(())
}

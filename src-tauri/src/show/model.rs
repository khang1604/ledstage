use serde::{Deserialize, Serialize};

use crate::show::defaults::{default_demo_cues, default_quick_triggers, validate_show_project};

pub const MAX_SHOW_JSON_BYTES: usize = 1_048_576;
pub const MAX_CUES_PER_SHOW: usize = 500;
pub const MAX_CUSTOM_DIMENSION_PX: u32 = 16_384;
pub const DEFAULT_SAFE_MARGIN_PCT: f32 = 5.0;
pub const DEFAULT_DUCK_RATIO: f32 = 0.15;
pub const DEFAULT_TRANSITION_MS: u32 = 400;

fn default_true() -> bool {
    true
}
fn default_unit_f32() -> f32 {
    1.0
}
fn default_safe_margin() -> f32 {
    DEFAULT_SAFE_MARGIN_PCT
}
fn default_duck_ratio() -> f32 {
    DEFAULT_DUCK_RATIO
}
fn default_transition_ms() -> u32 {
    DEFAULT_TRANSITION_MS
}
fn default_fps_30() -> u32 {
    30
}
fn default_hex_black() -> String {
    "#0d0e12".to_string()
}
fn default_hex_white() -> String {
    "#FFFFFF".to_string()
}
fn default_schema_version() -> String {
    "1.0.0".to_string()
}
fn default_show_name() -> String {
    "Sự kiện Sân khấu LEDStage".to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum StageColor {
    #[default]
    Slate,
    Blue,
    Emerald,
    Amber,
    Rose,
    Purple,
    Cyan,
    Orange,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OverlayTemplate {
    #[default]
    CenterTitle,
    LowerThird,
    Countdown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default, Hash)]
pub enum OverlayFontFamily {
    #[default]
    #[serde(rename = "Be Vietnam Pro")]
    BeVietnamPro,
    #[serde(rename = "Montserrat")]
    Montserrat,
    #[serde(rename = "Oswald")]
    Oswald,
    #[serde(rename = "Roboto")]
    Roboto,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OverlayPosition {
    #[default]
    Center,
    BottomLeft,
    BottomCenter,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CountdownFormat {
    #[default]
    MmSs,
    HhMmSs,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum CountdownFinishAction {
    #[default]
    HoldZero,
    HideOverlay,
    NextCue,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlaySpec {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub template: OverlayTemplate,
    #[serde(default)]
    pub primary_text: String,
    #[serde(default)]
    pub secondary_text: String,
    #[serde(default)]
    pub font_family: OverlayFontFamily,
    #[serde(default = "default_unit_f32")]
    pub font_size_scale: f32,
    #[serde(default = "default_hex_white")]
    pub text_color: String,
    #[serde(default = "default_hex_black")]
    pub stroke_color: String,
    #[serde(default)]
    pub stroke_width: f32,
    #[serde(default = "default_true")]
    pub shadow_enabled: bool,
    #[serde(default = "default_hex_black")]
    pub bg_color: String,
    #[serde(default)]
    pub bg_opacity: f32,
    #[serde(default)]
    pub position: OverlayPosition,
    #[serde(default)]
    pub countdown_seconds: u32,
    #[serde(default)]
    pub countdown_format: CountdownFormat,
    #[serde(default)]
    pub on_finish: CountdownFinishAction,
    #[serde(default = "default_safe_margin")]
    pub safe_margin_pct: f32,
}

impl Default for OverlaySpec {
    fn default() -> Self {
        Self {
            enabled: false,
            template: OverlayTemplate::CenterTitle,
            primary_text: String::new(),
            secondary_text: String::new(),
            font_family: OverlayFontFamily::BeVietnamPro,
            font_size_scale: 1.0,
            text_color: default_hex_white(),
            stroke_color: "#000000".to_string(),
            stroke_width: 2.0,
            shadow_enabled: true,
            bg_color: "#0d0e12".to_string(),
            bg_opacity: 0.72,
            position: OverlayPosition::Center,
            countdown_seconds: 300,
            countdown_format: CountdownFormat::MmSs,
            on_finish: CountdownFinishAction::HoldZero,
            safe_margin_pct: DEFAULT_SAFE_MARGIN_PCT,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum OutputMode {
    #[serde(rename_all = "camelCase")]
    MonitorFullscreen { monitor_index: usize },
    #[serde(rename_all = "camelCase")]
    CustomRect {
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    },
}

impl Default for OutputMode {
    fn default() -> Self {
        Self::MonitorFullscreen { monitor_index: 1 }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputConfig {
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub target: OutputMode,
    #[serde(default = "default_true")]
    pub always_on_top: bool,
    #[serde(default = "default_true")]
    pub hide_cursor: bool,
    #[serde(default = "default_true")]
    pub lock_window: bool,
}

impl Default for OutputConfig {
    fn default() -> Self {
        Self {
            active: false,
            target: OutputMode::default(),
            always_on_top: true,
            hide_cursor: true,
            lock_window: true,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum TransitionKind {
    Cut,
    #[default]
    Fade,
    SlideLeft,
    SlideUp,
    Stinger,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionSpec {
    #[serde(default)]
    pub kind: TransitionKind,
    #[serde(default = "default_transition_ms")]
    pub duration_ms: u32,
}

impl Default for TransitionSpec {
    fn default() -> Self {
        Self {
            kind: TransitionKind::Fade,
            duration_ms: DEFAULT_TRANSITION_MS,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PlayMusicAction {
    #[default]
    Play,
    Pause,
    Stop,
    Toggle,
    Restart,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayMusicBinding {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub action: PlayMusicAction,
    #[serde(default)]
    pub slot_id: Option<u32>,
    #[serde(default = "default_transition_ms")]
    pub fade_ms: u32,
    #[serde(default = "default_true")]
    pub auto_duck_play_music: bool,
    #[serde(default = "default_duck_ratio")]
    pub duck_ratio: f32,
}

impl Default for PlayMusicBinding {
    fn default() -> Self {
        Self {
            enabled: false,
            action: PlayMusicAction::Play,
            slot_id: None,
            fade_ms: 600,
            auto_duck_play_music: true,
            duck_ratio: DEFAULT_DUCK_RATIO,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CueSource {
    #[serde(rename_all = "camelCase")]
    Video {
        #[serde(default)]
        path: String,
        #[serde(default)]
        duration_ms: Option<u64>,
        #[serde(default = "default_true")]
        has_audio: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        object_url: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Image {
        #[serde(default)]
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        duration_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        object_url: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Color {
        #[serde(default = "default_hex_black", alias = "color")]
        hex: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        secondary_hex: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        duration_ms: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    CaptureCard {
        #[serde(default, alias = "deviceIndex")]
        device_id: String,
        #[serde(default)]
        label: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Screen {
        #[serde(default, alias = "monitorIndex", alias = "windowId")]
        target_id: String,
        #[serde(default)]
        label: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    Ndi {
        #[serde(default, alias = "streamName")]
        source_name: String,
    },
    #[serde(rename_all = "camelCase")]
    Web {
        #[serde(default)]
        url: String,
        #[serde(default = "default_fps_30")]
        fps: u32,
    },
}

impl CueSource {
    pub fn kind_slug(&self) -> &'static str {
        match self {
            Self::Video { .. } => "video",
            Self::Image { .. } => "image",
            Self::Color { .. } => "color",
            Self::CaptureCard { .. } => "capture_card",
            Self::Screen { .. } => "screen",
            Self::Ndi { .. } => "ndi",
            Self::Web { .. } => "web",
        }
    }

    pub fn has_intrinsic_audio(&self) -> bool {
        matches!(self, Self::Video { has_audio: true, .. })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum FitMode {
    #[default]
    Contain,
    Cover,
    Stretch,
    PixelExact,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum LoopMode {
    #[default]
    Once,
    Loop,
    HoldLast,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueItem {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub keymap: String,
    #[serde(default)]
    pub linked_audio_slot_id: Option<u32>,
    #[serde(default)]
    pub linked_audio_label: Option<String>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub color: StageColor,
    pub source: CueSource,
    #[serde(default)]
    pub fit_mode: FitMode,
    #[serde(default)]
    pub loop_mode: LoopMode,
    #[serde(default)]
    pub in_point_ms: u64,
    #[serde(default)]
    pub out_point_ms: Option<u64>,
    #[serde(default)]
    pub transition: TransitionSpec,
    #[serde(default = "default_unit_f32")]
    pub volume: f32,
    #[serde(default)]
    pub muted: bool,
    #[serde(default = "default_true")]
    pub fade_audio: bool,
    #[serde(default)]
    pub overlay: Option<OverlaySpec>,
    #[serde(default)]
    pub play_music: PlayMusicBinding,
}

impl CueItem {
    pub fn emits_live_audio(&self) -> bool {
        self.source.has_intrinsic_audio() && !self.muted && self.volume > 0.001
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum QuickTriggerKind {
    #[default]
    Blackout,
    Logo,
    Loop,
    Freeze,
    Custom,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickTriggerItem {
    pub id: String,
    pub label: String,
    pub kind: QuickTriggerKind,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub color: StageColor,
    #[serde(default)]
    pub source: Option<CueSource>,
    #[serde(default)]
    pub shortcut: String,
    #[serde(default)]
    pub subtitle: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowProject {
    #[serde(default = "default_schema_version")]
    pub version: String,
    #[serde(default = "default_show_name", alias = "showName", alias = "eventName")]
    pub name: String,
    #[serde(default)]
    pub cues: Vec<CueItem>,
    #[serde(default = "default_quick_triggers", alias = "triggers")]
    pub quick_triggers: Vec<QuickTriggerItem>,
    #[serde(default)]
    pub output: OutputConfig,
    #[serde(default)]
    pub live_overlay: OverlaySpec,
    #[serde(default = "default_unit_f32")]
    pub master_volume: f32,
    #[serde(default)]
    pub master_muted: bool,
    #[serde(default)]
    pub audio_device: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo_subtitle: Option<String>,
}

impl Default for ShowProject {
    fn default() -> Self {
        Self {
            version: default_schema_version(),
            name: "Lễ Vinh Danh & Gala 2026".to_string(),
            cues: default_demo_cues(),
            quick_triggers: default_quick_triggers(),
            output: OutputConfig::default(),
            live_overlay: OverlaySpec::default(),
            master_volume: 1.0,
            master_muted: false,
            audio_device: None,
            updated_at: None,
            logo_title: None,
            logo_subtitle: None,
        }
    }
}

impl ShowProject {
    pub fn validate(&self) -> Result<(), String> {
        validate_show_project(self)
    }
}

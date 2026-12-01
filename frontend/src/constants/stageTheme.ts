import type { CueSourceType, LoopMode, StageColor, TransitionKind } from "../types/show";

export const DEFAULT_TRANSITION_DURATION_MS = 500;
export const PAIRED_AUDIO_STOP_FADE_MS = 600;
export const AUDIO_WARNING_THRESHOLD_SEC = 15;
export const EVENTLINK_DEFAULT_HOST = "127.0.0.1";
export const EVENTLINK_DEFAULT_PORT = 45720;
export const SNAPSHOT_THROTTLE_MS = 180;
export const PREVIEW_CANVAS_WIDTH = 640;
export const PREVIEW_CANVAS_HEIGHT = 360;

export const MIME_DRAG_LED_CUE = "application/x-ledstage-cue";
export const MIME_DRAG_PLAYMUSIC_SLOT = "application/x-playmusic-slot";

export const DEFAULT_CUE_FUNCTION_KEYS = [
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12"
] as const;

export interface StageColorStyle {
  border: string;
  bg: string;
  badge: string;
  text: string;
  hex: string;
}

export const STAGE_COLOR_STYLES: Record<StageColor, StageColorStyle> = {
  slate: {
    border: "border-slate-800 hover:border-slate-700",
    bg: "bg-slate-900/60",
    badge: "bg-slate-800 text-slate-200 border border-slate-700",
    text: "text-slate-300",
    hex: "#475569"
  },
  blue: {
    border: "border-blue-900/60 hover:border-blue-700",
    bg: "bg-blue-950/30",
    badge: "bg-blue-600 text-white",
    text: "text-blue-400",
    hex: "#2563eb"
  },
  emerald: {
    border: "border-emerald-900/60 hover:border-emerald-700",
    bg: "bg-emerald-950/30",
    badge: "bg-emerald-600 text-white",
    text: "text-emerald-400",
    hex: "#059669"
  },
  amber: {
    border: "border-amber-900/60 hover:border-amber-700",
    bg: "bg-amber-950/30",
    badge: "bg-amber-500 text-black font-extrabold",
    text: "text-amber-400",
    hex: "#d97706"
  },
  rose: {
    border: "border-rose-900/60 hover:border-rose-700",
    bg: "bg-rose-950/30",
    badge: "bg-rose-600 text-white",
    text: "text-rose-400",
    hex: "#e11d48"
  },
  purple: {
    border: "border-purple-900/60 hover:border-purple-700",
    bg: "bg-purple-950/30",
    badge: "bg-purple-600 text-white",
    text: "text-purple-400",
    hex: "#7c3aed"
  },
  cyan: {
    border: "border-cyan-900/60 hover:border-cyan-700",
    bg: "bg-cyan-950/30",
    badge: "bg-cyan-500 text-black font-extrabold",
    text: "text-cyan-400",
    hex: "#0891b2"
  },
  orange: {
    border: "border-orange-900/60 hover:border-orange-700",
    bg: "bg-orange-950/30",
    badge: "bg-orange-600 text-white",
    text: "text-orange-400",
    hex: "#ea580c"
  }
};

export const SOURCE_TYPE_LABELS: Record<CueSourceType, string> = {
  video: "Video",
  image: "Ảnh",
  capture_card: "Camera",
  screen: "Màn hình",
  ndi: "NDI",
  web: "Web"
};

export const LOOP_MODE_LABELS: Record<LoopMode, string> = {
  once: "Phát 1 lần",
  loop: "Lặp vô tận",
  hold_last: "Giữ khung cuối"
};

export const TRANSITION_KIND_LABELS: Record<TransitionKind, string> = {
  cut: "Cắt ngay",
  fade: "Mờ dần",
  slide_left: "Trượt trái",
  slide_up: "Trượt lên",
  stinger: "Alpha"
};

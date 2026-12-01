import { setProxyFrameDataUrl } from "../features/canvas/mediaCache";
import {
  ShowProjectSchema,
  type MonitorDescriptor,
  type OutputConfig,
  type ShowProject
} from "../types/show";
import { syncBrowserProjectorWindow } from "./projectorPopup";

export interface JSendSuccessResult<T> {
  success: true;
  data: T;
  message?: string;
}

export interface JSendErrorResult {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type JSendResult<T> = JSendSuccessResult<T> | JSendErrorResult;

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(
      (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    )
  );
}

async function invokeTauriCommand<T>(
  command: string,
  args?: Record<string, unknown>
): Promise<JSendResult<T>> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<JSendResult<T>>(command, args);
  } catch (err) {
    return {
      success: false,
      error: {
        code: "TAURI_INVOKE_ERROR",
        message: err instanceof Error ? err.message : "Lỗi gọi lệnh hệ thống",
        details: null
      }
    };
  }
}

export const FALLBACK_MONITORS: MonitorDescriptor[] = [
  {
    index: 0,
    name: "Màn hình 1 — Laptop Điều Khiển",
    width: 1920,
    height: 1080,
    x: 0,
    y: 0,
    isPrimary: true
  },
  {
    index: 1,
    name: "Màn hình 2 — Card Phát Màn Hình LED",
    width: 1920,
    height: 1080,
    x: 1920,
    y: 0,
    isPrimary: false
  },
  {
    index: 2,
    name: "Màn hình 3 — LED Panorama Ngang",
    width: 3840,
    height: 768,
    x: 3840,
    y: 0,
    isPrimary: false
  }
];

export async function fetchMonitors(): Promise<MonitorDescriptor[]> {
  if (!isTauriRuntime()) return FALLBACK_MONITORS;
  const res = await invokeTauriCommand<MonitorDescriptor[]>("list_monitors");
  return res.success && Array.isArray(res.data) && res.data.length > 0
    ? res.data
    : FALLBACK_MONITORS;
}

export async function applyLedOutputConfig(
  config: OutputConfig,
  monitors: MonitorDescriptor[]
): Promise<JSendResult<unknown>> {
  if (isTauriRuntime()) {
    return invokeTauriCommand("configure_led_output", { config });
  }
  const popupOpened = syncBrowserProjectorWindow(config, monitors);
  return {
    success: true,
    data: { popupOpened },
    message: config.active
      ? "Đã bật màn hình LED"
      : "Đã tắt màn hình LED"
  };
}

export async function syncShowProjectToBackend(project: ShowProject): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauriCommand("update_show_project", { project });
}

export async function syncCueGoToBackend(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauriCommand("trigger_cue_go");
}

export async function syncSelectNextCueToBackend(cueId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauriCommand("select_next_cue", { cueId });
}

export async function syncJumpToCueBackend(cueId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauriCommand("jump_to_cue", { cueId });
}

export async function syncFreezeBackend(frozen: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauriCommand("set_freeze", { frozen });
}

export async function syncLivePlaybackBackend(playing: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauriCommand("set_live_playback", { playing });
}

export async function syncRestartLiveCueBackend(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauriCommand("restart_live_cue");
}

export async function loadShowFileNative(): Promise<JSendResult<ShowProject | null> | null> {
  if (!isTauriRuntime()) return null;
  return invokeTauriCommand<ShowProject | null>("load_show_file", {});
}

export async function saveShowFileNative(
  project: ShowProject
): Promise<JSendResult<string | null> | null> {
  if (!isTauriRuntime()) return null;
  return invokeTauriCommand<string | null>("save_show_file", { project });
}

export function subscribeTauriPreviewFrames(): () => void {
  if (!isTauriRuntime()) return () => undefined;
  let cancelled = false;
  let unlistenFn: (() => void) | null = null;

  interface PreviewProxyEvent {
    slot: "live" | "next" | string;
    dataUrl: string;
  }

  void import("@tauri-apps/api/event")
    .then(({ listen }) =>
      listen<PreviewProxyEvent>("ledstage://preview-frame", (event) => {
        if (cancelled || !event.payload?.dataUrl) return;
        const channel = event.payload.slot === "live" ? "program" : "preview";
        setProxyFrameDataUrl(channel, event.payload.dataUrl);
      })
    )
    .then((unlisten) => {
      if (cancelled) unlisten();
      else unlistenFn = unlisten;
    })
    .catch(() => undefined);

  return () => {
    cancelled = true;
    if (unlistenFn) unlistenFn();
  };
}

export function exportShowJsonBrowser(project: ShowProject): void {
  const safeSlug = project.name
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/^_+|_+$/g, "");
  const fileName = `${safeSlug || "kich_ban_ledstage"}.ledshow.json`;
  const payload = JSON.stringify(project, null, 2);
  const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function parseShowJsonContent(rawText: string): JSendResult<ShowProject> {
  try {
    const rawJson: unknown = JSON.parse(rawText);
    const parsed = ShowProjectSchema.safeParse(rawJson);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: "INVALID_SHOW_SCHEMA",
          message: "Tệp kịch bản không đúng cấu trúc chuẩn của LEDStage",
          details: parsed.error.flatten()
        }
      };
    }
    return { success: true, data: parsed.data };
  } catch {
    return {
      success: false,
      error: {
        code: "INVALID_JSON",
        message: "Tệp kịch bản bị lỗi định dạng JSON"
      }
    };
  }
}

import type { MonitorDescriptor, OutputConfig } from "../types/show";

let projectorWindow: Window | null = null;

/**
 * Browser-mode LED Output window: opens `?mode=projector` on the same origin so
 * Browser mode and Tauri Desktop WebviewWindow share 100% identical WYSIWYG rendering
 * (Video, Image, Screen Capture, Camera/HDMI, and Web/YouTube embeds).
 */
export function syncBrowserProjectorWindow(
  config: OutputConfig,
  monitors: MonitorDescriptor[]
): boolean {
  if (typeof window === "undefined") return false;

  if (!config.active) {
    closeBrowserProjectorWindow();
    return false;
  }

  const target = config.target;
  const targetRect =
    target.mode === "custom_rect"
      ? {
          x: target.x,
          y: target.y,
          width: target.width,
          height: target.height
        }
      : (() => {
          const mon =
            monitors.find((m) => m.index === target.monitorIndex) ??
            monitors[0];
          return {
            x: mon?.x ?? 0,
            y: mon?.y ?? 0,
            width: mon?.width ?? 1280,
            height: mon?.height ?? 720
          };
        })();

  if (!projectorWindow || projectorWindow.closed) {
    const projectorUrl = `${window.location.origin}${window.location.pathname}?mode=projector`;
    const features = [
      "popup=yes",
      `left=${targetRect.x}`,
      `top=${targetRect.y}`,
      `width=${Math.min(targetRect.width, 1920)}`,
      `height=${Math.min(targetRect.height, 1080)}`,
      "menubar=no",
      "toolbar=no",
      "location=no",
      "status=no"
    ].join(",");

    try {
      projectorWindow = window.open(
        projectorUrl,
        "ledstage_projector_output",
        features
      );
    } catch {
      projectorWindow = null;
    }
  }

  return Boolean(projectorWindow && !projectorWindow.closed);
}

export function closeBrowserProjectorWindow(): void {
  if (projectorWindow && !projectorWindow.closed) {
    projectorWindow.close();
  }
  projectorWindow = null;
}

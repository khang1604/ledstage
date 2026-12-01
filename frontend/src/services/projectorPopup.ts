import type { MonitorDescriptor, OutputConfig } from "../types/show";

let projectorWindow: Window | null = null;
let projectorCanvas: HTMLCanvasElement | null = null;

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
      projectorWindow = window.open("", "ledstage_projector_output", features);
    } catch {
      projectorWindow = null;
    }
  }

  if (!projectorWindow || projectorWindow.closed) {
    projectorCanvas = null;
    return false;
  }

  const doc = projectorWindow.document;
  doc.title = "LEDStage — Cửa Sổ Đầu Ra Màn Hình LED";
  doc.body.style.margin = "0";
  doc.body.style.backgroundColor = "#000000";
  doc.body.style.overflow = "hidden";
  doc.body.style.cursor = config.hideCursor ? "none" : "default";

  let canvas = doc.getElementById("ledstage-projector-canvas") as HTMLCanvasElement | null;
  if (!canvas) {
    canvas = doc.createElement("canvas");
    canvas.id = "ledstage-projector-canvas";
    canvas.width = 1280;
    canvas.height = 720;
    canvas.style.width = "100vw";
    canvas.style.height = "100vh";
    canvas.style.display = "block";
    doc.body.innerHTML = "";
    doc.body.appendChild(canvas);
  }
  projectorCanvas = canvas;
  return true;
}

export function getProjectorCanvas(): HTMLCanvasElement | null {
  if (!projectorWindow || projectorWindow.closed) {
    projectorCanvas = null;
    return null;
  }
  return projectorCanvas;
}

export function closeBrowserProjectorWindow(): void {
  if (projectorWindow && !projectorWindow.closed) {
    projectorWindow.close();
  }
  projectorWindow = null;
  projectorCanvas = null;
}

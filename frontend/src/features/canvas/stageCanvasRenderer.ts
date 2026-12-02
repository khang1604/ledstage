import type { CueItem, TransitionSpec } from "../../types/show";
import { getLiveVideoElement } from "./liveStreamRegistry";
import {
  getOrCreateImageElement,
  getOrCreateVideoElement,
  getProxyFrameImage
} from "./mediaCache";

const PALETTE_ACCENTS = [
  "#0ea5e9",
  "#10b981",
  "#6366f1",
  "#f59e0b",
  "#ec4899"
];

function hashCueAccent(id: string): string {
  let sum = 0;
  for (let i = 0; i < id.length; i += 1) {
    sum = (sum + id.charCodeAt(i)) % 997;
  }
  return PALETTE_ACCENTS[sum % PALETTE_ACCENTS.length] ?? "#0ea5e9";
}

function computeCoverDrawRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): { x: number; y: number; w: number; h: number } {
  if (srcW <= 0 || srcH <= 0) {
    return { x: 0, y: 0, w: dstW, h: dstH };
  }
  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;
  if (srcAspect < dstAspect) {
    const w = dstW;
    const h = dstW / srcAspect;
    return { x: 0, y: (dstH - h) / 2, w, h };
  }
  const h = dstH;
  const w = dstH * srcAspect;
  return { x: (dstW - w) / 2, y: 0, w, h };
}

function drawProceduralCueBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cue: CueItem,
  animPhaseSec: number
): void {
  const accentHex = hashCueAccent(cue.id);
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, "#090f1f");
  grad.addColorStop(0.5, "#111c38");
  grad.addColorStop(1, accentHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.globalAlpha = 0.28;
  for (let i = 0; i < 3; i += 1) {
    const drift = Math.sin(animPhaseSec * 0.85 + i * 2.1) * (width * 0.09);
    const cx = width * (0.2 + i * 0.3) + drift;
    const radial = ctx.createRadialGradient(
      cx,
      height * 0.28,
      10,
      cx,
      height * 0.52,
      width * 0.42
    );
    radial.addColorStop(0, accentHex);
    radial.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();

  // Crisp subtle stage label inside procedural preview
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(248, 250, 252, 0.92)";
  ctx.font = `700 ${Math.max(15, Math.round(width * 0.036))}px -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.fillText(cue.title, width / 2, height * 0.48);

  if (
    cue.source.type === "capture_card" ||
    cue.source.type === "screen" ||
    cue.source.type === "ndi" ||
    cue.source.type === "web"
  ) {
    const subLabel =
      cue.source.type === "capture_card"
        ? "Chưa kết nối Camera / HDMI — Bấm ⚙ để chọn thiết bị"
        : cue.source.type === "screen"
        ? "Chưa chọn cửa sổ / màn hình — Bấm ⚙ để chọn"
        : cue.source.type === "ndi"
        ? cue.source.sourceName
        : cue.source.url;
    ctx.fillStyle = "rgba(148, 163, 184, 0.85)";
    ctx.font = `600 ${Math.max(11, Math.round(width * 0.022))}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.fillText(subLabel, width / 2, height * 0.6);
  }
  ctx.restore();
}

export function drawSingleCueSurface(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cue: CueItem | null,
  options: {
    shouldPlayMedia: boolean;
    effectiveVolume: number;
    animPhaseSec: number;
  }
): void {
  ctx.fillStyle = "#070a12";
  ctx.fillRect(0, 0, width, height);
  if (!cue) return;

  if (cue.source.type === "video") {
    const forceSeamlessLoop =
      cue.loopMode === "loop" || cue.linkedAudioSlotId !== null;
    const videoEl = getOrCreateVideoElement(cue, {
      shouldPlay: options.shouldPlayMedia,
      effectiveVolume: options.effectiveVolume,
      loop: forceSeamlessLoop
    });
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      const rect = computeCoverDrawRect(
        videoEl.videoWidth,
        videoEl.videoHeight,
        width,
        height
      );
      ctx.drawImage(videoEl, rect.x, rect.y, rect.w, rect.h);
      return;
    }
  }

  if (cue.source.type === "screen" || cue.source.type === "capture_card") {
    const liveVideo = getLiveVideoElement(cue.id, {
      shouldPlayAudio:
        cue.source.type === "screen" && options.shouldPlayMedia,
      volume: options.effectiveVolume
    });
    if (liveVideo) {
      const rect = computeCoverDrawRect(
        liveVideo.videoWidth,
        liveVideo.videoHeight,
        width,
        height
      );
      ctx.drawImage(liveVideo, rect.x, rect.y, rect.w, rect.h);
      return;
    }
  }

  if (cue.source.type === "image") {
    const imgEl = getOrCreateImageElement(cue);
    if (imgEl) {
      const rect = computeCoverDrawRect(
        imgEl.naturalWidth,
        imgEl.naturalHeight,
        width,
        height
      );
      ctx.drawImage(imgEl, rect.x, rect.y, rect.w, rect.h);
      return;
    }
  }

  drawProceduralCueBackdrop(ctx, width, height, cue, options.animPhaseSec);
}

export interface ProgramCompositeParams {
  liveCue: CueItem | null;
  previousCue: CueItem | null;
  activeTransition: TransitionSpec | null;
  transitionProgress: number;
  isPlaying: boolean;
  isFrozen: boolean;
  masterVolume: number;
  masterMuted: boolean;
  animPhaseSec: number;
}

export function renderProgramComposite(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  params: ProgramCompositeParams
): void {
  const proxyImg = getProxyFrameImage("program");
  if (proxyImg) {
    ctx.drawImage(proxyImg, 0, 0, width, height);
    return;
  }

  const effectiveVol =
    params.masterMuted || !params.liveCue || params.liveCue.muted
      ? 0
      : params.liveCue.volume * params.masterVolume;

  const shouldPlayMedia = params.isPlaying && !params.isFrozen;
  const progress = Math.max(0, Math.min(1, params.transitionProgress));

  if (params.previousCue && params.activeTransition && progress < 1) {
    const kind = params.activeTransition.kind;
    if (kind === "slide_left") {
      ctx.save();
      ctx.translate(-width * progress, 0);
      drawSingleCueSurface(ctx, width, height, params.previousCue, {
        shouldPlayMedia: false,
        effectiveVolume: 0,
        animPhaseSec: params.animPhaseSec
      });
      ctx.restore();

      ctx.save();
      ctx.translate(width * (1 - progress), 0);
      drawSingleCueSurface(ctx, width, height, params.liveCue, {
        shouldPlayMedia,
        effectiveVolume: effectiveVol,
        animPhaseSec: params.animPhaseSec
      });
      ctx.restore();
      return;
    }

    if (kind === "slide_up") {
      ctx.save();
      ctx.translate(0, -height * progress);
      drawSingleCueSurface(ctx, width, height, params.previousCue, {
        shouldPlayMedia: false,
        effectiveVolume: 0,
        animPhaseSec: params.animPhaseSec
      });
      ctx.restore();

      ctx.save();
      ctx.translate(0, height * (1 - progress));
      drawSingleCueSurface(ctx, width, height, params.liveCue, {
        shouldPlayMedia,
        effectiveVolume: effectiveVol,
        animPhaseSec: params.animPhaseSec
      });
      ctx.restore();
      return;
    }

    drawSingleCueSurface(ctx, width, height, params.previousCue, {
      shouldPlayMedia: false,
      effectiveVolume: 0,
      animPhaseSec: params.animPhaseSec
    });
    ctx.save();
    ctx.globalAlpha = progress;
    drawSingleCueSurface(ctx, width, height, params.liveCue, {
      shouldPlayMedia,
      effectiveVolume: effectiveVol,
      animPhaseSec: params.animPhaseSec
    });
    ctx.restore();
    return;
  }

  drawSingleCueSurface(ctx, width, height, params.liveCue, {
    shouldPlayMedia,
    effectiveVolume: effectiveVol,
    animPhaseSec: params.animPhaseSec
  });
}

export function renderPreviewComposite(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  nextCue: CueItem | null,
  animPhaseSec: number
): void {
  const proxyImg = getProxyFrameImage("preview");
  if (proxyImg) {
    ctx.drawImage(proxyImg, 0, 0, width, height);
    return;
  }

  drawSingleCueSurface(ctx, width, height, nextCue, {
    shouldPlayMedia: false,
    effectiveVolume: 0,
    animPhaseSec
  });
}

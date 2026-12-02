import { isTauriRuntime } from "../../services/tauriBridge";
import type { CueItem } from "../../types/show";

type ConvertFileSrcFn = (filePath: string, protocol?: string) => string;
let cachedConvertFileSrc: ConvertFileSrcFn | null = null;

if (typeof window !== "undefined" && isTauriRuntime()) {
  void import("@tauri-apps/api/core")
    .then((mod) => {
      cachedConvertFileSrc = mod.convertFileSrc;
    })
    .catch(() => undefined);
}

interface CachedVideoEntry {
  url: string;
  element: HTMLVideoElement;
}

interface CachedImageEntry {
  url: string;
  element: HTMLImageElement;
}

const videoCache = new Map<string, CachedVideoEntry>();
const imageCache = new Map<string, CachedImageEntry>();
const proxyBitmaps = new Map<"preview" | "program", HTMLImageElement>();

export function setProxyFrameDataUrl(
  channel: "preview" | "program",
  dataUrl: string
): void {
  let img = proxyBitmaps.get(channel);
  if (!img) {
    img = new Image();
    proxyBitmaps.set(channel, img);
  }
  img.src = dataUrl;
}

export function getProxyFrameImage(
  channel: "preview" | "program"
): HTMLImageElement | null {
  const img = proxyBitmaps.get(channel);
  if (img && img.complete && img.naturalWidth > 0) {
    return img;
  }
  return null;
}

export function resolveCueMediaUrl(cue: CueItem): string | null {
  if (cue.source.type === "video" || cue.source.type === "image") {
    if (cue.source.objectUrl) return cue.source.objectUrl;
    const raw = cue.source.path.trim();
    if (
      raw.startsWith("blob:") ||
      raw.startsWith("data:") ||
      raw.startsWith("http://") ||
      raw.startsWith("https://") ||
      raw.startsWith("asset:")
    ) {
      return raw;
    }
    const isAbsoluteDiskPath =
      /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith("/");
    if (isAbsoluteDiskPath && cachedConvertFileSrc) {
      return cachedConvertFileSrc(raw);
    }
  }
  return null;
}

export function getOrCreateVideoElement(
  cue: CueItem,
  options: {
    shouldPlay: boolean;
    effectiveVolume: number;
    loop: boolean;
  }
): HTMLVideoElement | null {
  if (typeof document === "undefined" || cue.source.type !== "video") {
    return null;
  }
  const url = resolveCueMediaUrl(cue);
  if (!url) return null;

  let cached = videoCache.get(cue.id);
  if (!cached || cached.url !== url) {
    if (cached) {
      cached.element.pause();
      cached.element.removeAttribute("src");
    }
    const video = document.createElement("video");
    video.src = url;
    video.preload = "auto";
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    cached = { url, element: video };
    videoCache.set(cue.id, cached);
  }

  const el = cached.element;
  el.loop = options.loop;
  const clampedVol = Math.max(0, Math.min(1, options.effectiveVolume));
  el.muted = clampedVol <= 0.001;
  el.volume = clampedVol;

  if (options.shouldPlay && el.paused && el.readyState >= 2) {
    void el.play().catch(() => {
      el.muted = true;
      void el.play().catch(() => undefined);
    });
  } else if (!options.shouldPlay && !el.paused) {
    el.pause();
  }

  return el;
}

export function getOrCreateImageElement(cue: CueItem): HTMLImageElement | null {
  if (typeof Image === "undefined" || cue.source.type !== "image") {
    return null;
  }
  const url = resolveCueMediaUrl(cue);
  if (!url) return null;

  let cached = imageCache.get(cue.id);
  if (!cached || cached.url !== url) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url;
    cached = { url, element: img };
    imageCache.set(cue.id, cached);
  }
  return cached.element.complete && cached.element.naturalWidth > 0
    ? cached.element
    : null;
}

export function pauseNonLiveVideos(activeCueIds: Set<string>): void {
  for (const [id, entry] of videoCache.entries()) {
    if (!activeCueIds.has(id) && !entry.element.paused) {
      entry.element.pause();
    }
  }
}

export type WebEmbedProvider =
  | "youtube"
  | "vimeo"
  | "google-slides"
  | "web"
  | "invalid";

export interface WebEmbedInfo {
  valid: boolean;
  embedUrl: string | null;
  previewThumbnailUrl: string | null;
  provider: WebEmbedProvider;
  reason?: string;
}

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{6,20}$/;

function extractYouTubeVideoId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return YOUTUBE_ID_REGEX.test(id) ? id : null;
  }

  if (
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtube-nocookie.com"
  ) {
    const watchId = url.searchParams.get("v");
    if (watchId && YOUTUBE_ID_REGEX.test(watchId)) {
      return watchId;
    }
    const parts = url.pathname.split("/").filter(Boolean);
    if (
      parts.length >= 2 &&
      (parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live")
    ) {
      const candidate = parts[1] ?? "";
      return YOUTUBE_ID_REGEX.test(candidate) ? candidate : null;
    }
  }
  return null;
}

function extractVimeoId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    const numeric = parts.find((p) => /^\d{5,15}$/.test(p));
    return numeric ?? null;
  }
  return null;
}

function convertGoogleSlidesUrl(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (host !== "docs.google.com") return null;
  const match = url.pathname.match(/^\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (!match?.[1]) return null;
  return `https://docs.google.com/presentation/d/${match[1]}/embed?start=false&loop=false&delayms=3000`;
}

/**
 * Validates a user-provided web cue URL (strictly http/https, no embedded credentials)
 * and converts popular platforms (YouTube, Vimeo, Google Slides) into embeddable URLs.
 */
export function resolveWebEmbed(
  rawUrl: string,
  options: { autoplay?: boolean; muted?: boolean } = {}
): WebEmbedInfo {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      valid: false,
      embedUrl: null,
      previewThumbnailUrl: null,
      provider: "invalid",
      reason: "Chưa nhập địa chỉ URL"
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      embedUrl: null,
      previewThumbnailUrl: null,
      provider: "invalid",
      reason: "Định dạng URL không hợp lệ (cần bắt đầu bằng https:// hoặc http://)"
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      valid: false,
      embedUrl: null,
      previewThumbnailUrl: null,
      provider: "invalid",
      reason: `Giao thức '${parsed.protocol}' bị chặn vì lý do bảo mật`
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      embedUrl: null,
      previewThumbnailUrl: null,
      provider: "invalid",
      reason: "Không cho phép URL chứa thông tin đăng nhập nhúng"
    };
  }

  const autoplay = options.autoplay ? 1 : 0;
  const mute = options.muted ? 1 : 0;

  const ytId = extractYouTubeVideoId(parsed);
  if (ytId) {
    return {
      valid: true,
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=${autoplay}&mute=${mute}&rel=0&modestbranding=1&playsinline=1`,
      previewThumbnailUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      provider: "youtube"
    };
  }

  const vimeoId = extractVimeoId(parsed);
  if (vimeoId) {
    return {
      valid: true,
      embedUrl: `https://player.vimeo.com/video/${vimeoId}?autoplay=${autoplay}&muted=${mute}`,
      previewThumbnailUrl: null,
      provider: "vimeo"
    };
  }

  const slidesUrl = convertGoogleSlidesUrl(parsed);
  if (slidesUrl) {
    return {
      valid: true,
      embedUrl: slidesUrl,
      previewThumbnailUrl: null,
      provider: "google-slides"
    };
  }

  return {
    valid: true,
    embedUrl: parsed.toString(),
    previewThumbnailUrl: null,
    provider: "web"
  };
}

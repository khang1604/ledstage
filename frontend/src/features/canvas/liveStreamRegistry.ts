export type LiveCaptureKind = "screen" | "capture_card";

export interface CaptureDeviceOption {
  deviceId: string;
  label: string;
}

interface LiveStreamEntry {
  cueId: string;
  kind: LiveCaptureKind;
  label: string;
  deviceId?: string;
  stream: MediaStream;
  videoEl: HTMLVideoElement;
}

const streamsByCueId = new Map<string, LiveStreamEntry>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const fn of listeners) {
    fn();
  }
}

export function subscribeLiveStreams(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function attachStreamToVideo(
  cueId: string,
  kind: LiveCaptureKind,
  label: string,
  stream: MediaStream,
  deviceId?: string
): LiveStreamEntry {
  stopLiveStreamForCue(cueId);

  const videoEl = document.createElement("video");
  videoEl.srcObject = stream;
  videoEl.playsInline = true;
  videoEl.autoplay = true;
  videoEl.muted = true;
  void videoEl.play().catch(() => undefined);

  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack) {
    videoTrack.addEventListener("ended", () => {
      const current = streamsByCueId.get(cueId);
      if (current && current.stream === stream) {
        stopLiveStreamForCue(cueId);
      }
    });
  }

  const entry: LiveStreamEntry = {
    cueId,
    kind,
    label,
    deviceId,
    stream,
    videoEl
  };
  streamsByCueId.set(cueId, entry);
  notifyListeners();
  return entry;
}

/**
 * Prompts the OS native Screen / Window / Browser Tab picker (`getDisplayMedia`)
 * and binds the live MediaStream to `cueId` for real-time rendering.
 */
export async function startScreenCaptureForCue(
  cueId: string
): Promise<{ label: string }> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getDisplayMedia !== "function"
  ) {
    throw new Error(
      "Trình duyệt / WebView hiện tại không hỗ trợ Quay cửa sổ (getDisplayMedia). Hãy mở http://localhost:5174 bằng Chrome / Edge."
    );
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 60 } },
      audio: true
    });
  } catch (err) {
    const errName = err instanceof Error ? err.name : "";
    const errMsg = err instanceof Error ? err.message.toLowerCase() : "";
    const isUnsupported =
      errName === "NotSupportedError" ||
      errName === "OverconstrainedError" ||
      errMsg.includes("not supported");

    if (!isUnsupported) {
      throw err;
    }

    // Retry video-only (window targets & Linux browsers often reject audio: true)
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false
      });
    } catch (retryErr) {
      const retryName = retryErr instanceof Error ? retryErr.name : "";
      const retryMsg =
        retryErr instanceof Error ? retryErr.message.toLowerCase() : "";
      if (
        retryName === "NotSupportedError" ||
        retryMsg.includes("not supported")
      ) {
        throw new Error(
          "Trình duyệt tích hợp trong IDE / WebView hiện không hỗ trợ hộp thoại Quay cửa sổ (Not supported). Hãy mở http://localhost:5174 bằng Chrome hoặc Edge trên máy để dùng ngay!"
        );
      }
      throw retryErr;
    }
  }

  const videoTrack = stream.getVideoTracks()[0];
  const label = videoTrack?.label?.trim() || "Màn hình / Cửa sổ đang quay";
  attachStreamToVideo(cueId, "screen", label, stream);
  return { label };
}

/**
 * Enumerates connected USB Webcams & HDMI Capture Cards (Elgato, AVerMedia, UVC HDMI).
 */
export async function listVideoCaptureDevices(): Promise<CaptureDeviceOption[]> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== "function"
  ) {
    return [];
  }

  let devices = await navigator.mediaDevices.enumerateDevices();
  let videoInputs = devices.filter((d) => d.kind === "videoinput");

  // If browser hides device labels until permission is granted, run a brief probe
  const needsPermission =
    videoInputs.length > 0 && videoInputs.every((d) => !d.label);
  if (needsPermission && typeof navigator.mediaDevices.getUserMedia === "function") {
    try {
      const tempStream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false
      });
      for (const track of tempStream.getTracks()) {
        track.stop();
      }
      devices = await navigator.mediaDevices.enumerateDevices();
      videoInputs = devices.filter((d) => d.kind === "videoinput");
    } catch {
      // User denied camera permission; return generic entries below
    }
  }

  return videoInputs.map((d, idx) => ({
    deviceId: d.deviceId,
    label: d.label?.trim() || `Camera / HDMI #${idx + 1}`
  }));
}

/**
 * Starts capturing live 1080p video from a selected Camera or USB HDMI Capture Card.
 */
export async function startCameraCaptureForCue(
  cueId: string,
  deviceId?: string
): Promise<{ deviceId: string; label: string }> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== "function"
  ) {
    throw new Error(
      "Trình duyệt / môi trường hiện tại không hỗ trợ API Camera / Card thu HDMI."
    );
  }

  const videoConstraint: MediaTrackConstraints =
    deviceId && deviceId !== "hdmi-0" && deviceId !== "hdmi-capture-1"
      ? {
          deviceId: { exact: deviceId },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 60 }
        }
      : {
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 60 }
        };

  const stream = await navigator.mediaDevices.getUserMedia({
    video: videoConstraint,
    audio: false
  });

  const videoTrack = stream.getVideoTracks()[0];
  const resolvedId = videoTrack?.getSettings?.().deviceId || deviceId || "default";
  const label = videoTrack?.label?.trim() || "Camera / Card HDMI trực tiếp";
  attachStreamToVideo(cueId, "capture_card", label, stream, resolvedId);
  return { deviceId: resolvedId, label };
}

export function getLiveStream(cueId: string): MediaStream | null {
  return streamsByCueId.get(cueId)?.stream ?? null;
}

export function getLiveVideoElement(
  cueId: string,
  options?: { shouldPlayAudio?: boolean; volume?: number }
): HTMLVideoElement | null {
  const entry = streamsByCueId.get(cueId);
  if (!entry) return null;

  if (options) {
    const clampedVol = Math.max(0, Math.min(1, options.volume ?? 1));
    entry.videoEl.muted = !options.shouldPlayAudio || clampedVol <= 0.001;
    entry.videoEl.volume = clampedVol;
  }

  if (entry.videoEl.paused) {
    void entry.videoEl.play().catch(() => undefined);
  }
  return entry.videoEl.readyState >= 2 && entry.videoEl.videoWidth > 0
    ? entry.videoEl
    : null;
}

export function hasLiveStream(cueId: string): boolean {
  return streamsByCueId.has(cueId);
}

export function getLiveStreamLabel(cueId: string): string | null {
  return streamsByCueId.get(cueId)?.label ?? null;
}

export function stopLiveStreamForCue(cueId: string): void {
  const existing = streamsByCueId.get(cueId);
  if (!existing) return;
  for (const track of existing.stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Safe to ignore
    }
  }
  existing.videoEl.pause();
  existing.videoEl.srcObject = null;
  streamsByCueId.delete(cueId);
  notifyListeners();
}

export function stopAllLiveStreams(): void {
  const ids = Array.from(streamsByCueId.keys());
  for (const id of ids) {
    stopLiveStreamForCue(id);
  }
}

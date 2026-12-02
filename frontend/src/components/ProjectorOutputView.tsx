import React, { useEffect, useRef, useState } from "react";
import { resolveCueMediaUrl } from "../features/canvas/mediaCache";
import { connectProjectorStreamMirror } from "../features/canvas/streamMirrorBridge";
import { resolveWebEmbed } from "../features/canvas/webEmbedHelper";
import {
  subscribeProjectorState,
  type ProjectorStatePacket
} from "../services/projectorSync";

/**
 * Dedicated borderless fullscreen LED Output view (`?mode=projector`).
 * Used by both Tauri Desktop's 2nd `WebviewWindow` (`led-output`) and Browser popup output.
 * Renders Video, Image, Live Screen Capture, Live Camera/HDMI, and Web/YouTube embeds 100% natively.
 */
export const ProjectorOutputView: React.FC = () => {
  const [packet, setPacket] = useState<ProjectorStatePacket | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const streamVideoRef = useRef<HTMLVideoElement>(null);
  const fileVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    document.title = "LEDStage — Đầu Ra Màn Hình LED";
    return subscribeProjectorState((next) => {
      setPacket(next);
    });
  }, []);

  const liveCue = packet?.liveCue ?? null;
  const sourceType = liveCue?.source.type ?? null;
  const isLiveCapture =
    sourceType === "screen" || sourceType === "capture_card";

  // Mirror live Screen/Camera MediaStream from the operator window via local loopback WebRTC
  useEffect(() => {
    if (!liveCue || !isLiveCapture) {
      setRemoteStream(null);
      return undefined;
    }
    return connectProjectorStreamMirror(liveCue.id, (stream) => {
      setRemoteStream(stream);
    });
  }, [liveCue?.id, isLiveCapture]);

  // Bind mirrored MediaStream to fullscreen <video>
  useEffect(() => {
    const videoEl = streamVideoRef.current;
    if (!videoEl) return;
    if (!remoteStream) {
      videoEl.srcObject = null;
      return;
    }
    videoEl.srcObject = remoteStream;
    const isFrozen = Boolean(packet?.isFrozen);
    const shouldPlayAudio =
      sourceType === "screen" &&
      Boolean(packet?.isPlaying) &&
      !isFrozen &&
      !packet?.masterMuted &&
      !liveCue?.muted;
    const vol = Math.max(
      0,
      Math.min(1, (liveCue?.volume ?? 1) * (packet?.masterVolume ?? 1))
    );
    videoEl.muted = !shouldPlayAudio || vol <= 0.001;
    videoEl.volume = vol;

    if (isFrozen) {
      videoEl.pause();
    } else {
      void videoEl.play().catch(() => {
        videoEl.muted = true;
        void videoEl.play().catch(() => undefined);
      });
    }
  }, [
    remoteStream,
    sourceType,
    packet?.isPlaying,
    packet?.isFrozen,
    packet?.masterMuted,
    packet?.masterVolume,
    liveCue?.muted,
    liveCue?.volume
  ]);

  // Control file <video> playback & volume
  useEffect(() => {
    const el = fileVideoRef.current;
    if (!el || !liveCue || liveCue.source.type !== "video") return;
    const shouldPlay = Boolean(packet?.isPlaying) && !packet?.isFrozen;
    const vol =
      packet?.masterMuted || liveCue.muted
        ? 0
        : Math.max(0, Math.min(1, liveCue.volume * (packet?.masterVolume ?? 1)));
    el.loop = liveCue.loopMode === "loop" || liveCue.linkedAudioSlotId !== null;
    el.muted = vol <= 0.001;
    el.volume = vol;
    if (shouldPlay) {
      void el.play().catch(() => {
        el.muted = true;
        void el.play().catch(() => undefined);
      });
    } else {
      el.pause();
    }
  }, [
    liveCue,
    packet?.isPlaying,
    packet?.isFrozen,
    packet?.masterMuted,
    packet?.masterVolume
  ]);

  const mediaUrl = liveCue ? resolveCueMediaUrl(liveCue) : null;
  const webEmbed =
    liveCue?.source.type === "web"
      ? resolveWebEmbed(liveCue.source.url, {
          autoplay: Boolean(packet?.isPlaying) && !packet?.isFrozen,
          muted: Boolean(packet?.masterMuted)
        })
      : null;

  const cursorClass = packet?.hideCursor ? "cursor-none" : "cursor-default";

  return (
    <div
      className={`fixed inset-0 w-screen h-screen bg-black overflow-hidden select-none ${cursorClass}`}
    >
      {liveCue?.source.type === "video" && mediaUrl && (
        <video
          key={`${liveCue.id}-${mediaUrl}`}
          ref={fileVideoRef}
          src={mediaUrl}
          playsInline
          autoPlay
          className="w-full h-full object-cover block"
        />
      )}

      {liveCue?.source.type === "image" && mediaUrl && (
        <img
          src={mediaUrl}
          alt={liveCue.title}
          className="w-full h-full object-cover block"
        />
      )}

      {isLiveCapture && (
        <video
          ref={streamVideoRef}
          playsInline
          autoPlay
          className="w-full h-full object-cover block"
        />
      )}

      {liveCue?.source.type === "web" && webEmbed?.valid && webEmbed.embedUrl && (
        <iframe
          key={`${liveCue.id}-${webEmbed.embedUrl}`}
          src={webEmbed.embedUrl}
          title={liveCue.title}
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
          allowFullScreen
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
          className="w-full h-full border-0 block bg-black"
        />
      )}
    </div>
  );
};

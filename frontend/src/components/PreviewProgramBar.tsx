import React, { useEffect, useRef } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  ArrowRightCircle,
  Snowflake,
  Settings,
  Globe
} from "lucide-react";
import {
  AUDIO_WARNING_THRESHOLD_SEC,
  PREVIEW_CANVAS_HEIGHT,
  PREVIEW_CANVAS_WIDTH
} from "../constants/stageTheme";
import { pauseNonLiveVideos } from "../features/canvas/mediaCache";
import {
  renderPreviewComposite,
  renderProgramComposite
} from "../features/canvas/stageCanvasRenderer";
import { resolveWebEmbed } from "../features/canvas/webEmbedHelper";
import { publishProjectorState } from "../services/projectorSync";
import {
  syncCueGoToBackend,
  syncFreezeBackend,
  syncLivePlaybackBackend,
  syncRestartLiveCueBackend
} from "../services/tauriBridge";
import {
  cueHasTimelineScrubber,
  formatTimecode
} from "../stores/showEngineHelpers";
import { showStore, useShowStore } from "../stores/useShowStore";

export interface PreviewProgramBarProps {
  onEditCue: (cueId: string) => void;
}

export const PreviewProgramBar: React.FC<PreviewProgramBarProps> = ({
  onEditCue
}) => {
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const programCanvasRef = useRef<HTMLCanvasElement>(null);

  const project = useShowStore((s) => s.project);
  const liveCueId = useShowStore((s) => s.liveCueId);
  const nextCueId = useShowStore((s) => s.nextCueId);
  const previousCueId = useShowStore((s) => s.previousCueId);
  const activeTransition = useShowStore((s) => s.activeTransition);
  const transitionProgress = useShowStore((s) => s.transitionProgress);
  const isPlaying = useShowStore((s) => s.isPlaying);
  const isFrozen = useShowStore((s) => s.isFrozen);
  const liveElapsedMs = useShowStore((s) => s.liveElapsedMs);
  const liveDurationMs = useShowStore((s) => s.liveDurationMs);
  const pairedSongPhase = useShowStore((s) => s.pairedSongPhase);
  const pairedSongDurationSec = useShowStore((s) => s.pairedSongDurationSec);
  const pairedSongRemainingSec = useShowStore((s) => s.pairedSongRemainingSec);

  const liveCue = project.cues.find((c) => c.id === liveCueId) ?? null;
  const nextCue = project.cues.find((c) => c.id === nextCueId) ?? null;
  const previousCue = project.cues.find((c) => c.id === previousCueId) ?? null;

  const isPairedWithAudio = Boolean(liveCue && liveCue.linkedAudioSlotId !== null);
  const hasScrubber = cueHasTimelineScrubber(liveCue);

  // Resolve real Web / YouTube embeds for Preview (muted/thumbnail) and Program (live)
  const nextWebEmbed =
    nextCue?.source.type === "web"
      ? resolveWebEmbed(nextCue.source.url, { autoplay: false, muted: true })
      : null;

  const liveWebEmbed =
    liveCue?.source.type === "web"
      ? resolveWebEmbed(liveCue.source.url, {
          autoplay: isPlaying && !isFrozen,
          // When LED output window is active, mute operator console iframe to prevent double audio echo
          muted: project.output.active || project.masterMuted
        })
      : null;

  // Broadcast live stage state to the 2nd LED Output window (both Tauri WebviewWindow & Browser popup)
  useEffect(() => {
    publishProjectorState({
      liveCue,
      previousCue,
      activeTransition,
      transitionProgress,
      isPlaying,
      isFrozen,
      masterVolume: project.masterVolume,
      masterMuted: project.masterMuted,
      hideCursor: project.output.hideCursor
    });
  }, [
    liveCue,
    previousCue,
    activeTransition,
    transitionProgress,
    isPlaying,
    isFrozen,
    project.masterVolume,
    project.masterMuted,
    project.output.hideCursor
  ]);

  // Audio Master Clock vs Video Clock calculation
  let clockLabel = "TĨNH";
  let isWarningAmber = false;
  let isAudioEnded = false;
  let elapsedSec = 0;
  let remainingSec = 0;
  let progressPct = 0;

  if (isPairedWithAudio) {
    if (pairedSongPhase === "ended") {
      clockLabel = "HẾT NHẠC";
      isAudioEnded = true;
      elapsedSec = pairedSongDurationSec;
      remainingSec = 0;
      progressPct = 100;
    } else if (pairedSongDurationSec > 0) {
      remainingSec = Math.max(0, pairedSongRemainingSec);
      elapsedSec = Math.max(0, pairedSongDurationSec - remainingSec);
      progressPct = Math.max(
        0,
        Math.min(100, (elapsedSec / pairedSongDurationSec) * 100)
      );
      clockLabel = formatTimecode(remainingSec);
      isWarningAmber =
        remainingSec > 0 && remainingSec <= AUDIO_WARNING_THRESHOLD_SEC;
    } else if (liveDurationMs > 0) {
      remainingSec = Math.max(0, (liveDurationMs - liveElapsedMs) / 1000);
      elapsedSec = liveElapsedMs / 1000;
      progressPct = Math.min(100, (liveElapsedMs / liveDurationMs) * 100);
      clockLabel = formatTimecode(remainingSec);
    } else {
      clockLabel = "00:00";
    }
  } else if (liveCue?.source.type === "video" && liveDurationMs > 0) {
    remainingSec = Math.max(0, (liveDurationMs - liveElapsedMs) / 1000);
    elapsedSec = liveElapsedMs / 1000;
    progressPct = Math.max(
      0,
      Math.min(100, (liveElapsedMs / liveDurationMs) * 100)
    );
    clockLabel = formatTimecode(remainingSec);
    isWarningAmber =
      liveCue.loopMode !== "loop" &&
      remainingSec > 0 &&
      remainingSec <= AUDIO_WARNING_THRESHOLD_SEC;
  }

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderFrame = (now: number) => {
      const deltaMs = Math.min(100, Math.max(0, now - lastTime));
      lastTime = now;

      showStore.tickPlayback(deltaMs);
      const snap = showStore.getState();
      const currentLive =
        snap.project.cues.find((c) => c.id === snap.liveCueId) ?? null;
      const currentNext =
        snap.project.cues.find((c) => c.id === snap.nextCueId) ?? null;
      const currentPrev =
        snap.project.cues.find((c) => c.id === snap.previousCueId) ?? null;

      const activeIds = new Set<string>();
      if (currentLive) activeIds.add(currentLive.id);
      pauseNonLiveVideos(activeIds);

      const animPhaseSec = reducedMotion ? 0 : now / 1000;

      const prevCanvas = previewCanvasRef.current;
      if (prevCanvas) {
        const prevCtx = prevCanvas.getContext("2d");
        if (prevCtx) {
          renderPreviewComposite(
            prevCtx,
            prevCanvas.width,
            prevCanvas.height,
            currentNext,
            animPhaseSec
          );
        }
      }

      const progParams = {
        liveCue: currentLive,
        previousCue: currentPrev,
        activeTransition: snap.activeTransition,
        transitionProgress: snap.transitionProgress,
        isPlaying: snap.isPlaying,
        isFrozen: snap.isFrozen,
        masterVolume: snap.project.masterVolume,
        // Mute operator console video audio when LED Output window is open to prevent echo
        masterMuted: snap.project.masterMuted || snap.project.output.active,
        animPhaseSec
      };

      const progCanvas = programCanvasRef.current;
      if (progCanvas) {
        const progCtx = progCanvas.getContext("2d");
        if (progCtx) {
          renderProgramComposite(
            progCtx,
            progCanvas.width,
            progCanvas.height,
            progParams
          );
        }
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  const staticTypeSuffix =
    liveCue?.source.type === "image"
      ? "ẢNH TĨNH"
      : liveCue?.source.type === "web"
      ? "WEB"
      : "TRỰC TIẾP";

  return (
    <section
      aria-label="Khu vực giám sát Kế tiếp, Chuyển cảnh và Đang chiếu"
      className="led-tier-top grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_148px_minmax(0,1fr)] gap-2.5 px-3.5 py-2 bg-stage-surface/70 border-b border-stage-border flex-shrink-0"
    >
      {/* LEFT MONITOR: Kế tiếp */}
      <div className="led-monitor-card flex flex-col justify-between p-2 rounded-xl bg-stage-card border border-stage-border min-w-0">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400" />
            <span className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
              Kế tiếp
            </span>
            {nextCue?.keymap && (
              <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-700 text-[10px] font-mono font-bold">
                {nextCue.keymap}
              </span>
            )}
          </div>
          {nextCue && (
            <button
              type="button"
              onClick={() => onEditCue(nextCue.id)}
              aria-label="Sửa tiết mục kế tiếp"
              title="Sửa tiết mục kế tiếp"
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="led-monitor-frame relative w-full max-w-[540px] mx-auto aspect-video rounded-lg overflow-hidden bg-black border border-slate-800">
          <canvas
            ref={previewCanvasRef}
            width={PREVIEW_CANVAS_WIDTH}
            height={PREVIEW_CANVAS_HEIGHT}
            aria-label="Khung xem trước Kế tiếp"
            className="w-full h-full block"
          />

          {/* Live Web / YouTube preview layer */}
          {nextCue?.source.type === "web" && nextWebEmbed?.valid && (
            <div className="absolute inset-0 bg-black">
              {nextWebEmbed.previewThumbnailUrl ? (
                <div className="relative w-full h-full">
                  <img
                    src={nextWebEmbed.previewThumbnailUrl}
                    alt={nextCue.title}
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/75 border border-slate-700 text-[10px] font-bold text-slate-100">
                    <Globe className="w-3 h-3 text-red-400" />
                    YouTube (Xem trước)
                  </span>
                </div>
              ) : (
                nextWebEmbed.embedUrl && (
                  <iframe
                    src={nextWebEmbed.embedUrl}
                    title={`Xem trước ${nextCue.title}`}
                    sandbox="allow-scripts allow-same-origin allow-presentation"
                    className="w-full h-full border-0 pointer-events-none"
                  />
                )
              )}
            </div>
          )}
        </div>

        <div className="mt-1.5 text-xs font-semibold text-slate-200 truncate text-center">
          {nextCue ? nextCue.title : "Chưa chọn tiết mục"}
        </div>
      </div>

      {/* COMPACT CENTER SWITCHER STRIP (148px): Slim CTA + Compact Clock Pill + Compact Đóng băng */}
      <div className="led-center-deck flex flex-col justify-center gap-2 p-2 rounded-xl bg-stage-card border border-stage-border">
        <button
          type="button"
          disabled={project.cues.length === 0}
          onClick={() => {
            showStore.triggerGo();
            void syncCueGoToBackend();
          }}
          title="Chuyển cảnh lên màn LED (Phím Space)"
          className="led-go-btn w-full min-h-[40px] px-2.5 py-2 rounded-lg bg-[#22C55E] hover:bg-[#4ADE80] disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.99] text-slate-950 font-black text-xs tracking-wide shadow-md shadow-emerald-950/60 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
        >
          <ArrowRightCircle className="w-4 h-4 flex-shrink-0" />
          <span>CHUYỂN CẢNH</span>
        </button>

        <div
          className={`led-countdown-box h-10 flex items-center justify-center px-2.5 rounded-lg bg-slate-950 border ${
            isAudioEnded
              ? "border-amber-500/80 bg-amber-950/20"
              : isWarningAmber
              ? "border-amber-500/70"
              : "border-slate-800"
          }`}
          title="Đồng hồ thời lượng còn lại"
        >
          <span
            className={`font-black font-mono tabular-nums tracking-tight ${
              isAudioEnded
                ? "text-xs text-amber-300"
                : clockLabel === "TĨNH"
                ? "text-xs text-slate-400"
                : isWarningAmber
                ? "text-lg text-amber-400"
                : "text-lg text-emerald-400"
            }`}
          >
            {clockLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            showStore.toggleFreeze();
            void syncFreezeBackend(showStore.getState().isFrozen);
          }}
          title="Giữ tĩnh khung hình đang chiếu (Chỉ bấm chuột)"
          className={`w-full min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs font-bold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            isFrozen
              ? "bg-cyan-400 text-slate-950 border-cyan-200 ring-2 ring-cyan-300"
              : "bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700"
          }`}
        >
          <Snowflake className="w-3.5 h-3.5 flex-shrink-0" />
          <span>Đóng băng</span>
        </button>
      </div>

      {/* RIGHT MONITOR: Đang chiếu */}
      <div className="led-monitor-card flex flex-col justify-between p-2 rounded-xl bg-stage-card border border-red-900/60 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-red-500" />
            <span className="text-xs font-extrabold uppercase tracking-wider text-red-400">
              Đang chiếu
            </span>
          </div>

          {hasScrubber && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  showStore.togglePlayback();
                  void syncLivePlaybackBackend(showStore.getState().isPlaying);
                }}
                aria-label={isPlaying ? "Tạm dừng" : "Tiếp tục"}
                title={isPlaying ? "Tạm dừng" : "Tiếp tục"}
                className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-emerald-400" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  showStore.restartLiveCue();
                  void syncRestartLiveCueBackend();
                }}
                aria-label="Phát lại"
                title="Phát lại từ đầu"
                className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-cyan-300" />
              </button>
            </div>
          )}
        </div>

        <div className="led-monitor-frame relative w-full max-w-[540px] mx-auto aspect-video rounded-lg overflow-hidden bg-black border border-red-900/60">
          <canvas
            ref={programCanvasRef}
            width={PREVIEW_CANVAS_WIDTH}
            height={PREVIEW_CANVAS_HEIGHT}
            aria-label="Khung giám sát Đang chiếu"
            className="w-full h-full block"
          />

          {/* Live Web / YouTube / Slides iframe layer */}
          {liveCue?.source.type === "web" &&
            liveWebEmbed?.valid &&
            liveWebEmbed.embedUrl && (
              <iframe
                key={`${liveCue.id}-${liveWebEmbed.embedUrl}`}
                src={liveWebEmbed.embedUrl}
                title={liveCue.title}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
                sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                className="absolute inset-0 w-full h-full border-0 bg-black"
              />
            )}
        </div>

        {hasScrubber ? (
          <div className="mt-1.5 flex items-center gap-2 font-mono text-[11px]">
            <span className="text-emerald-400 font-bold tabular-nums">
              {formatTimecode(elapsedSec)}
            </span>
            <div
              onClick={(e) => {
                if (isPairedWithAudio || liveDurationMs <= 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(
                  0,
                  Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
                );
                showStore.seekLiveCue(Math.round(ratio * liveDurationMs));
              }}
              className={`flex-1 h-2 rounded-full overflow-hidden bg-slate-900 border border-slate-800 ${
                isPairedWithAudio ? "" : "cursor-pointer"
              }`}
            >
              <svg
                viewBox="0 0 100 8"
                preserveAspectRatio="none"
                className="w-full h-full block"
              >
                <rect
                  x="0"
                  y="0"
                  width={progressPct}
                  height="8"
                  className={
                    isWarningAmber || isAudioEnded
                      ? "fill-amber-400"
                      : "fill-emerald-400"
                  }
                />
              </svg>
            </div>
            <span className="text-slate-400 tabular-nums">
              -{formatTimecode(remainingSec)}
            </span>
          </div>
        ) : (
          <div className="mt-1.5 text-xs font-semibold text-slate-200 truncate text-center">
            {liveCue
              ? `${liveCue.title} • ${staticTypeSuffix}`
              : "Chưa phát tiết mục"}
          </div>
        )}
      </div>
    </section>
  );
};

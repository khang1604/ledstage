import React, { useEffect, useRef } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  ArrowRightCircle,
  Snowflake,
  Settings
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
import { getProjectorCanvas } from "../services/projectorPopup";
import {
  subscribeTauriPreviewFrames,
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
  const isPlaying = useShowStore((s) => s.isPlaying);
  const isFrozen = useShowStore((s) => s.isFrozen);
  const liveElapsedMs = useShowStore((s) => s.liveElapsedMs);
  const liveDurationMs = useShowStore((s) => s.liveDurationMs);
  const pairedSongPhase = useShowStore((s) => s.pairedSongPhase);
  const pairedSongDurationSec = useShowStore((s) => s.pairedSongDurationSec);
  const pairedSongRemainingSec = useShowStore((s) => s.pairedSongRemainingSec);

  const liveCue = project.cues.find((c) => c.id === liveCueId) ?? null;
  const nextCue = project.cues.find((c) => c.id === nextCueId) ?? null;

  const isPairedWithAudio = Boolean(liveCue && liveCue.linkedAudioSlotId !== null);
  const hasScrubber = cueHasTimelineScrubber(liveCue);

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
    return subscribeTauriPreviewFrames();
  }, []);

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
        masterMuted: snap.project.masterMuted,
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

      const projectorCanvas = getProjectorCanvas();
      if (projectorCanvas) {
        const projCtx = projectorCanvas.getContext("2d");
        if (projCtx) {
          renderProgramComposite(
            projCtx,
            projectorCanvas.width,
            projectorCanvas.height,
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
    liveCue?.source.type === "image" ? "ẢNH TĨNH" : "TRỰC TIẾP";

  return (
    <section
      aria-label="Khu vực giám sát Kế tiếp, Chuyển cảnh và Đang chiếu"
      className="led-tier-top grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_224px_minmax(0,1fr)] gap-2.5 px-3.5 py-2.5 bg-stage-surface/70 border-b border-stage-border flex-shrink-0"
    >
      {/* LEFT MONITOR: Kế tiếp (16:9 ~92% width, zero black sidebars) */}
      <div className="led-monitor-card flex flex-col justify-between p-2.5 rounded-xl bg-stage-card border border-stage-border min-w-0">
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

        <div className="led-monitor-frame w-[92%] max-w-[440px] mx-auto aspect-video rounded-lg overflow-hidden bg-black border border-slate-800">
          <canvas
            ref={previewCanvasRef}
            width={PREVIEW_CANVAS_WIDTH}
            height={PREVIEW_CANVAS_HEIGHT}
            aria-label="Khung xem trước Kế tiếp"
            className="w-full h-full block"
          />
        </div>

        <div className="mt-1.5 text-xs font-semibold text-slate-200 truncate text-center">
          {nextCue ? nextCue.title : "Chưa chọn tiết mục"}
        </div>
      </div>

      {/* CENTER SWITCHER STRIP: Single Green CTA + Oversized Clock + Mouse-Only Đóng băng */}
      <div className="led-center-deck flex flex-col justify-between gap-2.5 p-3 rounded-xl bg-stage-card border border-stage-border">
        <button
          type="button"
          onClick={() => {
            showStore.triggerGo();
            void syncCueGoToBackend();
          }}
          title="Chuyển cảnh lên màn LED (Phím Space)"
          className="led-go-btn w-full min-h-[52px] px-3 py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#4ADE80] active:scale-[0.99] text-slate-950 font-black text-sm tracking-wide shadow-lg shadow-emerald-950/70 flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          <ArrowRightCircle className="w-5 h-5 flex-shrink-0" />
          <span>CHUYỂN CẢNH</span>
        </button>

        <div
          className={`led-countdown-box flex-1 flex items-center justify-center px-3 py-2.5 rounded-xl bg-slate-950 border ${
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
                ? "text-lg text-amber-300"
                : clockLabel === "TĨNH"
                ? "text-xl text-slate-400"
                : isWarningAmber
                ? "text-2xl sm:text-3xl text-amber-400"
                : "text-2xl sm:text-3xl text-emerald-400"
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
          className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            isFrozen
              ? "bg-cyan-400 text-slate-950 border-cyan-200 ring-2 ring-cyan-300"
              : "bg-slate-900 hover:bg-slate-800 text-slate-200 border-slate-700"
          }`}
        >
          <Snowflake className="w-4 h-4 flex-shrink-0" />
          <span>Đóng băng</span>
        </button>
      </div>

      {/* RIGHT MONITOR: Đang chiếu (16:9 ~92% width, hides 00:00 scrub bar on static images) */}
      <div className="led-monitor-card flex flex-col justify-between p-2.5 rounded-xl bg-stage-card border border-red-900/60 min-w-0">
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

        <div className="led-monitor-frame w-[92%] max-w-[440px] mx-auto aspect-video rounded-lg overflow-hidden bg-black border border-red-900/60">
          <canvas
            ref={programCanvasRef}
            width={PREVIEW_CANVAS_WIDTH}
            height={PREVIEW_CANVAS_HEIGHT}
            aria-label="Khung giám sát Đang chiếu"
            className="w-full h-full block"
          />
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

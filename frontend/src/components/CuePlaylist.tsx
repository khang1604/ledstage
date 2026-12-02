import React, { useEffect, useState } from "react";
import {
  Film,
  Image as ImageIcon,
  Camera,
  Monitor,
  Radio,
  Globe,
  Music,
  Settings,
  Plus,
  UploadCloud,
  X
} from "lucide-react";
import type { DeckSummary } from "@event-suite/protocol";
import {
  MIME_DRAG_LED_CUE,
  MIME_DRAG_PLAYMUSIC_SLOT
} from "../constants/stageTheme";
import {
  hasLiveStream,
  subscribeLiveStreams
} from "../features/canvas/liveStreamRegistry";
import {
  formatTimecode,
  getCueEffectiveDurationMs
} from "../stores/showEngineHelpers";
import type { CueItem, CueSourceType } from "../types/show";

export interface CuePlaylistProps {
  cues: CueItem[];
  playMusicDecks: DeckSummary[];
  liveCueId: string | null;
  nextCueId: string | null;
  onSelectNext: (cueId: string) => void;
  onJumpLive: (cueId: string) => void;
  onEditCue: (cueId: string) => void;
  onMoveCueToIndex: (cueId: string, targetIndex: number) => void;
  onPairCueAudio: (
    cueId: string,
    slotId: number | null,
    label: string | null
  ) => void;
  onAttachLocalMedia: (cueId: string, file: File) => void;
  onBatchDropMediaFiles: (files: File[]) => void;
  onAddNewCue: () => void;
}

function renderSourceIcon(type: CueSourceType): React.ReactNode {
  switch (type) {
    case "video":
      return <Film className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" />;
    case "image":
      return <ImageIcon className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />;
    case "capture_card":
      return <Camera className="w-3.5 h-3.5 text-purple-400 flex-shrink-0" />;
    case "screen":
      return <Monitor className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />;
    case "ndi":
      return <Radio className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />;
    case "web":
      return <Globe className="w-3.5 h-3.5 text-indigo-400 flex-shrink-0" />;
  }
}

function getSourceDurationText(cue: CueItem, pairedDeck?: DeckSummary): string {
  if (pairedDeck && (pairedDeck.durationSeconds ?? 0) > 0) {
    return formatTimecode(pairedDeck.durationSeconds ?? 0);
  }
  if (cue.source.type === "video") {
    const durMs = getCueEffectiveDurationMs(cue);
    return durMs > 0 ? formatTimecode(durMs / 1000) : "Video";
  }
  if (cue.source.type === "image") {
    return "Tĩnh";
  }
  return "Trực tiếp";
}

export const CuePlaylist: React.FC<CuePlaylistProps> = ({
  cues,
  playMusicDecks,
  liveCueId,
  nextCueId,
  onSelectNext,
  onJumpLive,
  onEditCue,
  onMoveCueToIndex,
  onPairCueAudio,
  onAttachLocalMedia,
  onBatchDropMediaFiles,
  onAddNewCue
}) => {
  const [dragTarget, setDragTarget] = useState<{
    cueId: string;
    mode: "reorder" | "pair";
  } | null>(null);
  const [isContainerFileDrag, setIsContainerFileDrag] = useState(false);
  const [, setStreamTick] = useState(0);

  useEffect(() => {
    return subscribeLiveStreams(() => setStreamTick((n) => n + 1));
  }, []);

  const deckById = new Map<number, DeckSummary>(
    playMusicDecks.map((d) => [d.id, d])
  );

  const handleContainerDragOver = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types);
    if (
      types.includes("Files") &&
      !types.includes(MIME_DRAG_LED_CUE) &&
      !types.includes(MIME_DRAG_PLAYMUSIC_SLOT)
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setIsContainerFileDrag(true);
    }
  };

  const handleContainerDrop = (e: React.DragEvent) => {
    setIsContainerFileDrag(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      e.preventDefault();
      onBatchDropMediaFiles(Array.from(e.dataTransfer.files));
    }
  };

  return (
    <section
      aria-label="Kịch bản"
      onDragOver={handleContainerDragOver}
      onDragLeave={() => setIsContainerFileDrag(false)}
      onDrop={handleContainerDrop}
      className={`h-full min-h-0 flex flex-col rounded-xl bg-stage-surface border overflow-hidden transition-colors ${
        isContainerFileDrag
          ? "border-blue-400 ring-2 ring-blue-500/60"
          : "border-stage-border"
      }`}
    >
      {/* Minimal Header: KỊCH BẢN (N) + [+ Thêm] */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-stage-border bg-slate-950/60 flex-shrink-0">
        <div className="flex items-center gap-1.5">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-100">
            KỊCH BẢN
          </h2>
          <span className="px-1.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[10px] font-mono font-bold">
            {cues.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onAddNewCue}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Thêm</span>
        </button>
      </div>

      {/* 2–3 Column Draggable Cue Card Grid */}
      {cues.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2.5">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-blue-400">
            <UploadCloud className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-bold text-slate-200">
              Show đang trống — Chưa có tiết mục nào
            </p>
            <p className="text-[11px] text-slate-400 max-w-xs">
              Kéo thả nhiều file Video / Ảnh từ máy tính vào đây để tạo nhanh kịch bản, hoặc bấm nút bên dưới để thêm nguồn Web, Quay cửa sổ, Camera.
            </p>
          </div>
          <button
            type="button"
            onClick={onAddNewCue}
            className="mt-1 inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm tiết mục</span>
          </button>
        </div>
      ) : (
        <div className="cue-card-container flex-1 min-h-0 overflow-y-auto p-2.5">
          <div className="cue-card-grid">
            {cues.map((cue, index) => {
              const isLive = cue.id === liveCueId;
              const isNext = cue.id === nextCueId && !isLive;
              const pairedDeck =
                cue.linkedAudioSlotId !== null
                  ? deckById.get(cue.linkedAudioSlotId)
                  : undefined;
              const pairedLabel =
                cue.linkedAudioSlotId !== null
                  ? pairedDeck?.label ||
                    cue.linkedAudioLabel ||
                    `Bài #${cue.linkedAudioSlotId}`
                  : null;

              const activeDropMode =
                dragTarget?.cueId === cue.id ? dragTarget.mode : null;

              const borderClass =
                activeDropMode === "pair"
                  ? "border-emerald-400 ring-2 ring-emerald-400 bg-emerald-950/30"
                  : activeDropMode === "reorder"
                  ? "border-blue-400 ring-2 ring-blue-400 bg-blue-950/30"
                  : isLive
                  ? "border-red-500 ring-1 ring-red-500/70 bg-red-950/25"
                  : isNext
                  ? "border-amber-400 ring-1 ring-amber-400/50 bg-amber-950/20"
                  : "border-stage-border bg-stage-card hover:border-slate-600 hover:bg-slate-900/80";

              return (
                <div
                  key={cue.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(MIME_DRAG_LED_CUE, cue.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    const types = Array.from(e.dataTransfer.types);
                    if (types.includes(MIME_DRAG_PLAYMUSIC_SLOT)) {
                      e.dataTransfer.dropEffect = "link";
                      setDragTarget({ cueId: cue.id, mode: "pair" });
                    } else {
                      e.dataTransfer.dropEffect = "move";
                      setDragTarget({ cueId: cue.id, mode: "reorder" });
                    }
                  }}
                  onDragLeave={() => {
                    if (dragTarget?.cueId === cue.id) {
                      setDragTarget(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragTarget(null);

                    const rawSlot = e.dataTransfer.getData(
                      MIME_DRAG_PLAYMUSIC_SLOT
                    );
                    if (rawSlot) {
                      try {
                        const parsed = JSON.parse(rawSlot) as {
                          slotId?: number;
                          label?: string;
                        };
                        if (
                          typeof parsed.slotId === "number" &&
                          parsed.slotId >= 1
                        ) {
                          onPairCueAudio(
                            cue.id,
                            parsed.slotId,
                            parsed.label ?? null
                          );
                        }
                      } catch {
                        // Ignore malformed drag data
                      }
                      return;
                    }

                    const draggedCueId =
                      e.dataTransfer.getData(MIME_DRAG_LED_CUE);
                    if (draggedCueId && draggedCueId !== cue.id) {
                      onMoveCueToIndex(draggedCueId, index);
                      return;
                    }

                    const file = e.dataTransfer.files?.[0];
                    if (file) {
                      e.stopPropagation();
                      onAttachLocalMedia(cue.id, file);
                    }
                  }}
                  onClick={() => onSelectNext(cue.id)}
                  onDoubleClick={() => onJumpLive(cue.id)}
                  className={`group relative flex flex-col justify-between gap-2 p-2.5 rounded-xl border transition-all cursor-pointer select-none ${borderClass}`}
                >
                  {/* Top Row: #STT + Live Dot + Keymap Badge | Hover Settings Gear */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.5 rounded bg-slate-900 text-slate-200 border border-slate-700/80 text-[11px] font-mono font-black">
                        #{index + 1}
                      </span>
                      {isLive && (
                        <span
                          title="Đang chiếu"
                          className="w-2 h-2 rounded-full bg-red-500 flex-shrink-0"
                        />
                      )}
                      {cue.keymap && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-950 text-blue-300 border border-slate-700 text-[10px] font-mono font-extrabold">
                          {cue.keymap}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditCue(cue.id);
                      }}
                      aria-label={`Sửa ${cue.title}`}
                      title="Sửa tiết mục"
                      className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 opacity-50 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Title (max 2 lines) */}
                  <div className="min-h-[2.25rem] flex items-center">
                    <span className="text-xs sm:text-[13px] font-bold leading-snug text-slate-100 line-clamp-2">
                      {cue.title}
                    </span>
                  </div>

                  {/* Bottom Metadata + Optional Paired Song Chip */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        {renderSourceIcon(cue.source.type)}
                        <span>{getSourceDurationText(cue, pairedDeck)}</span>
                      </span>
                      {(cue.source.type === "screen" ||
                        cue.source.type === "capture_card") &&
                        hasLiveStream(cue.id) && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-sans font-bold text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            Đang thu
                          </span>
                        )}
                    </div>

                    {pairedLabel && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center justify-between gap-1 px-2 py-1 rounded-lg bg-emerald-950/60 border border-emerald-800/60 text-[11px] text-emerald-200"
                      >
                        <span className="inline-flex items-center gap-1 min-w-0">
                          <Music className="w-3 h-3 text-emerald-400 flex-shrink-0" />
                          <span className="truncate font-semibold">
                            {pairedLabel}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => onPairCueAudio(cue.id, null, null)}
                          aria-label="Gỡ nhạc đi kèm"
                          title="Gỡ nhạc đi kèm"
                          className="p-0.5 rounded text-emerald-300/70 hover:text-white hover:bg-emerald-900 opacity-60 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer flex-shrink-0"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};

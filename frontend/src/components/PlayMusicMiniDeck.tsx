import React, { useMemo } from "react";
import { Music2, Play, Pause, OctagonX } from "lucide-react";
import type { DeckSummary } from "@event-suite/protocol";
import {
  MIME_DRAG_PLAYMUSIC_SLOT,
  STAGE_COLOR_STYLES
} from "../constants/stageTheme";
import { formatTimecode } from "../stores/showEngineHelpers";
import type { CueItem } from "../types/show";
import {
  filterLoadedPlayMusicDecks,
  getCollidingPlayMusicSlotIds
} from "../utils/keymapGuard";

export interface PlayMusicMiniDeckProps {
  connected: boolean;
  decks: DeckSummary[];
  cues: CueItem[];
  onTriggerDeck: (
    slotId: number,
    action: "play" | "pause" | "stop" | "toggle"
  ) => void;
  onPanicAudio: () => void;
  onReconnect: () => void;
}

export const PlayMusicMiniDeck: React.FC<PlayMusicMiniDeckProps> = ({
  connected,
  decks,
  cues,
  onTriggerDeck,
  onPanicAudio,
  onReconnect
}) => {
  // Strictly show ONLY loaded or playing tracks — hide all empty slots (Slot 4..20)
  const loadedDecks = useMemo(() => filterLoadedPlayMusicDecks(decks), [decks]);

  const collidingSlotIds = useMemo(
    () => getCollidingPlayMusicSlotIds(cues, loadedDecks),
    [cues, loadedDecks]
  );

  const pairedCueIndexBySlot = useMemo(() => {
    const map = new Map<number, number[]>();
    cues.forEach((cue, idx) => {
      if (cue.linkedAudioSlotId !== null) {
        const list = map.get(cue.linkedAudioSlotId) ?? [];
        list.push(idx + 1);
        map.set(cue.linkedAudioSlotId, list);
      }
    });
    return map;
  }, [cues]);

  return (
    <section
      aria-label="Danh sách bài nhạc PlayMusic"
      className="h-full min-h-0 flex flex-col rounded-xl bg-stage-surface border border-stage-border overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-stage-border bg-slate-950/60 flex-shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Music2 className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-100">
            PLAYMUSIC
          </h2>
          {connected && (
            <span className="px-1.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[10px] font-mono font-bold">
              {loadedDecks.length}
            </span>
          )}
        </div>

        {connected && loadedDecks.length > 0 && (
          <button
            type="button"
            onClick={onPanicAudio}
            title="Dừng toàn bộ nhạc PlayMusic"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-950/80 hover:bg-rose-900 text-rose-200 border border-rose-700/60 text-[11px] font-bold cursor-pointer flex-shrink-0"
          >
            <OctagonX className="w-3.5 h-3.5" />
            <span>Dừng</span>
          </button>
        )}
      </div>

      {!connected ? (
        <div className="flex-1 flex flex-col items-center justify-center p-5 text-center gap-2">
          <span className="text-xs font-semibold text-slate-400">
            Chưa kết nối PlayMusic
          </span>
          <button
            type="button"
            onClick={onReconnect}
            className="px-3 py-1.5 rounded-lg bg-stage-card hover:bg-slate-800 text-xs font-bold text-blue-300 border border-stage-border cursor-pointer"
          >
            Kết nối lại
          </button>
        </div>
      ) : loadedDecks.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-5 text-center text-xs text-slate-400">
          Chưa có bài nhạc nào được nạp bên PlayMusic.
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1.5">
          {loadedDecks.map((deck) => {
            const style =
              STAGE_COLOR_STYLES[deck.color] ?? STAGE_COLOR_STYLES.slate;
            const isPlaying = deck.status === "playing";
            const isColliding = collidingSlotIds.has(deck.id);
            const pairedIndices = pairedCueIndexBySlot.get(deck.id) ?? [];

            return (
              <div
                key={deck.id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    MIME_DRAG_PLAYMUSIC_SLOT,
                    JSON.stringify({ slotId: deck.id, label: deck.label })
                  );
                  e.dataTransfer.effectAllowed = "copyLink";
                }}
                onClick={() => onTriggerDeck(deck.id, "toggle")}
                title="Bấm để Phát/Dừng • Kéo thả vào thẻ Kịch bản để ghép nhạc"
                className={`min-h-[48px] px-2.5 py-2 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                  style.border
                } ${style.bg} ${
                  isPlaying
                    ? "ring-1 ring-emerald-400 bg-slate-900/95"
                    : "hover:bg-slate-900/80"
                }`}
              >
                <div className="min-w-0 flex-1 flex flex-col gap-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-black ${style.badge}`}
                    >
                      #{deck.id}
                    </span>
                    {deck.keymap && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-950 text-slate-200 border border-slate-700 text-[10px] font-mono font-bold">
                        {deck.keymap}
                      </span>
                    )}
                    {isColliding && (
                      <span
                        title="Phím này đang ưu tiên cho thẻ Kịch bản LED (vẫn bấm chuột phát nhạc được)"
                        className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/50 text-[10px] font-bold"
                      >
                        Trùng
                      </span>
                    )}
                    {pairedIndices.map((cueNum) => (
                      <span
                        key={cueNum}
                        className="px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-700/60 text-[10px] font-bold"
                      >
                        Nhóm #{cueNum}
                      </span>
                    ))}
                  </div>

                  <div className="shrink-0 leading-snug text-xs font-bold text-slate-100 truncate">
                    {deck.label || `Bài ${deck.id}`}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {(isPlaying || (deck.durationSeconds ?? 0) > 0) && (
                    <span
                      className={`text-[11px] font-mono tabular-nums font-bold ${
                        isPlaying ? "text-emerald-400" : "text-slate-400"
                      }`}
                    >
                      {isPlaying
                        ? `-${formatTimecode(deck.remainingSeconds)}`
                        : formatTimecode(deck.durationSeconds ?? 0)}
                    </span>
                  )}
                  <span
                    className={`p-1.5 rounded-lg ${
                      isPlaying
                        ? "bg-amber-400 text-slate-950"
                        : "bg-slate-800 text-slate-200"
                    }`}
                  >
                    {isPlaying ? (
                      <Pause className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

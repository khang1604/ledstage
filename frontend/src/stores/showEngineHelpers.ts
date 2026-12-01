import { PAIRED_AUDIO_STOP_FADE_MS } from "../constants/stageTheme";
import type { CueItem } from "../types/show";

export type OutgoingAudioCommand = {
  type: "audio.deck.command";
  action: "play" | "pause" | "stop" | "toggle" | "restart";
  slotId: number;
  fadeMs?: number;
};

export function cueHasEffectiveAudio(cue: CueItem | null | undefined): boolean {
  if (!cue) return false;
  if (cue.source.type !== "video") return false;
  if (cue.source.hasAudio === false) return false;
  if (cue.muted || cue.volume <= 0) return false;
  return true;
}

export function cueHasTimelineScrubber(cue: CueItem | null | undefined): boolean {
  if (!cue) return false;
  if (cue.linkedAudioSlotId !== null) return true;
  return cue.source.type === "video";
}

export function getCueEffectiveDurationMs(cue: CueItem | null | undefined): number {
  if (!cue) return 0;
  let rawDuration = 0;
  if (cue.source.type === "video" || cue.source.type === "image") {
    rawDuration = cue.source.durationMs ?? 0;
  }
  const endMs =
    cue.outPointMs !== null && cue.outPointMs > cue.inPointMs
      ? cue.outPointMs
      : rawDuration;
  if (endMs <= cue.inPointMs) return 0;
  return endMs - cue.inPointMs;
}

export function formatTimecode(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;

  if (hours > 0) {
    return `${hours.toString().padStart(2, "0")}:${minutes
      .toString()
      .padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
  }

  return `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;
}

export function computeNextSequentialCueId(
  cues: CueItem[],
  currentCueId: string | null
): string | null {
  if (cues.length === 0) return null;
  if (!currentCueId) return cues[0]?.id ?? null;
  const idx = cues.findIndex((item) => item.id === currentCueId);
  if (idx < 0) return cues[0]?.id ?? null;
  const nextIdx = (idx + 1) % cues.length;
  return cues[nextIdx]?.id ?? null;
}

/**
 * Builds atomic PlayMusic commands when transitioning from prevCue -> nextCue:
 * 1. Smoothly stops (fadeMs: 600) previous cue's paired song if switching to a different cue/song.
 * 2. Atomically starts/restarts ("restart" from cueInSeconds at 0ms) next cue's paired song.
 */
export function computePairedAudioTransitionCommands(
  prevLinkedSlotId: number | null,
  nextLinkedSlotId: number | null
): OutgoingAudioCommand[] {
  const commands: OutgoingAudioCommand[] = [];

  if (prevLinkedSlotId !== null && prevLinkedSlotId !== nextLinkedSlotId) {
    commands.push({
      type: "audio.deck.command",
      action: "stop",
      slotId: prevLinkedSlotId,
      fadeMs: PAIRED_AUDIO_STOP_FADE_MS
    });
  }

  if (nextLinkedSlotId !== null) {
    commands.push({
      type: "audio.deck.command",
      action: "restart",
      slotId: nextLinkedSlotId,
      fadeMs: 0
    });
  }

  return commands;
}

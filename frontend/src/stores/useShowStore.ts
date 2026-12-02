import { useSyncExternalStore } from "react";
import type { DeckSummary } from "@event-suite/protocol";
import { createEmptyShowProject } from "../data/demoShow";
import type {
  CueItem,
  OutputConfig,
  ShowProject,
  TransitionSpec
} from "../types/show";
import {
  computeNextSequentialCueId,
  computePairedAudioTransitionCommands,
  getCueEffectiveDurationMs,
  type OutgoingAudioCommand
} from "./showEngineHelpers";

export type PairedSongPhase =
  | "none"
  | "starting"
  | "playing"
  | "paused"
  | "ended";

export interface ShowEngineState {
  project: ShowProject;
  liveCueId: string | null;
  nextCueId: string | null;
  previousCueId: string | null;
  activeTransition: TransitionSpec | null;
  transitionProgress: number;
  isPlaying: boolean;
  isFrozen: boolean;
  liveElapsedMs: number;
  liveDurationMs: number;
  pairedSongPhase: PairedSongPhase;
  pairedSongDurationSec: number;
  pairedSongRemainingSec: number;
}

type StoreListener = () => void;
type AudioCommandListener = (command: OutgoingAudioCommand) => void;

function createInitialState(
  project: ShowProject = createEmptyShowProject()
): ShowEngineState {
  const firstCue = project.cues[0] ?? null;
  const secondCue = project.cues[1] ?? firstCue;

  return {
    project,
    liveCueId: firstCue?.id ?? null,
    nextCueId: secondCue?.id ?? null,
    previousCueId: null,
    activeTransition: null,
    transitionProgress: 1,
    isPlaying: Boolean(firstCue),
    isFrozen: false,
    liveElapsedMs: 0,
    liveDurationMs: getCueEffectiveDurationMs(firstCue),
    pairedSongPhase: firstCue?.linkedAudioSlotId ? "starting" : "none",
    pairedSongDurationSec: 0,
    pairedSongRemainingSec: 0
  };
}

class ShowStore {
  private state: ShowEngineState = createInitialState();
  private listeners = new Set<StoreListener>();
  private audioListeners = new Set<AudioCommandListener>();
  private knownDecks = new Map<number, DeckSummary>();

  public getState = (): ShowEngineState => this.state;

  public subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public onAudioCommand = (listener: AudioCommandListener): (() => void) => {
    this.audioListeners.add(listener);
    return () => {
      this.audioListeners.delete(listener);
    };
  };

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private emitAudioCommands(commands: OutgoingAudioCommand[]): void {
    for (const cmd of commands) {
      for (const listener of this.audioListeners) {
        listener(cmd);
      }
    }
  }

  public resetWithProject = (project: ShowProject): void => {
    this.knownDecks.clear();
    this.state = createInitialState(project);
    this.emit();
  };

  public updateProjectMeta = (
    patch: Partial<Pick<ShowProject, "name" | "masterVolume" | "masterMuted">>
  ): void => {
    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        ...patch,
        updatedAt: new Date().toISOString()
      }
    };
    this.emit();
  };

  public configureOutput = (output: OutputConfig): void => {
    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        output,
        updatedAt: new Date().toISOString()
      }
    };
    this.emit();
  };

  public selectNextCue = (cueId: string): void => {
    const exists = this.state.project.cues.some((c) => c.id === cueId);
    if (!exists) return;
    this.state = { ...this.state, nextCueId: cueId };
    this.emit();
  };

  public selectRelativeNextCue = (delta: -1 | 1): void => {
    const { cues } = this.state.project;
    if (cues.length === 0) return;
    const currentIdx = cues.findIndex((c) => c.id === this.state.nextCueId);
    const baseIdx = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx = (baseIdx + delta + cues.length) % cues.length;
    const target = cues[nextIdx];
    if (!target) return;
    this.state = { ...this.state, nextCueId: target.id };
    this.emit();
  };

  public triggerGo = (): void => {
    const targetId =
      this.state.nextCueId ?? this.state.project.cues[0]?.id ?? null;
    if (!targetId) return;
    this.promoteCueToLive(targetId);
  };

  public jumpToCue = (cueId: string): void => {
    const exists = this.state.project.cues.some((c) => c.id === cueId);
    if (!exists) return;
    this.promoteCueToLive(cueId);
  };

  private promoteCueToLive(targetCueId: string): void {
    const { cues } = this.state.project;
    const prevCue = cues.find((c) => c.id === this.state.liveCueId) ?? null;
    const targetCue = cues.find((c) => c.id === targetCueId) ?? null;
    if (!targetCue) return;

    const followingCueId = computeNextSequentialCueId(cues, targetCueId);
    const transition = targetCue.transition;
    const instantCut =
      transition.kind === "cut" || transition.durationMs <= 0;

    const audioCommands = computePairedAudioTransitionCommands(
      prevCue?.linkedAudioSlotId ?? null,
      targetCue.linkedAudioSlotId
    );

    const pairedSlotId = targetCue.linkedAudioSlotId;
    const knownDeck =
      pairedSlotId !== null ? this.knownDecks.get(pairedSlotId) : undefined;
    const initialSongDur =
      pairedSlotId !== null
        ? knownDeck?.durationSeconds ?? knownDeck?.remainingSeconds ?? 0
        : 0;

    this.state = {
      ...this.state,
      previousCueId: instantCut ? null : this.state.liveCueId,
      liveCueId: targetCue.id,
      nextCueId: followingCueId,
      activeTransition: instantCut ? null : transition,
      transitionProgress: instantCut ? 1 : 0,
      isPlaying: true,
      isFrozen: false,
      liveElapsedMs: 0,
      liveDurationMs: getCueEffectiveDurationMs(targetCue),
      pairedSongPhase: pairedSlotId !== null ? "starting" : "none",
      pairedSongDurationSec: initialSongDur,
      pairedSongRemainingSec: initialSongDur
    };

    this.emit();
    this.emitAudioCommands(audioCommands);
  }

  public toggleFreeze = (): void => {
    this.state = {
      ...this.state,
      isFrozen: !this.state.isFrozen
    };
    this.emit();
  };

  public togglePlayback = (): void => {
    const nextIsPlaying = !this.state.isPlaying;
    const liveCue =
      this.state.project.cues.find((c) => c.id === this.state.liveCueId) ?? null;
    const pairedSlotId = liveCue?.linkedAudioSlotId ?? null;
    const commands: OutgoingAudioCommand[] = [];

    let nextSongPhase = this.state.pairedSongPhase;
    let nextSongRem = this.state.pairedSongRemainingSec;

    if (pairedSlotId !== null) {
      if (!nextIsPlaying) {
        nextSongPhase = "paused";
        commands.push({
          type: "audio.deck.command",
          action: "pause",
          slotId: pairedSlotId,
          fadeMs: 200
        });
      } else if (this.state.pairedSongPhase === "ended") {
        nextSongPhase = "starting";
        nextSongRem = this.state.pairedSongDurationSec;
        commands.push({
          type: "audio.deck.command",
          action: "restart",
          slotId: pairedSlotId,
          fadeMs: 0
        });
      } else {
        nextSongPhase = "playing";
        commands.push({
          type: "audio.deck.command",
          action: "play",
          slotId: pairedSlotId,
          fadeMs: 200
        });
      }
    }

    this.state = {
      ...this.state,
      isPlaying: nextIsPlaying,
      isFrozen: false,
      pairedSongPhase: nextSongPhase,
      pairedSongRemainingSec: nextSongRem
    };
    this.emit();
    this.emitAudioCommands(commands);
  };

  public restartLiveCue = (): void => {
    const liveCue =
      this.state.project.cues.find((c) => c.id === this.state.liveCueId) ?? null;
    const pairedSlotId = liveCue?.linkedAudioSlotId ?? null;
    const commands: OutgoingAudioCommand[] = [];

    if (pairedSlotId !== null) {
      commands.push({
        type: "audio.deck.command",
        action: "restart",
        slotId: pairedSlotId,
        fadeMs: 0
      });
    }

    this.state = {
      ...this.state,
      liveElapsedMs: 0,
      isPlaying: true,
      isFrozen: false,
      pairedSongPhase: pairedSlotId !== null ? "starting" : "none",
      pairedSongRemainingSec:
        pairedSlotId !== null ? this.state.pairedSongDurationSec : 0
    };
    this.emit();
    this.emitAudioCommands(commands);
  };

  public seekLiveCue = (elapsedMs: number): void => {
    const clamped = Math.max(
      0,
      this.state.liveDurationMs > 0
        ? Math.min(this.state.liveDurationMs, elapsedMs)
        : elapsedMs
    );
    this.state = { ...this.state, liveElapsedMs: clamped };
    this.emit();
  };

  /**
   * Syncs Audio Master Clock from PlayMusic's live deck summaries.
   * When a paired song finishes naturally (playing -> idle), transitions to "ended" ("HẾT NHẠC")
   * while keeping LED visual seamlessly looping until the operator presses Space.
   */
  public syncPlayMusicDecks = (decks: DeckSummary[]): void => {
    this.knownDecks.clear();
    for (const d of decks) {
      this.knownDecks.set(d.id, d);
    }

    const liveCue =
      this.state.project.cues.find((c) => c.id === this.state.liveCueId) ?? null;
    const pairedSlotId = liveCue?.linkedAudioSlotId ?? null;
    if (pairedSlotId === null) {
      if (this.state.pairedSongPhase !== "none") {
        this.state = {
          ...this.state,
          pairedSongPhase: "none",
          pairedSongDurationSec: 0,
          pairedSongRemainingSec: 0
        };
        this.emit();
      }
      return;
    }

    const deck = this.knownDecks.get(pairedSlotId);
    if (!deck) return;

    const resolvedDuration =
      deck.durationSeconds && deck.durationSeconds > 0
        ? deck.durationSeconds
        : Math.max(this.state.pairedSongDurationSec, deck.remainingSeconds);

    let nextPhase = this.state.pairedSongPhase;
    let nextRem = this.state.pairedSongRemainingSec;
    let nextIsPlaying = this.state.isPlaying;

    if (deck.status === "playing") {
      nextPhase = "playing";
      nextRem = deck.remainingSeconds;
      nextIsPlaying = true;
    } else if (deck.status === "paused") {
      nextPhase = "paused";
      nextRem = deck.remainingSeconds;
      nextIsPlaying = false;
    } else if (deck.status === "idle") {
      if (this.state.pairedSongPhase === "playing") {
        nextPhase = "ended";
        nextRem = 0;
        nextIsPlaying = true;
      } else if (this.state.pairedSongPhase === "starting") {
        nextRem = resolvedDuration;
      }
    }

    if (
      nextPhase !== this.state.pairedSongPhase ||
      Math.abs(nextRem - this.state.pairedSongRemainingSec) > 0.02 ||
      Math.abs(resolvedDuration - this.state.pairedSongDurationSec) > 0.02 ||
      nextIsPlaying !== this.state.isPlaying
    ) {
      this.state = {
        ...this.state,
        pairedSongPhase: nextPhase,
        pairedSongDurationSec: resolvedDuration,
        pairedSongRemainingSec: nextRem,
        isPlaying: nextIsPlaying
      };
      this.emit();
    }
  };

  public pairCueWithAudio = (
    cueId: string,
    slotId: number | null,
    label: string | null = null
  ): void => {
    const knownLabel =
      slotId !== null
        ? label ?? this.knownDecks.get(slotId)?.label ?? `Bài #${slotId}`
        : null;

    const cues = this.state.project.cues.map((c) =>
      c.id === cueId
        ? {
            ...c,
            linkedAudioSlotId: slotId,
            linkedAudioLabel: knownLabel
          }
        : c
    );

    const isUpdatingLive = cueId === this.state.liveCueId;
    const knownDeck = slotId !== null ? this.knownDecks.get(slotId) : undefined;
    const dur =
      slotId !== null
        ? knownDeck?.durationSeconds ?? knownDeck?.remainingSeconds ?? 0
        : 0;

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        cues,
        updatedAt: new Date().toISOString()
      },
      ...(isUpdatingLive
        ? {
            pairedSongPhase:
              slotId === null
                ? "none"
                : knownDeck?.status === "playing"
                ? "playing"
                : "starting",
            pairedSongDurationSec: dur,
            pairedSongRemainingSec:
              knownDeck?.status === "playing" ? knownDeck.remainingSeconds : dur
          }
        : {})
    };
    this.emit();
  };

  public addCue = (cue: CueItem): void => {
    const cues = [...this.state.project.cues, cue];
    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        cues,
        updatedAt: new Date().toISOString()
      },
      nextCueId: this.state.nextCueId ?? cue.id
    };
    this.emit();
  };

  public updateCue = (cueId: string, patch: Partial<CueItem>): void => {
    const cues = this.state.project.cues.map((item) =>
      item.id === cueId ? { ...item, ...patch } : item
    );
    const updatedLive =
      cueId === this.state.liveCueId
        ? cues.find((c) => c.id === cueId) ?? null
        : null;

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        cues,
        updatedAt: new Date().toISOString()
      },
      liveDurationMs: updatedLive
        ? getCueEffectiveDurationMs(updatedLive)
        : this.state.liveDurationMs
    };
    this.emit();
  };

  public removeCue = (cueId: string): void => {
    const removedCue =
      this.state.project.cues.find((c) => c.id === cueId) ?? null;
    const wasLive = cueId === this.state.liveCueId;
    const cues = this.state.project.cues.filter((item) => item.id !== cueId);
    const nextLiveId = wasLive ? cues[0]?.id ?? null : this.state.liveCueId;
    const nextNextId =
      this.state.nextCueId === cueId
        ? computeNextSequentialCueId(cues, nextLiveId)
        : this.state.nextCueId;

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        cues,
        updatedAt: new Date().toISOString()
      },
      liveCueId: nextLiveId,
      nextCueId: nextNextId,
      ...(wasLive
        ? {
            pairedSongPhase: "none" as const,
            pairedSongDurationSec: 0,
            pairedSongRemainingSec: 0
          }
        : {})
    };
    this.emit();

    if (wasLive && removedCue?.linkedAudioSlotId) {
      this.emitAudioCommands([
        {
          type: "audio.deck.command",
          action: "stop",
          slotId: removedCue.linkedAudioSlotId,
          fadeMs: 600
        }
      ]);
    }
  };

  public moveCueToIndex = (cueId: string, targetIndex: number): void => {
    const cues = [...this.state.project.cues];
    const fromIndex = cues.findIndex((c) => c.id === cueId);
    if (fromIndex < 0) return;
    const clampedTarget = Math.max(0, Math.min(cues.length - 1, targetIndex));
    if (fromIndex === clampedTarget) return;

    const [moved] = cues.splice(fromIndex, 1);
    if (!moved) return;
    cues.splice(clampedTarget, 0, moved);

    this.state = {
      ...this.state,
      project: {
        ...this.state.project,
        cues,
        updatedAt: new Date().toISOString()
      }
    };
    this.emit();
  };

  public reorderCue = (cueId: string, direction: "up" | "down"): void => {
    const index = this.state.project.cues.findIndex((c) => c.id === cueId);
    if (index < 0) return;
    const targetIdx = direction === "up" ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= this.state.project.cues.length) return;
    this.moveCueToIndex(cueId, targetIdx);
  };

  public tickPlayback = (deltaMs: number): void => {
    if (deltaMs <= 0) return;
    let changed = false;
    let nextTransitionProgress = this.state.transitionProgress;
    let nextActiveTransition = this.state.activeTransition;
    let nextPreviousCueId = this.state.previousCueId;

    if (nextTransitionProgress < 1 && nextActiveTransition) {
      const step = deltaMs / Math.max(1, nextActiveTransition.durationMs);
      nextTransitionProgress = Math.min(1, nextTransitionProgress + step);
      if (nextTransitionProgress >= 1) {
        nextActiveTransition = null;
        nextPreviousCueId = null;
      }
      changed = true;
    }

    let nextElapsed = this.state.liveElapsedMs;
    let nextIsPlaying = this.state.isPlaying;
    const liveCue =
      this.state.project.cues.find((c) => c.id === this.state.liveCueId) ?? null;

    if (
      this.state.isPlaying &&
      !this.state.isFrozen &&
      this.state.liveDurationMs > 0 &&
      liveCue
    ) {
      nextElapsed += deltaMs;
      // Force seamless looping whenever cue has a paired PlayMusic song OR loopMode === "loop"
      const shouldSeamlessLoop =
        liveCue.loopMode === "loop" || liveCue.linkedAudioSlotId !== null;

      if (nextElapsed >= this.state.liveDurationMs) {
        if (shouldSeamlessLoop) {
          nextElapsed = nextElapsed % this.state.liveDurationMs;
        } else {
          nextElapsed = this.state.liveDurationMs;
          nextIsPlaying = false;
        }
      }
      changed = true;
    }

    if (!changed) return;

    this.state = {
      ...this.state,
      transitionProgress: nextTransitionProgress,
      activeTransition: nextActiveTransition,
      previousCueId: nextPreviousCueId,
      liveElapsedMs: nextElapsed,
      isPlaying: nextIsPlaying
    };
    this.emit();
  };
}

export const showStore = new ShowStore();

export function useShowStore<T>(selector: (state: ShowEngineState) => T): T {
  return useSyncExternalStore(
    showStore.subscribe,
    () => selector(showStore.getState()),
    () => selector(showStore.getState())
  );
}

import { beforeEach, describe, expect, it } from "vitest";
import type { DeckSummary } from "@event-suite/protocol";
import { createDemoShowProject } from "../data/demoShow";
import type { OutgoingAudioCommand } from "../stores/showEngineHelpers";
import { showStore } from "../stores/useShowStore";

describe("useShowStore drag-reorder, drag-pair & Audio Master Clock", () => {
  beforeEach(() => {
    showStore.resetWithProject(createDemoShowProject());
  });

  it("supports drag-reorder (moveCueToIndex) and drag-pair / unpair (pairCueWithAudio)", () => {
    // Arrange
    const initialIds = showStore.getState().project.cues.map((c) => c.id);
    expect(initialIds[0]).toBe("cue-1-welcome");
    expect(initialIds[3]).toBe("cue-4-awards");

    // Act 1: Drag cue #4 to index 1
    showStore.moveCueToIndex("cue-4-awards", 1);
    const reorderedIds = showStore.getState().project.cues.map((c) => c.id);
    expect(reorderedIds[1]).toBe("cue-4-awards");

    // Act 2: Drag-pair PlayMusic track #3 onto cue-4-awards
    showStore.pairCueWithAudio("cue-4-awards", 3, "Nhạc Trao Giải Vinh Danh");
    const pairedCue = showStore
      .getState()
      .project.cues.find((c) => c.id === "cue-4-awards");
    expect(pairedCue?.linkedAudioSlotId).toBe(3);
    expect(pairedCue?.linkedAudioLabel).toBe("Nhạc Trao Giải Vinh Danh");

    // Act 3: Unpair
    showStore.pairCueWithAudio("cue-4-awards", null, null);
    const unpairedCue = showStore
      .getState()
      .project.cues.find((c) => c.id === "cue-4-awards");
    expect(unpairedCue?.linkedAudioSlotId).toBeNull();
  });

  it("drives Audio Master Clock (5s video + 3:00 song -> HẾT NHẠC while visual keeps looping) and auto-stops old song", () => {
    // Arrange: 5-second non-loop video paired with 3:00 (180s) PlayMusic song on Slot #2
    const emitted: OutgoingAudioCommand[] = [];
    const unsubscribe = showStore.onAudioCommand((cmd) => emitted.push(cmd));

    showStore.addCue({
      id: "cue-5s-vocal",
      title: "Tiết mục Hát Đơn Ca (Visual 5s)",
      keymap: "F6",
      source: {
        type: "video",
        path: "media/loop_5s.mp4",
        durationMs: 5000,
        hasAudio: false
      },
      loopMode: "once",
      inPointMs: 0,
      outPointMs: null,
      transition: { kind: "fade", durationMs: 400 },
      volume: 0,
      muted: true,
      fadeAudio: false,
      linkedAudioSlotId: 2,
      linkedAudioLabel: "Beat Đơn Ca 3 Phút"
    });

    const makeDeck = (
      status: DeckSummary["status"],
      remainingSeconds: number
    ): DeckSummary => ({
      id: 2,
      label: "Beat Đơn Ca 3 Phút",
      keymap: "2",
      color: "emerald",
      status,
      hasAudio: true,
      durationSeconds: 180,
      remainingSeconds,
      volume: 1.0,
      isMuted: false
    });

    showStore.syncPlayMusicDecks([makeDeck("idle", 180)]);

    // Act 1: Fire grouped cue -> atomically sends "restart" (fadeMs: 0)
    showStore.jumpToCue("cue-5s-vocal");
    expect(emitted).toEqual([
      {
        type: "audio.deck.command",
        action: "restart",
        slotId: 2,
        fadeMs: 0
      }
    ]);
    expect(showStore.getState().pairedSongDurationSec).toBe(180);

    // Act 2: PlayMusic starts playing; advance 6200ms (> 5000ms video length!)
    showStore.syncPlayMusicDecks([makeDeck("playing", 12)]);
    showStore.tickPlayback(6200);

    // Assert 2: 5s video seamlessly wrapped to 1200ms and stayed playing; Master Clock reads 12s remaining
    expect(showStore.getState().isPlaying).toBe(true);
    expect(showStore.getState().liveElapsedMs).toBe(1200);
    expect(showStore.getState().pairedSongPhase).toBe("playing");
    expect(showStore.getState().pairedSongRemainingSec).toBe(12);

    // Act 3: Pause & Resume from Live monitor syncs to PlayMusic
    emitted.length = 0;
    showStore.togglePlayback();
    expect(emitted).toContainEqual({
      type: "audio.deck.command",
      action: "pause",
      slotId: 2,
      fadeMs: 200
    });

    showStore.togglePlayback();
    expect(emitted).toContainEqual({
      type: "audio.deck.command",
      action: "play",
      slotId: 2,
      fadeMs: 200
    });

    // Act 4: Song finishes naturally at 00:00 (playing -> idle)
    showStore.syncPlayMusicDecks([makeDeck("idle", 0)]);
    showStore.tickPlayback(4500);

    // Assert 4: Shows HẾT NHẠC ("ended") while 5s LED visual continues looping smoothly!
    expect(showStore.getState().pairedSongPhase).toBe("ended");
    expect(showStore.getState().pairedSongRemainingSec).toBe(0);
    expect(showStore.getState().isPlaying).toBe(true);
    expect(showStore.getState().liveElapsedMs).toBe(700);

    // Act 5: Operator transitions to another cue -> auto-stops old Slot #2 with 600ms fade!
    emitted.length = 0;
    showStore.jumpToCue("cue-1-welcome");
    expect(emitted).toEqual([
      {
        type: "audio.deck.command",
        action: "stop",
        slotId: 2,
        fadeMs: 600
      }
    ]);

    unsubscribe();
  });
});

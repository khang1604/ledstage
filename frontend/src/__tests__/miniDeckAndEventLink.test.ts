import React, { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeckSummary } from "@event-suite/protocol";
import { CuePlaylist } from "../components/CuePlaylist";
import { PlayMusicMiniDeck } from "../components/PlayMusicMiniDeck";
import {
  MIME_DRAG_LED_CUE,
  MIME_DRAG_PLAYMUSIC_SLOT
} from "../constants/stageTheme";
import { createDemoCues } from "../data/demoShow";
import { useEventLink } from "../features/eventlink/useEventLink";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe("Loaded-Only PlayMusicMiniDeck, Drag-Drop Cue Grid & Tauri WS Guard", () => {
  let container: HTMLDivElement | null = null;
  let root: ReactDOM.Root | null = null;

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  it("shows ONLY loaded/playing PlayMusic tracks, hides empty slots 4..20, and displays Trùng & Nhóm #X badges", () => {
    // Arrange: 20 slots total, only slots #1, #2, #3 have audio
    const decks: DeckSummary[] = Array.from({ length: 20 }, (_, idx) => {
      const id = idx + 1;
      const loaded = id <= 3;
      return {
        id,
        label: loaded ? `Bài Nhạc Đã Nạp #${id}` : `Slot ${id}`,
        keymap: id === 2 ? "F1" : `${id}`,
        color: "emerald",
        status: id === 1 ? "playing" : "idle",
        hasAudio: loaded,
        remainingSeconds: loaded ? 95 : 0,
        durationSeconds: loaded ? 180 : 0,
        volume: 1,
        isMuted: false
      };
    });

    const cues = createDemoCues().map((c, idx) =>
      idx === 0 ? { ...c, linkedAudioSlotId: 3, linkedAudioLabel: "Bài Nhạc Đã Nạp #3" } : c
    );

    container = document.createElement("div");
    document.body.appendChild(container);

    // Act
    act(() => {
      root = ReactDOM.createRoot(container!);
      root.render(
        React.createElement(PlayMusicMiniDeck, {
          connected: true,
          decks,
          cues,
          onTriggerDeck: vi.fn(),
          onPanicAudio: vi.fn(),
          onReconnect: vi.fn()
        })
      );
    });

    // Assert: ONLY 3 loaded songs rendered; Slot 4..Slot 20 hidden!
    const text = container.textContent ?? "";
    expect(text).toContain("Bài Nhạc Đã Nạp #1");
    expect(text).toContain("Bài Nhạc Đã Nạp #2");
    expect(text).toContain("Bài Nhạc Đã Nạp #3");
    expect(text).not.toContain("Slot 4");
    expect(text).not.toContain("Slot 20");
    // Slot #2 has keymap "F1" colliding with Cue #1 -> shows "Trùng"
    expect(text).toContain("Trùng");
    // Slot #3 is paired with Cue #1 -> shows "Nhóm #1"
    expect(text).toContain("Nhóm #1");
  });

  it("distinguishes drag-drop reorder (x-ledstage-cue) vs drag-drop audio pairing (x-playmusic-slot) on Cue cards", () => {
    // Arrange
    const onMoveCueToIndex = vi.fn();
    const onPairCueAudio = vi.fn();
    const cues = createDemoCues();

    container = document.createElement("div");
    document.body.appendChild(container);

    act(() => {
      root = ReactDOM.createRoot(container!);
      root.render(
        React.createElement(CuePlaylist, {
          cues,
          playMusicDecks: [],
          liveCueId: cues[0]?.id ?? null,
          nextCueId: cues[1]?.id ?? null,
          onSelectNext: vi.fn(),
          onJumpLive: vi.fn(),
          onEditCue: vi.fn(),
          onMoveCueToIndex,
          onPairCueAudio,
          onAttachLocalMedia: vi.fn(),
          onBatchDropMediaFiles: vi.fn(),
          onAddNewCue: vi.fn()
        })
      );
    });

    const cards = container.querySelectorAll("[draggable='true']");
    expect(cards.length).toBe(5);
    const secondCard = cards[1] as HTMLElement;

    // Act 1: Drop a PlayMusic track onto Cue Card #2
    const pairDropEvent = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(pairDropEvent, "dataTransfer", {
      value: {
        getData: (mime: string) =>
          mime === MIME_DRAG_PLAYMUSIC_SLOT
            ? JSON.stringify({ slotId: 3, label: "Đón đại biểu" })
            : "",
        files: []
      }
    });
    act(() => {
      secondCard.dispatchEvent(pairDropEvent);
    });
    expect(onPairCueAudio).toHaveBeenCalledWith(
      "cue-2-tvc-opening",
      3,
      "Đón đại biểu"
    );

    // Act 2: Drop Cue #4 onto Cue Card #2 (index 1)
    const reorderDropEvent = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(reorderDropEvent, "dataTransfer", {
      value: {
        getData: (mime: string) =>
          mime === MIME_DRAG_LED_CUE ? "cue-4-awards" : "",
        files: []
      }
    });
    act(() => {
      secondCard.dispatchEvent(reorderDropEvent);
    });
    expect(onMoveCueToIndex).toHaveBeenCalledWith("cue-4-awards", 1);
  });

  it("skips browser WebSocket connection when running inside Tauri desktop shell", () => {
    const wsSpy = vi.fn();
    const OriginalWs = globalThis.WebSocket;
    (globalThis as Record<string, unknown>).WebSocket = wsSpy;
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};

    const Probe: React.FC = () => {
      const link = useEventLink();
      return React.createElement(
        "div",
        null,
        link.wsConnected ? "tauri-ready" : "idle"
      );
    };

    container = document.createElement("div");
    document.body.appendChild(container);

    try {
      act(() => {
        root = ReactDOM.createRoot(container!);
        root.render(React.createElement(Probe));
      });
      expect(wsSpy).not.toHaveBeenCalled();
      expect(container.textContent).toBe("tauri-ready");
    } finally {
      delete (window as unknown as { __TAURI_INTERNALS__?: unknown })
        .__TAURI_INTERNALS__;
      globalThis.WebSocket = OriginalWs;
    }
  });
});

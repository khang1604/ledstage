import React, { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeckSummary } from "@event-suite/protocol";
import { createDemoCues } from "../data/demoShow";
import { useHotkeys } from "../hooks/useHotkeys";
import {
  getCollidingPlayMusicSlotIds,
  pickNextFreeCueKeymap,
  validateCueKeymapAssignment
} from "../utils/keymapGuard";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe("2-Layer Cross-App Key Guard & Custom Cue Hotkeys", () => {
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

  const sampleDecks: DeckSummary[] = [
    {
      id: 1,
      label: "Dạo đầu giờ",
      keymap: "1",
      color: "emerald",
      status: "idle",
      hasAudio: true,
      remainingSeconds: 120,
      durationSeconds: 120,
      volume: 1,
      isMuted: false
    },
    {
      id: 2,
      label: "Bài nhạc trùng phím F2",
      keymap: "F2",
      color: "amber",
      status: "idle",
      hasAudio: true,
      remainingSeconds: 90,
      durationSeconds: 90,
      volume: 1,
      isMuted: false
    },
    {
      id: 5,
      label: "Slot 5 trống",
      keymap: "5",
      color: "slate",
      status: "idle",
      hasAudio: false,
      remainingSeconds: 0,
      volume: 1,
      isMuted: false
    }
  ];

  it("Layer-1 Guard blocks reserved keys, duplicate LED cues, and loaded PlayMusic tracks while allowing unloaded slot keys", () => {
    // Arrange
    const cues = createDemoCues(); // uses F1..F5

    // Act & Assert
    expect(pickNextFreeCueKeymap(cues, sampleDecks)).toBe("F6");

    const sysCheck = validateCueKeymapAssignment({
      candidateKey: "SPACE",
      editingCueId: "cue-1-welcome",
      cues,
      playMusicDecks: sampleDecks
    });
    expect(sysCheck.valid).toBe(false);

    const dupCueCheck = validateCueKeymapAssignment({
      candidateKey: "F3",
      editingCueId: "cue-1-welcome",
      cues,
      playMusicDecks: sampleDecks
    });
    expect(dupCueCheck.valid).toBe(false);
    expect(dupCueCheck.errorMessage).toContain("Phông Nền Phát Biểu");

    const loadedPmCheck = validateCueKeymapAssignment({
      candidateKey: "1",
      editingCueId: "cue-1-welcome",
      cues,
      playMusicDecks: sampleDecks
    });
    expect(loadedPmCheck.valid).toBe(false);
    expect(loadedPmCheck.errorMessage).toContain("Dạo đầu giờ");

    // Empty unloaded PlayMusic slot #5 ("5") does NOT block assignment
    const emptyPmCheck = validateCueKeymapAssignment({
      candidateKey: "5",
      editingCueId: "cue-1-welcome",
      cues,
      playMusicDecks: sampleDecks
    });
    expect(emptyPmCheck.valid).toBe(true);
  });

  it("Layer-2 Runtime Guard ensures 1 keypress fires AT MOST 1 action (Cue wins on collision, non-colliding loaded deck toggles, no Freeze hotkey)", () => {
    // Arrange
    const cues = createDemoCues();
    const colliding = getCollidingPlayMusicSlotIds(cues, sampleDecks);
    expect(colliding.has(2)).toBe(true);
    expect(colliding.has(1)).toBe(false);

    const handlers = {
      cues,
      playMusicDecks: sampleDecks,
      onTriggerGo: vi.fn(),
      onJumpToCue: vi.fn(),
      onSelectPrevCue: vi.fn(),
      onSelectNextCue: vi.fn(),
      onReorderSelectedCue: vi.fn(),
      onTogglePlayMusicSlot: vi.fn()
    };

    const Harness: React.FC = () => {
      useHotkeys(handlers);
      return React.createElement(
        "div",
        null,
        React.createElement("input", { id: "show-name-input", type: "text" })
      );
    };

    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      root = ReactDOM.createRoot(container!);
      root.render(React.createElement(Harness));
    });

    // Act 1: Press colliding key F2 -> ONLY fires LED Cue #2, NEVER fires PlayMusic Slot #2!
    const f2Event = new KeyboardEvent("keydown", {
      code: "F2",
      key: "F2",
      bubbles: true,
      cancelable: true
    });
    window.dispatchEvent(f2Event);
    expect(f2Event.defaultPrevented).toBe(true);
    expect(handlers.onJumpToCue).toHaveBeenCalledTimes(1);
    expect(handlers.onJumpToCue).toHaveBeenCalledWith("cue-2-tvc-opening");
    expect(handlers.onTogglePlayMusicSlot).not.toHaveBeenCalled();

    // Act 2: Press non-colliding loaded PlayMusic key "1" -> toggles PlayMusic Slot #1
    window.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Digit1", key: "1", bubbles: true })
    );
    expect(handlers.onTogglePlayMusicSlot).toHaveBeenCalledTimes(1);
    expect(handlers.onTogglePlayMusicSlot).toHaveBeenCalledWith(1);

    // Act 3: Press unloaded PlayMusic key "5" -> ignored
    window.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Digit5", key: "5", bubbles: true })
    );
    expect(handlers.onTogglePlayMusicSlot).toHaveBeenCalledTimes(1);

    // Act 4: Alt+ArrowDown triggers keyboard accessibility reorder
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "ArrowDown",
        altKey: true,
        bubbles: true
      })
    );
    expect(handlers.onReorderSelectedCue).toHaveBeenCalledWith("down");

    // Act 5: Space inside <input> is suppressed
    const inputEl = container.querySelector(
      "#show-name-input"
    ) as HTMLInputElement;
    inputEl.dispatchEvent(
      new KeyboardEvent("keydown", { code: "Space", bubbles: true })
    );
    expect(handlers.onTriggerGo).not.toHaveBeenCalled();
  });
});

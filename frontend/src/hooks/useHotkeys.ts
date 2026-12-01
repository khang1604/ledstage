import { useEffect } from "react";
import type { DeckSummary } from "@event-suite/protocol";
import type { CueItem } from "../types/show";
import {
  normalizeKeyboardEventKey,
  resolveCustomStageKeyAction
} from "../utils/keymapGuard";

export interface StageHotkeyHandlers {
  cues: CueItem[];
  playMusicDecks: DeckSummary[];
  onTriggerGo: () => void;
  onJumpToCue: (cueId: string) => void;
  onSelectPrevCue: () => void;
  onSelectNextCue: () => void;
  onReorderSelectedCue: (direction: "up" | "down") => void;
  onTogglePlayMusicSlot: (slotId: number) => void;
  disabled?: boolean;
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (
    target.isContentEditable ||
    target.getAttribute("contenteditable") === "true"
  ) {
    return true;
  }
  return Boolean(target.closest("[contenteditable='true']"));
}

export function useHotkeys(handlers: StageHotkeyHandlers): void {
  const {
    cues,
    playMusicDecks,
    onTriggerGo,
    onJumpToCue,
    onSelectPrevCue,
    onSelectNextCue,
    onReorderSelectedCue,
    onTogglePlayMusicSlot,
    disabled = false
  } = handlers;

  useEffect(() => {
    if (disabled || typeof window === "undefined") {
      return undefined;
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.ctrlKey || event.metaKey) {
        return;
      }
      if (isEditableElement(event.target)) {
        return;
      }

      // Accessibility keyboard reorder fallback: Alt + ArrowUp / ArrowDown
      if (event.altKey) {
        if (event.code === "ArrowUp") {
          event.preventDefault();
          onReorderSelectedCue("up");
        } else if (event.code === "ArrowDown") {
          event.preventDefault();
          onReorderSelectedCue("down");
        }
        return;
      }

      // System keys: ONLY Space & ArrowUp / ArrowDown (Đóng băng is strictly mouse-only!)
      if (event.code === "Space") {
        if (event.repeat) return;
        event.preventDefault();
        onTriggerGo();
        return;
      }

      if (event.code === "ArrowUp") {
        event.preventDefault();
        onSelectPrevCue();
        return;
      }

      if (event.code === "ArrowDown") {
        event.preventDefault();
        onSelectNextCue();
        return;
      }

      if (event.repeat) return;

      // Layer-2 Cross-App Custom Keymap Dispatch (F1-F12, digits, letters)
      // Guarantees 1 keypress triggers AT MOST 1 action (LED Cue wins over colliding PlayMusic track)
      const normalized = normalizeKeyboardEventKey(event);
      const resolved = resolveCustomStageKeyAction(
        normalized,
        cues,
        playMusicDecks
      );

      if (resolved.kind === "cue_jump") {
        event.preventDefault();
        onJumpToCue(resolved.cueId);
        return;
      }

      if (resolved.kind === "playmusic_toggle") {
        event.preventDefault();
        onTogglePlayMusicSlot(resolved.slotId);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    disabled,
    cues,
    playMusicDecks,
    onTriggerGo,
    onJumpToCue,
    onSelectPrevCue,
    onSelectNextCue,
    onReorderSelectedCue,
    onTogglePlayMusicSlot
  ]);
}

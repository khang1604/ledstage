import type { DeckSummary } from "@event-suite/protocol";
import { DEFAULT_CUE_FUNCTION_KEYS } from "../constants/stageTheme";
import type { CueItem } from "../types/show";

const RESERVED_SYSTEM_KEYS = new Set([
  "SPACE",
  "ESCAPE",
  "ARROWUP",
  "ARROWDOWN",
  "ARROWLEFT",
  "ARROWRIGHT",
  "TAB",
  "ENTER",
  "BACKSPACE",
  "DELETE"
]);

const CODE_TO_PUNCTUATION: Record<string, string> = {
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  Backslash: "\\"
};

export function normalizeKeyString(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim().toUpperCase();
  if (trimmed === " ") return "SPACE";
  return trimmed;
}

export function normalizeKeyboardEventKey(
  event: Pick<KeyboardEvent, "code" | "key">
): string | null {
  const { code, key } = event;
  if (/^F([1-9]|1[0-2])$/i.test(code)) {
    return code.toUpperCase();
  }
  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(5);
  }
  if (/^Numpad[0-9]$/.test(code)) {
    return code.slice(6);
  }
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3).toUpperCase();
  }
  if (code === "Space" || key === " ") {
    return "SPACE";
  }
  if (
    code === "Escape" ||
    code === "ArrowUp" ||
    code === "ArrowDown" ||
    code === "ArrowLeft" ||
    code === "ArrowRight" ||
    code === "Tab" ||
    code === "Enter" ||
    code === "Backspace" ||
    code === "Delete"
  ) {
    return code.toUpperCase();
  }
  if (code in CODE_TO_PUNCTUATION) {
    return CODE_TO_PUNCTUATION[code] ?? null;
  }
  if (key && key.length === 1) {
    return key.toUpperCase();
  }
  return null;
}

export function isPlayMusicDeckLoaded(deck: DeckSummary): boolean {
  return deck.hasAudio || deck.status === "playing" || deck.status === "paused";
}

export function filterLoadedPlayMusicDecks(decks: DeckSummary[]): DeckSummary[] {
  return decks.filter(isPlayMusicDeckLoaded);
}

export interface KeymapValidationResult {
  valid: boolean;
  normalizedKey: string;
  errorMessage?: string;
}

/**
 * Layer-1 Cross-App Key Guard: validates assigning a shortcut key to a Cue inside CueInspector.
 */
export function validateCueKeymapAssignment(params: {
  candidateKey: string;
  editingCueId: string;
  cues: CueItem[];
  playMusicDecks: DeckSummary[];
}): KeymapValidationResult {
  const norm = normalizeKeyString(params.candidateKey);
  if (!norm) {
    return { valid: true, normalizedKey: "" };
  }

  if (RESERVED_SYSTEM_KEYS.has(norm)) {
    return {
      valid: false,
      normalizedKey: norm,
      errorMessage: `Phím [${norm}] là phím điều khiển hệ thống, không thể gán riêng.`
    };
  }

  const conflictCue = params.cues.find(
    (c) => c.id !== params.editingCueId && normalizeKeyString(c.keymap) === norm
  );
  if (conflictCue) {
    return {
      valid: false,
      normalizedKey: norm,
      errorMessage: `Trùng phím [${norm}] với tiết mục "${conflictCue.title}".`
    };
  }

  const loadedDecks = filterLoadedPlayMusicDecks(params.playMusicDecks);
  const conflictDeck = loadedDecks.find(
    (d) => normalizeKeyString(d.keymap) === norm
  );
  if (conflictDeck) {
    return {
      valid: false,
      normalizedKey: norm,
      errorMessage: `Trùng phím [${norm}] với bài nhạc #${conflictDeck.id} (${conflictDeck.label}) bên PlayMusic.`
    };
  }

  return { valid: true, normalizedKey: norm };
}

/**
 * Auto-picks the first unused F1-F12 key when creating a new Cue.
 */
export function pickNextFreeCueKeymap(
  cues: CueItem[],
  playMusicDecks: DeckSummary[]
): string {
  const used = new Set<string>();
  for (const cue of cues) {
    const k = normalizeKeyString(cue.keymap);
    if (k) used.add(k);
  }
  for (const deck of filterLoadedPlayMusicDecks(playMusicDecks)) {
    const k = normalizeKeyString(deck.keymap);
    if (k) used.add(k);
  }
  for (const fnKey of DEFAULT_CUE_FUNCTION_KEYS) {
    if (!used.has(fnKey)) {
      return fnKey;
    }
  }
  return "";
}

/**
 * Layer-2 Runtime Collision Detector: identifies loaded PlayMusic decks whose keymap collides
 * dynamically with an existing LED Cue (their hotkey is suppressed & marked "Trùng").
 */
export function getCollidingPlayMusicSlotIds(
  cues: CueItem[],
  playMusicDecks: DeckSummary[]
): Set<number> {
  const cueKeys = new Set<string>();
  for (const cue of cues) {
    const k = normalizeKeyString(cue.keymap);
    if (k) cueKeys.add(k);
  }
  const colliding = new Set<number>();
  for (const deck of filterLoadedPlayMusicDecks(playMusicDecks)) {
    const dk = normalizeKeyString(deck.keymap);
    if (dk && cueKeys.has(dk)) {
      colliding.add(deck.id);
    }
  }
  return colliding;
}

export type ResolvedRuntimeKeyAction =
  | { kind: "none" }
  | { kind: "cue_jump"; cueId: string }
  | { kind: "playmusic_toggle"; slotId: number };

/**
 * Layer-2 Runtime Key Resolver: guarantees 1 keypress triggers AT MOST 1 action.
 * LED Cue keymap always wins over dynamically colliding PlayMusic track keymap.
 */
export function resolveCustomStageKeyAction(
  pressedKey: string | null,
  cues: CueItem[],
  playMusicDecks: DeckSummary[]
): ResolvedRuntimeKeyAction {
  const norm = normalizeKeyString(pressedKey);
  if (!norm || RESERVED_SYSTEM_KEYS.has(norm)) {
    return { kind: "none" };
  }

  const matchedCue = cues.find((c) => normalizeKeyString(c.keymap) === norm);
  if (matchedCue) {
    return { kind: "cue_jump", cueId: matchedCue.id };
  }

  const matchedDeck = filterLoadedPlayMusicDecks(playMusicDecks).find(
    (d) => normalizeKeyString(d.keymap) === norm
  );
  if (matchedDeck) {
    return { kind: "playmusic_toggle", slotId: matchedDeck.id };
  }

  return { kind: "none" };
}

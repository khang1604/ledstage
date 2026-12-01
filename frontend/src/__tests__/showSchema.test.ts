import { describe, expect, it } from "vitest";
import { createDemoShowProject } from "../data/demoShow";
import { parseShowJsonContent } from "../services/tauriBridge";
import {
  CueItemSchema,
  OutputConfigSchema,
  ShowProjectSchema
} from "../types/show";

describe("Minimalist ShowProject & CueItem Zod Schemas", () => {
  it("validates demo Vietnamese show with F1-F5 keymaps and zero legacy overlay/color/notes", () => {
    // Arrange
    const demo = createDemoShowProject();

    // Act
    const parsed = ShowProjectSchema.safeParse(demo);

    // Assert
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.cues).toHaveLength(5);
      expect(parsed.data.cues.map((c) => c.keymap)).toEqual([
        "F1",
        "F2",
        "F3",
        "F4",
        "F5"
      ]);
      const firstRaw = parsed.data.cues[0] as Record<string, unknown>;
      expect("overlay" in firstRaw).toBe(false);
      expect("color" in firstRaw).toBe(false);
      expect("notes" in firstRaw).toBe(false);
    }
  });

  it("validates paired song fields linkedAudioSlotId and linkedAudioLabel", () => {
    // Arrange
    const rawCue = {
      id: "cue-song-1",
      title: "Tiết mục Đơn Ca Mở Màn",
      keymap: "F6",
      source: {
        type: "video",
        path: "media/loop_5s.mp4",
        durationMs: 5000,
        hasAudio: false
      },
      linkedAudioSlotId: 3,
      linkedAudioLabel: "Beat Đơn Ca Khai Mạc"
    };

    // Act
    const parsed = CueItemSchema.safeParse(rawCue);

    // Assert
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.linkedAudioSlotId).toBe(3);
      expect(parsed.data.linkedAudioLabel).toBe("Beat Đơn Ca Khai Mạc");
    }
  });

  it("validates custom_rect LED output coordinates and rejects removed color source", () => {
    // Arrange
    const customOutput = {
      active: true,
      target: {
        mode: "custom_rect" as const,
        x: 1920,
        y: 0,
        width: 3840,
        height: 768
      },
      alwaysOnTop: true,
      hideCursor: true,
      lockWindow: true
    };
    const removedColorCue = {
      id: "legacy-color",
      title: "Màu nền cũ",
      source: { type: "color", hex: "#000000" }
    };

    // Act
    const outRes = OutputConfigSchema.safeParse(customOutput);
    const cueRes = CueItemSchema.safeParse(removedColorCue);
    const badJson = parseShowJsonContent("{invalid");

    // Assert
    expect(outRes.success).toBe(true);
    expect(cueRes.success).toBe(false);
    expect(badJson.success).toBe(false);
  });
});

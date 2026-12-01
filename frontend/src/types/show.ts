import { z } from "zod";

export const StageColorSchema = z.enum([
  "slate",
  "blue",
  "emerald",
  "amber",
  "rose",
  "purple",
  "cyan",
  "orange"
]);
export type StageColor = z.infer<typeof StageColorSchema>;

export const OutputModeSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("monitor_fullscreen"),
    monitorIndex: z.number().int().min(0).default(1)
  }),
  z.object({
    mode: z.literal("custom_rect"),
    x: z.number().int().default(0),
    y: z.number().int().default(0),
    width: z.number().int().min(64).max(16384).default(1920),
    height: z.number().int().min(64).max(16384).default(1080)
  })
]);
export type OutputMode = z.infer<typeof OutputModeSchema>;

export const OutputConfigSchema = z.object({
  active: z.boolean().default(false),
  target: OutputModeSchema.default({
    mode: "monitor_fullscreen",
    monitorIndex: 1
  }),
  alwaysOnTop: z.boolean().default(true),
  hideCursor: z.boolean().default(true),
  lockWindow: z.boolean().default(true)
});
export type OutputConfig = z.infer<typeof OutputConfigSchema>;

export const TransitionKindSchema = z.enum([
  "cut",
  "fade",
  "slide_left",
  "slide_up",
  "stinger"
]);
export type TransitionKind = z.infer<typeof TransitionKindSchema>;

export const TransitionSpecSchema = z.object({
  kind: TransitionKindSchema.default("fade"),
  durationMs: z.number().int().min(0).max(10000).default(500)
});
export type TransitionSpec = z.infer<typeof TransitionSpecSchema>;

export const CueSourceSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("video"),
    path: z.string().default(""),
    durationMs: z.number().int().min(0).nullable().optional().default(90000),
    hasAudio: z.boolean().optional().default(true),
    objectUrl: z.string().optional()
  }),
  z.object({
    type: z.literal("image"),
    path: z.string().default(""),
    durationMs: z.number().int().min(0).nullable().optional().default(0),
    objectUrl: z.string().optional()
  }),
  z.object({
    type: z.literal("capture_card"),
    deviceId: z.string().default("cam-0"),
    label: z.string().nullable().optional().default("Camera Sân Khấu HDMI")
  }),
  z.object({
    type: z.literal("screen"),
    targetId: z.string().default("screen-0"),
    label: z.string().nullable().optional().default("Màn hình trình chiếu")
  }),
  z.object({
    type: z.literal("ndi"),
    sourceName: z.string().default("NDI-Camera-Chinh")
  }),
  z.object({
    type: z.literal("web"),
    url: z.string().url().or(z.literal("")).default("https://example.com"),
    fps: z.number().int().min(1).max(120).optional().default(30)
  })
]);
export type CueSource = z.infer<typeof CueSourceSchema>;
export type CueSourceType = CueSource["type"];

export const LoopModeSchema = z.enum(["once", "loop", "hold_last"]);
export type LoopMode = z.infer<typeof LoopModeSchema>;

export const CueItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  keymap: z.string().default(""),
  source: CueSourceSchema,
  loopMode: LoopModeSchema.default("once"),
  inPointMs: z.number().int().min(0).default(0),
  outPointMs: z.number().int().min(0).nullable().default(null),
  transition: TransitionSpecSchema.default({ kind: "fade", durationMs: 500 }),
  volume: z.number().min(0).max(1).default(1.0),
  muted: z.boolean().default(false),
  fadeAudio: z.boolean().default(true),
  linkedAudioSlotId: z.number().int().min(1).nullable().default(null),
  linkedAudioLabel: z.string().nullable().optional().default(null)
});
export type CueItem = z.infer<typeof CueItemSchema>;

const RawShowProjectSchema = z.object({
  version: z.string().default("1.0.0"),
  name: z.string().min(1).default("Lễ Vinh Danh & Gala Tổng Kết"),
  cues: z.array(CueItemSchema).default([]),
  output: OutputConfigSchema.default({
    active: false,
    target: { mode: "monitor_fullscreen", monitorIndex: 1 },
    alwaysOnTop: true,
    hideCursor: true,
    lockWindow: true
  }),
  masterVolume: z.number().min(0).max(1).default(1.0),
  masterMuted: z.boolean().default(false),
  updatedAt: z.string().optional()
});

export const ShowProjectSchema = z.preprocess((raw) => {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    const resolvedName =
      typeof rec.name === "string" && rec.name.trim().length > 0
        ? rec.name
        : typeof rec.showName === "string" && rec.showName.trim().length > 0
        ? rec.showName
        : typeof rec.eventName === "string" && rec.eventName.trim().length > 0
        ? rec.eventName
        : undefined;
    return {
      ...rec,
      ...(resolvedName ? { name: resolvedName } : {})
    };
  }
  return raw;
}, RawShowProjectSchema);

export type ShowProject = z.infer<typeof RawShowProjectSchema>;

export interface MonitorDescriptor {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  isPrimary: boolean;
}

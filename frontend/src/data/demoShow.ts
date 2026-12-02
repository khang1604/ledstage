import type { CueItem, ShowProject } from "../types/show";

export function createDemoCues(): CueItem[] {
  return [
    {
      id: "cue-1-welcome",
      title: "Visual Đón Khách Sảnh Chờ",
      keymap: "F1",
      source: {
        type: "video",
        path: "media/01_visual_don_khach_loop.mp4",
        durationMs: 120000,
        hasAudio: false
      },
      loopMode: "loop",
      inPointMs: 0,
      outPointMs: null,
      transition: { kind: "fade", durationMs: 600 },
      volume: 0,
      muted: true,
      fadeAudio: true,
      linkedAudioSlotId: null,
      linkedAudioLabel: null
    },
    {
      id: "cue-2-tvc-opening",
      title: "TVC Khai Mạc Chương Trình",
      keymap: "F2",
      source: {
        type: "video",
        path: "media/02_tvc_khai_mac_fullhd.mp4",
        durationMs: 102000,
        hasAudio: true
      },
      loopMode: "hold_last",
      inPointMs: 0,
      outPointMs: null,
      transition: { kind: "fade", durationMs: 500 },
      volume: 1.0,
      muted: false,
      fadeAudio: true,
      linkedAudioSlotId: null,
      linkedAudioLabel: null
    },
    {
      id: "cue-3-keynote",
      title: "Phông Nền Phát Biểu Khai Mạc",
      keymap: "F3",
      source: {
        type: "video",
        path: "media/03_backdrop_phat_bieu.mp4",
        durationMs: 180000,
        hasAudio: false
      },
      loopMode: "loop",
      inPointMs: 0,
      outPointMs: null,
      transition: { kind: "fade", durationMs: 600 },
      volume: 0,
      muted: true,
      fadeAudio: false,
      linkedAudioSlotId: null,
      linkedAudioLabel: null
    },
    {
      id: "cue-4-awards",
      title: "Vinh Danh Cá Nhân Xuất Sắc",
      keymap: "F4",
      source: {
        type: "image",
        path: "media/04_khung_vinh_danh.png",
        durationMs: 0
      },
      loopMode: "hold_last",
      inPointMs: 0,
      outPointMs: null,
      transition: { kind: "slide_up", durationMs: 500 },
      volume: 0,
      muted: true,
      fadeAudio: false,
      linkedAudioSlotId: null,
      linkedAudioLabel: null
    },
    {
      id: "cue-5-live-cam",
      title: "Camera Trực Tiếp Sân Khấu",
      keymap: "F5",
      source: {
        type: "capture_card",
        deviceId: "hdmi-capture-1",
        label: "Camera HDMI Sân Khấu #1"
      },
      loopMode: "once",
      inPointMs: 0,
      outPointMs: null,
      transition: { kind: "cut", durationMs: 0 },
      volume: 0,
      muted: true,
      fadeAudio: false,
      linkedAudioSlotId: null,
      linkedAudioLabel: null
    }
  ];
}

export function createEmptyShowProject(): ShowProject {
  return {
    version: "1.0.0",
    name: "Show mới",
    cues: [],
    output: {
      active: false,
      target: {
        mode: "monitor_fullscreen",
        monitorIndex: 1
      },
      alwaysOnTop: true,
      hideCursor: true,
      lockWindow: true
    },
    masterVolume: 1.0,
    masterMuted: false,
    updatedAt: new Date().toISOString()
  };
}

export function createDemoShowProject(): ShowProject {
  return {
    version: "1.0.0",
    name: "Lễ Vinh Danh & Gala 2026",
    cues: createDemoCues(),
    output: {
      active: false,
      target: {
        mode: "monitor_fullscreen",
        monitorIndex: 1
      },
      alwaysOnTop: true,
      hideCursor: true,
      lockWindow: true
    },
    masterVolume: 1.0,
    masterMuted: false,
    updatedAt: new Date().toISOString()
  };
}

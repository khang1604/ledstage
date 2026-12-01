# LEDStage Architecture

## 1. System Overview

`LEDStage` splits operator control and real-time video playout into two strictly isolated execution planes inside a single Tauri v2 process:

1. **Operator Control Window (`main`, WebView on port `5174`):** Runs the React 19 2-tier stage console (`PreviewProgramBar`, `LiveTextQuickBar`, `CuePlaylist`, `QuickTriggerDeck`, `PlayMusicMiniDeck`).
2. **Native GPU LED Output (`led-output`, Pure `tauri::Window` without WebView):** Owned directly by a dedicated Rust `wgpu` compositor thread (`engine::compositor`), eliminating browser compositor jitter, DOM garbage collection pauses, and unnecessary VRAM duplication.

```mermaid
flowchart LR
    UI["React 19 Console (WebView :5174)"] <-->|"JSend Commands & Proxy Events"| CMD["lib.rs (Tauri Bridge)"]
    CMD --> ENG["EngineController (Slot A / Slot B / Overlay / Triggers)"]
    ENG --> DEC["MediaDecoder (Image + FFmpeg Pipe / HWAccel)"]
    ENG --> OVL["OverlayRasterizer (tiny-skia + ab_glyph)"]
    ENG --> AUD["AudioMixer (cpal + ringbuf)"]
    DEC & OVL --> COMP["GpuCompositor (wgpu + WGSL BT.709/RGBA)"]
    COMP --> LED["Native Window 'led-output' (Fullscreen or X/Y/W/H)"]
    COMP --> PRV["PreviewBridge (480x270 Proxy @ ~24fps)"]
    PRV --> UI
    ENG <-->|"EventLink v1 (localhost:45720 / LAN PIN)"| EL["EventLinkPeer (eventlink-rs)"]
```

## 2. Core Subsystems (`src-tauri/src/`)

| Module | Responsibility |
| --- | --- |
| `envelope.rs` | Standardized JSend response wrapper (`{ success: true, data, message? }` / `{ success: false, error }`). |
| `show/model.rs` | `camelCase` serde data contracts (`ShowProject`, `CueItem`, `CueSource`, `OverlaySpec`, `OutputConfig`, `TransitionSpec`, `PlayMusicBinding`). |
| `show/packer.rs` | Portable bundle exporter (`Đóng gói Show`): validates paths, blocks `..` traversal & symlink escapes, deduplicates files by SHA-like content fingerprint, and rewrites relative `./media/<file>` paths. |
| `engine/mod.rs` | Deterministic Cue state machine (`Slot A` Live, `Slot B` Pre-warm Next, independent `Overlay Slot` with 300ms fade ramp, `Blackout`/`Logo`/`Freeze` overrides, and EventLink auto-duck calculation). |
| `engine/output_window.rs` | Creates and reconfigures pure native `tauri::Window::builder(app, "led-output")` across `MonitorFullscreen` and `CustomRect { x, y, width, height }` targets. |
| `engine/compositor.rs` & `shaders.wgsl` | `wgpu` surface management and WGSL single-pass compositor supporting RGBA8 & BT.709 NV12 textures, `contain`/`cover`/`stretch`/`pixel_exact` UV mapping, transitions, overlay alpha blending, and blackout factor. |
| `engine/preview_bridge.rs` | CPU/GPU downscaler producing `480x270` RGBA/PNG-encoded proxy frames throttled to ~24fps for the operator console preview canvases. |
| `media/decoder.rs` | `MediaDecoder` trait with pure-Rust `StaticImageDecoder`, solid `ColorGenerator`, external `FfmpegCliPipeDecoder` fallback, and optional `#[cfg(feature = "ffmpeg-hw")]` adapter. |
| `media/overlay.rs` | `tiny-skia` + `ab_glyph` rasterizer for `center_title`, `lower_third`, and `countdown` templates with dirty-key + 1Hz countdown caching and 5% safe margins. |
| `media/audio.rs` | `cpal` output stream manager + lock-free `ringbuf` dual-slot audio mixer with linear and equal-power crossfade math and atomic master volume/mute controls. |
| `media/web_source.rs` | Phase 3 offscreen web source validator enforcing `http`/`https` allowlist, DNS resolution, and private/loopback/metadata IP SSRF blocking across redirects. |
| `remote/mod.rs` | `EventLink` peer coordinator bridging `eventlink-rs` commands (`led.cue.command`, `led.trigger.command`, `led.blackout.command`) and emitting `audio.duck.command` + `audio.deck.command` to `PlayMusic`. |

## 3. EventLink Auto-Ducking Invariant

Whenever the active Live Cue changes or `Blackout` toggles:
- **Engage Duck (`active: true`):** Sent when `!is_blackout`, the live cue source carries audio (`video` with `!cue.muted && cue.volume > 0.0`), and `cue.play_music.auto_duck_play_music == true`.
- **Release Duck (`active: false`):** Sent immediately when transitioning to a silent cue (`image`, `color`, muted video), pausing/stopping live audio, or activating `Blackout`.

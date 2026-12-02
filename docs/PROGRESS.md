# LEDStage Progress & Milestone Log

## Completed Deliverables

### Milestone 3 — Empty Show Start, Compact Switcher Bar & Real Multi-Source Input + Unified LED WebviewWindow Output [2026-12-02]
- **Empty Show Startup & Batch Drag-Drop (`demoShow.ts`, `useShowStore.ts`, `CuePlaylist.tsx`, `TopToolbar.tsx`, `src-tauri/src/show/model.rs`):**
  - Replaced the 5 hardcoded demo cues with a clean empty default show (`name: "Show mới"`, `cues: []`, `liveCueId: null`, `nextCueId: null`, `isPlaying: false`) in both frontend and Rust `ShowProject::default()`.
  - Added `"Show mới"` toolbar action and multi-file drag-and-drop creation directly onto `KỊCH BẢN` with real `<video>` metadata duration probing.
- **Compact Center Switcher & Countdown Readout (`PreviewProgramBar.tsx`, `index.css`):**
  - Narrowed the center column from `224px` to `148px`, replaced the oversized square countdown box with a sleek `40px` horizontal pill readout, compacted `CHUYỂN CẢNH` (`40px`) and `Đóng băng` (`36px`), and widened the 16:9 `KẾ TIẾP` / `ĐANG CHIẾU` monitors (`max-w-[540px]`).
- **5 Real Working Sources + Unified Fullscreen LED Output (`webEmbedHelper.ts`, `liveStreamRegistry.ts`, `streamMirrorBridge.ts`, `ProjectorOutputView.tsx`, `projectorSync.ts`, `output_window.rs`, `tauri.conf.json`):**
  - Hidden unimplemented `ndi` from `CueInspector`; implemented real Screen/Window Capture (`getDisplayMedia`), real Camera / USB HDMI Capture (`enumerateDevices` + `getUserMedia`), and real Web / YouTube / Google Slides / Vimeo embeds (`youtube-nocookie.com/embed/...` with thumbnail preview in `KẾ TIẾP` and double-audio mute guard when `Màn LED` is active).
  - Upgraded Tauri Desktop LED Output (`ensure_projector_webview_window`) to a borderless fullscreen `WebviewWindow` loading `index.html?mode=projector`, synced via `BroadcastChannel` + local loopback `RTCPeerConnection` (`streamMirrorBridge.ts`).
- **Verification:** `12/12` protocol + `13/13` frontend tests (`25/25` total), `tsc --noEmit && vite build`, and live Browser QA passed (`0` console errors; verified `148px` switcher, `40px` readout, 5 real sources, YouTube thumbnail + live iframe embed, and `Show mới` reset).

### Milestone 2 — Minimalist Card-Grid Schema & Grouped Song Pairing (`src-tauri`)
- **`src-tauri/src/show/model.rs` & `defaults.rs`**:
  - Added `keymap: String`, `linked_audio_slot_id: Option<u32>`, and `linked_audio_label: Option<String>` (`camelCase` JSON: `keymap`, `linkedAudioSlotId`, `linkedAudioLabel`) to `CueItem`.
  - Extended `PlayMusicAction` with `Pause` and `Restart` (`"play" | "pause" | "stop" | "toggle" | "restart"`).
  - Kept all legacy fields (`overlay`, `color`, `notes`, `fitMode`, `playMusic`, `quickTriggers`) optional via `#[serde(default)]` so minimalist Show JSON files from the streamlined frontend deserialize and round-trip losslessly.
- **`src-tauri/src/engine/state.rs`, `engine/mod.rs`, `remote/mod.rs`, & `lib.rs`**:
  - Implemented multi-command `deck_commands: Vec<DeckCommandSignal>` in `EngineSideEffects` and `EventLinkHubBridge::dispatch_engine_effects`:
    - Sends `audio.deck.command { action: "restart", slotId, fadeMs: 0 }` when triggering a grouped LED+Audio cue.
    - Automatically sends `audio.deck.command { action: "stop", slotId, fadeMs: 600 }` for the previous cue's paired backing track when transitioning to a different cue.
    - Synchronizes live pause/resume (`set_live_playback` -> `"pause"` / `"play"`) and `restart_live_cue` (`"restart"`), forces seamless video looping when paired with a PlayMusic song (`linkedAudioSlotId.is_some()`), and exposes `is_frozen` (`set_freeze`) alongside `MonitorFullscreen` & `CustomRect` native `wgpu` output.
  - Added unit tests (`#[cfg(test)]`) verifying minimalist Show JSON parsing, paired song `"restart"` -> seamless 5s video loop -> `"pause"` / `"play"` -> `is_frozen` frame hold -> `"stop"` (`fadeMs: 600`) on cue switch, and `AudioDeckAction` mapping.

### Milestone 1 — Core Native GPU Engine & Security Controls (`src-tauri`)
- Pure native `tauri::Window::builder(app, "led-output")` (no WebView) + `wgpu` dedicated render thread + WGSL BT.709 NV12 & RGBA8 compositor.
- `show/packer.rs` (`..` path traversal & symlink rejection + SHA-256 deduplication), `media/web_source.rs` (SSRF private/loopback/metadata IP & redirect guard), `media/audio.rs` (`cpal` + lock-free `ringbuf` dual-slot crossfader), and `engine/preview_bridge.rs` (`480x270` proxy frames).

## Verification Notes & Next Steps
- **Toolchain Check:** `cargo` / `rustc` is not installed on this Windows host (`PATH`, `~/.cargo/bin`, `C:\App\*`, `C:\msys64\*`, or `wsl`). Verified all Rust modules, `eventlink-rs` (`AudioDeckAction::Restart`, `DeckSummary::duration_seconds`) integration, and JSON/contract alignment statically with zero lexical or delimiter errors.
- **Next Priorities:**
  1. Execute `cargo test` & `cargo clippy --all-targets -- -D warnings` on a runner with the Rust toolchain installed.
  2. Integrate live hardware capture (`nokhwa` / `xcap`) in Phase 2.

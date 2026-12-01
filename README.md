# LEDStage Studio

Lightweight live event LED screen playout and cue workstation built with **Tauri v2**, **Rust (`wgpu` + `cpal` + `tiny-skia`)**, and **React 19**. Designed to replace heavy OBS Studio Projector workflows on stage laptops while synchronizing seamlessly with **PlayMusic Studio** over **EventLink v1**.

## Key Capabilities

- **Pure GPU Native LED Output (`wgpu`):** Renders directly to a borderless native `tauri::Window` (`led-output`) with zero WebView overhead on the LED screen. Supports both **Monitor Fullscreen** and **Custom Pixel Mapping (`X, Y, Width, Height`)** for LED sending cards (NovaStar, Colorlight, Brompton).
- **Dual-Slot Pre-Warm Playout:** Slot A (`Live`) and pre-warmed Slot B (`Next`) with hardware/software WGSL transitions (`Cut`, `Fade`, `SlideLeft`, `SlideUp`, `Stinger`) and instant stage overrides (`Blackout`, `Logo`, `Freeze`).
- **Independent Vietnamese Text & Countdown Overlay:** Renders `center_title`, `lower_third`, and `countdown` templates with full Vietnamese diacritics, anti-glare stroke, drop shadow, pill background opacity, and 5% safe margins—fading smoothly (`300ms`) without interrupting running video playback.
- **Lock-Free Stage Audio & PlayMusic Auto-Ducking:** `cpal` + `ringbuf` dual-slot audio mixer with equal-power/linear crossfades and automatic `EventLink` ducking (`audio.duck.command`) so background music in `PlayMusic` lowers smoothly whenever an unmuted LED video cue goes live.
- **Portable Show Bundler (`Đóng gói Show`):** Deduplicates and copies all referenced show media into a portable `./media/` bundle with strict path-traversal protection.

## Workspace Commands

```bash
# Install frontend dependencies
npm --prefix frontend install

# Run Operator Console in browser/dev mode (port 5174, side-by-side with PlayMusic on 5173)
npm run dev

# Type-check & run unit tests
npm run typecheck
npm test

# Launch full Tauri v2 desktop application (requires Rust toolchain)
npm run tauri dev
```

## Optional Cargo Features (`src-tauri`)

- Default build compiles cleanly with pure-Rust crates (`wgpu`, `image`, `tiny-skia`, `ab_glyph`, `cpal`, `ringbuf`, `eventlink-rs`) plus automatic `ffmpeg` CLI frame-pipe discovery when `ffmpeg` is available on `PATH`.
- `--features ffmpeg-hw`: Enables linked `ffmpeg-next` hardware-accelerated decoding (`D3D11VA` on Windows, `VAAPI` on Linux).
- `--features ndi`: Enables Phase 3 NDI network video receiver integration.

# LEDSTAGE - AGENT RULES & ARCHITECTURAL STANDARDS

## 1. Project Overview & Target Platform
- **Application Name:** `ledstage`
- **Target OS:** Windows 10/11 (64-bit) & Ubuntu 24.04+ LTS (X11 / Wayland via Tauri v2 `.nsis`, `.deb`, `.AppImage`)
- **Primary Domain:** Lightweight Live Event LED Screen Playout, Cue Sequencer, and Stage Text Overlay Console
- **Ecosystem Integration:** Native peer in the Event Software Ecosystem (`EventLink v1`) alongside `playmusic` (`C:\Project\playmusic`) via shared SDK `C:\Project\eventlink-protocol`.

## 2. Core Architecture & Tech Stack
- **Desktop Shell:** Tauri v2 (`unstable` feature enabled for pure native `tauri::Window` LED output without WebView overhead)
- **GPU Playout Engine:** `wgpu` + WGSL single-pass shader (BT.709 NV12 & RGBA8, FitModes, Transitions, Independent Overlay Alpha)
- **Media & Overlay Engine:** Modular `MediaDecoder` trait (`image` + `ffmpeg` pipe fallback + optional `ffmpeg-hw` feature), `tiny-skia` + `ab_glyph` Vietnamese Unicode text rasterizer, `cpal` + `ringbuf` lock-free dual-slot audio mixer
- **Control UI (`frontend/`):** React 19 + TypeScript + Vite 6 (port `5174`) + Tailwind CSS v3 + Zod + `lucide-react`

## 3. Directory Layout Standards
```text
ledstage/
├── frontend/               # React 19 Operator Console (100% Vietnamese UI, port 5174)
├── src-tauri/              # Rust Playout Engine, GPU Compositor, Media & EventLink Hub
│   ├── src/
│   │   ├── show/           # ShowProject schema & traversal-safe Show Packer
│   │   ├── engine/         # Slot A/B state machine, wgpu compositor, native LED window
│   │   ├── media/          # Video/Image decoder, Vietnamese overlay, cpal audio, SSRF guard
│   │   └── remote/         # EventLink remote control & snapshot adapter
├── docs/                   # Architecture & Milestone Progress documentation
└── .local/                 # Git-ignored developer scratchpad
```

## 4. Mandatory Engineering & Security Invariants
1. **Pure Native LED Output:** Never spawn a WebView for the external LED screen. Always render directly to a borderless `tauri::Window` via `wgpu::Surface` (`MonitorFullscreen` or `CustomRect { x, y, width, height }`).
2. **Independent Live Overlay Slot:** Updating or toggling Vietnamese text/countdown overlays (`OverlaySpec`) must fade smoothly (`300ms`) on the dedicated Overlay Slot without restarting or stuttering the active video cue.
3. **Structured JSend Envelope:** Every Tauri command returns `{ "success": true, "data": T, "message"?: string }` or `{ "success": false, "error": { "code": string, "message": string, "details": null } }`.
4. **Path Traversal & SSRF Defense:**
   - `show::packer` strictly rejects `..` parent traversal segments, UNC device prefixes, and symlink escapes before copying media into `./media/`.
   - `media::web_source` validates schemes (`http` / `https` only), resolves DNS, and blocks loopback, RFC1918 private, link-local, and cloud metadata IPs (`169.254.169.254`, `127.0.0.0/8`, `::1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fd00::/8`).
5. **Zero Root Clutter & Language Boundary:**
   - Keep repository root clean. Code, identifiers, comments, and docs in English; Operator UI copywriting 100% natural Vietnamese (`Thuần Tiếng Việt`) with SVG icons only (`lucide-react`).

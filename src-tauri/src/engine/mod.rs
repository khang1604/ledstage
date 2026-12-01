pub mod compositor;
pub mod output_window;
pub mod preview_bridge;
pub mod state;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter};

use crate::engine::compositor::{CompositorFramePacket, CompositorThreadHandle};
use crate::engine::preview_bridge::PreviewBridge;
use crate::engine::state::{EngineSideEffects, EngineStateMachine, EngineStateSnapshot};
use crate::media::audio::AudioOutputManager;
use crate::media::decoder::{open_decoder_for_source, DecodedFrame, MediaDecoder, SolidColorDecoder};
use crate::media::overlay::OverlayRasterizer;
use crate::show::model::{FitMode, OutputConfig, OverlaySpec, ShowProject};

pub struct RuntimeEngine {
    pub state: EngineStateMachine,
    pub show_base_dir: Option<PathBuf>,
    pub audio: AudioOutputManager,
    pub overlay_rasterizer: OverlayRasterizer,
    pub preview_bridge: PreviewBridge,
    pub compositor: Option<CompositorThreadHandle>,
    pub output_dimensions: (u32, u32),
    slot_a_decoder: Box<dyn MediaDecoder>,
    slot_b_decoder: Option<Box<dyn MediaDecoder>>,
    frozen_frame: Option<DecodedFrame>,
}

impl RuntimeEngine {
    pub fn new(project: ShowProject) -> Self {
        let mut engine = Self {
            state: EngineStateMachine::new(project),
            show_base_dir: None,
            audio: AudioOutputManager::new(),
            overlay_rasterizer: OverlayRasterizer::new(),
            preview_bridge: PreviewBridge::new(),
            compositor: None,
            output_dimensions: (1920, 1080),
            slot_a_decoder: Box::new(SolidColorDecoder::new("#0d0e12")),
            slot_b_decoder: None,
            frozen_frame: None,
        };
        engine.prewarm_slot_b();
        engine
    }

    pub fn prewarm_slot_b(&mut self) {
        let next_source = self.state.next_cue().map(|c| c.source.clone());
        self.slot_b_decoder = next_source.and_then(|src| {
            open_decoder_for_source(&src, self.show_base_dir.as_deref()).ok()
        });
    }

    pub fn reload_live_decoder(&mut self) {
        if let Some(src) = self.state.live_cue().map(|c| c.source.clone()) {
            if let Ok(dec) = open_decoder_for_source(&src, self.show_base_dir.as_deref()) {
                self.slot_a_decoder = dec;
            }
        }
    }

    pub fn trigger_go(&mut self) -> Result<(EngineStateSnapshot, EngineSideEffects), String> {
        let promoted = self.slot_b_decoder.take();
        let effects = self.state.trigger_go()?;
        if let Some(ready) = promoted {
            self.slot_a_decoder = ready;
        } else {
            self.reload_live_decoder();
        }
        self.frozen_frame = None;
        self.prewarm_slot_b();
        self.pump_compositor_frame();
        Ok((self.state.snapshot(), effects))
    }

    pub fn jump_to_cue(
        &mut self,
        cue_id: &str,
    ) -> Result<(EngineStateSnapshot, EngineSideEffects), String> {
        let effects = self.state.jump_to_cue(cue_id)?;
        self.reload_live_decoder();
        self.frozen_frame = None;
        self.prewarm_slot_b();
        self.pump_compositor_frame();
        Ok((self.state.snapshot(), effects))
    }

    pub fn select_next(&mut self, cue_id: &str) -> Result<EngineStateSnapshot, String> {
        self.state.select_next_cue(cue_id)?;
        self.prewarm_slot_b();
        Ok(self.state.snapshot())
    }

    pub fn set_live_playback(&mut self, playing: bool) -> (EngineStateSnapshot, EngineSideEffects) {
        let effects = self.state.set_live_playback(playing);
        self.pump_compositor_frame();
        (self.state.snapshot(), effects)
    }

    pub fn restart_live_cue(&mut self) -> (EngineStateSnapshot, EngineSideEffects) {
        let effects = self.state.restart_live_cue();
        let _ = self.slot_a_decoder.seek_ms(self.state.snapshot().elapsed_ms);
        self.frozen_frame = None;
        self.pump_compositor_frame();
        (self.state.snapshot(), effects)
    }

    pub fn set_freeze(&mut self, frozen: bool) -> EngineStateSnapshot {
        self.state.set_freeze(frozen);
        if !frozen {
            self.frozen_frame = None;
        }
        self.pump_compositor_frame();
        self.state.snapshot()
    }

    pub fn update_live_overlay(&mut self, spec: OverlaySpec) -> EngineStateSnapshot {
        self.state.update_live_overlay(spec);
        self.pump_compositor_frame();
        self.state.snapshot()
    }

    pub fn set_blackout(&mut self, active: bool) -> (EngineStateSnapshot, EngineSideEffects) {
        let effects = self.state.set_blackout(active);
        self.pump_compositor_frame();
        (self.state.snapshot(), effects)
    }

    pub fn set_quick_trigger(
        &mut self,
        trigger_id: &str,
        mode: &str,
    ) -> Result<(EngineStateSnapshot, EngineSideEffects), String> {
        let effects = self.state.set_quick_trigger(trigger_id, mode)?;
        if !self.state.snapshot().is_frozen {
            self.frozen_frame = None;
        }
        self.pump_compositor_frame();
        Ok((self.state.snapshot(), effects))
    }

    pub fn attach_compositor(&mut self, handle: Option<CompositorThreadHandle>, w: u32, h: u32) {
        if let Some(mut old) = self.compositor.take() {
            old.shutdown();
        }
        self.output_dimensions = (w.max(64), h.max(64));
        self.compositor = handle;
        self.pump_compositor_frame();
    }

    pub fn set_output_config(&mut self, config: OutputConfig) -> EngineStateSnapshot {
        self.state.set_output_config(config);
        self.state.snapshot()
    }

    pub fn pump_compositor_frame(&mut self) {
        self.pump_compositor_frame_with_app(None);
    }

    pub fn pump_compositor_frame_with_app(&mut self, app: Option<&AppHandle>) {
        let snap = self.state.snapshot();
        let frame_a = if snap.is_frozen {
            if let Some(ref frozen) = self.frozen_frame {
                frozen.clone()
            } else {
                let decoded = self
                    .slot_a_decoder
                    .decode_next_frame(snap.elapsed_ms)
                    .ok()
                    .flatten()
                    .unwrap_or_else(|| SolidColorDecoder::new("#0d0e12").decode_next_frame(0).ok().flatten().expect("slate"));
                self.frozen_frame = Some(decoded.clone());
                decoded
            }
        } else {
            self.slot_a_decoder
                .decode_next_frame(snap.elapsed_ms)
                .ok()
                .flatten()
                .unwrap_or_else(|| SolidColorDecoder::new("#0d0e12").decode_next_frame(0).ok().flatten().expect("slate"))
        };

        let frame_b = self
            .slot_b_decoder
            .as_mut()
            .and_then(|d| d.decode_next_frame(0).ok().flatten());

        let (out_w, out_h) = self.output_dimensions;
        let overlay_bitmap = if snap.overlay_opacity > 0.005 {
            self.overlay_rasterizer
                .render_cached(
                    out_w,
                    out_h,
                    &snap.live_overlay,
                    snap.countdown_remaining_seconds,
                )
                .ok()
        } else {
            None
        };

        let blackout_gain = if snap.is_blackout { 0.0 } else { 1.0 };
        if let Some(app_handle) = app {
            let ov_ref = overlay_bitmap.as_deref().map(|b| (b, snap.overlay_opacity));
            if let Some(live_proxy) =
                self.preview_bridge
                    .maybe_encode_proxy(true, &frame_a, ov_ref, blackout_gain)
            {
                let _ = app_handle.emit("ledstage://preview-frame", &live_proxy);
            }
            if let Some(ref fb) = frame_b {
                if let Some(next_proxy) =
                    self.preview_bridge.maybe_encode_proxy(false, fb, None, 1.0)
                {
                    let _ = app_handle.emit("ledstage://preview-frame", &next_proxy);
                }
            }
        }

        if let Some(ref comp) = self.compositor {
            let fit_a = self.state.live_cue().map(|c| c.fit_mode).unwrap_or(FitMode::Contain);
            let fit_b = self.state.next_cue().map(|c| c.fit_mode).unwrap_or(FitMode::Contain);
            comp.send_frame(CompositorFramePacket {
                slot_a: frame_a,
                slot_b: frame_b,
                overlay: overlay_bitmap,
                fit_a,
                fit_b,
                transition_kind: snap.transition_kind,
                transition_progress: snap.transition_progress,
                overlay_opacity: snap.overlay_opacity,
                blackout_gain,
            });
        }
    }
}

pub type SharedEngine = Arc<Mutex<RuntimeEngine>>;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::state::PAIRED_AUDIO_STOP_FADE_MS;
    use crate::show::model::PlayMusicAction;

    #[test]
    fn deserializes_minimalist_show_json_and_drives_paired_audio_lifecycle() {
        let minimal_json = r#"{
            "name": "Gala Tối Giản",
            "cues": [
                {
                    "id": "c-song-1",
                    "title": "Tiết mục Hát Mở Màn",
                    "keymap": "F1",
                    "linkedAudioSlotId": 3,
                    "linkedAudioLabel": "Beat Mở Màn",
                    "source": { "type": "video", "path": "./media/loop_5s.mp4", "durationMs": 5000 }
                },
                {
                    "id": "c-award-2",
                    "title": "Vinh Danh Cá Nhân",
                    "keymap": "F2",
                    "source": { "type": "image", "path": "./media/award.png" }
                }
            ]
        }"#;

        let show: ShowProject = serde_json::from_str(minimal_json).expect("parse minimalist show");
        show.validate().expect("validate minimalist show");
        assert_eq!(show.cues[0].keymap, "F1");
        assert_eq!(show.cues[0].linked_audio_slot_id, Some(3));
        assert!(show.cues[0].overlay.is_none());

        let mut sm = EngineStateMachine::new(show);

        // 1. Trigger grouped cue -> sends "restart" (fadeMs: 0) on paired slot #3
        let fx_go = sm.trigger_go().expect("GO grouped song cue");
        assert_eq!(fx_go.deck_commands.len(), 1);
        assert_eq!(fx_go.deck_commands[0].action, PlayMusicAction::Restart);
        assert_eq!(fx_go.deck_commands[0].slot_id, 3);
        assert_eq!(fx_go.deck_commands[0].fade_ms, 0);

        // 2. Short 5s video paired with song loops seamlessly past 5000ms
        let _ = sm.tick(5200);
        assert!(sm.snapshot().is_playing);
        assert_eq!(sm.snapshot().elapsed_ms, 200);

        // 3. Live Pause & Resume forward "pause" and "play" to paired slot #3
        let fx_pause = sm.set_live_playback(false);
        assert_eq!(fx_pause.deck_commands[0].action, PlayMusicAction::Pause);
        assert_eq!(fx_pause.deck_commands[0].slot_id, 3);

        let fx_resume = sm.set_live_playback(true);
        assert_eq!(fx_resume.deck_commands[0].action, PlayMusicAction::Play);
        assert_eq!(fx_resume.deck_commands[0].slot_id, 3);

        // 4. Freeze holds live elapsed_ms
        sm.set_freeze(true);
        assert!(sm.snapshot().is_frozen);
        let held = sm.snapshot().elapsed_ms;
        let _ = sm.tick(1000);
        assert_eq!(sm.snapshot().elapsed_ms, held);

        // 5. Switching away to unpaired Cue #2 auto-stops old paired slot #3 with fadeMs: 600
        let fx_next = sm.trigger_go().expect("GO cue 2");
        assert_eq!(fx_next.deck_commands.len(), 1);
        assert_eq!(fx_next.deck_commands[0].action, PlayMusicAction::Stop);
        assert_eq!(fx_next.deck_commands[0].slot_id, 3);
        assert_eq!(fx_next.deck_commands[0].fade_ms, PAIRED_AUDIO_STOP_FADE_MS);
        assert!(!sm.snapshot().is_frozen);
    }
}

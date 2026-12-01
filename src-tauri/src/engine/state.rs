use serde::{Deserialize, Serialize};

use crate::show::model::{
    CountdownFinishAction, CueItem, LoopMode, OutputConfig, OverlaySpec, OverlayTemplate,
    PlayMusicAction, QuickTriggerKind, ShowProject, TransitionKind,
};

pub const OVERLAY_FADE_DURATION_MS: u64 = 300;
pub const PAIRED_AUDIO_STOP_FADE_MS: u32 = 600;
const DEFAULT_DUCK_RELEASE_FADE_MS: u32 = 600;
const PAUSE_RESUME_FADE_MS: u32 = 150;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoDuckSignal {
    pub active: bool,
    pub ratio: f32,
    pub fade_ms: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckCommandSignal {
    pub action: PlayMusicAction,
    pub slot_id: u32,
    pub fade_ms: u32,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct EngineSideEffects {
    pub auto_duck: Option<AutoDuckSignal>,
    pub deck_commands: Vec<DeckCommandSignal>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStateSnapshot {
    pub show_name: String,
    pub output_active: bool,
    pub output_config: OutputConfig,
    pub live_cue_id: Option<String>,
    pub next_cue_id: Option<String>,
    pub live_cue_title: String,
    pub next_cue_title: String,
    pub next_prewarmed: bool,
    pub is_playing: bool,
    pub elapsed_ms: u64,
    pub duration_ms: Option<u64>,
    pub remaining_seconds: u32,
    pub in_transition: bool,
    pub transition_kind: TransitionKind,
    pub transition_progress: f32,
    pub is_blackout: bool,
    pub is_logo_active: bool,
    pub is_frozen: bool,
    pub is_freeze_active: bool,
    pub active_paired_audio_slot_id: Option<u32>,
    pub overlay_visible: bool,
    pub overlay_opacity: f32,
    pub live_overlay: OverlaySpec,
    pub countdown_remaining_seconds: u32,
    pub is_playmusic_ducked: bool,
    pub project: ShowProject,
}

pub struct EngineStateMachine {
    project: ShowProject,
    live_cue_id: Option<String>,
    next_cue_id: Option<String>,
    next_prewarmed: bool,
    is_playing: bool,
    elapsed_ms: u64,
    in_transition: bool,
    transition_kind: TransitionKind,
    transition_duration_ms: u32,
    transition_elapsed_ms: u64,
    is_blackout: bool,
    is_logo_active: bool,
    is_frozen: bool,
    active_paired_audio_slot_id: Option<u32>,
    overlay_opacity: f32,
    overlay_target_opacity: f32,
    countdown_remaining_ms: u64,
    duck_currently_active: bool,
}

impl EngineStateMachine {
    pub fn new(project: ShowProject) -> Self {
        let first_next = project.cues.first().map(|c| c.id.clone());
        let countdown_ms = (project.live_overlay.countdown_seconds as u64) * 1000;
        let initial_ov_op = if project.live_overlay.enabled { 1.0 } else { 0.0 };
        Self {
            next_prewarmed: first_next.is_some(),
            project,
            live_cue_id: None,
            next_cue_id: first_next,
            is_playing: false,
            elapsed_ms: 0,
            in_transition: false,
            transition_kind: TransitionKind::Fade,
            transition_duration_ms: 400,
            transition_elapsed_ms: 0,
            is_blackout: false,
            is_logo_active: false,
            is_frozen: false,
            active_paired_audio_slot_id: None,
            overlay_opacity: initial_ov_op,
            overlay_target_opacity: initial_ov_op,
            countdown_remaining_ms: countdown_ms,
            duck_currently_active: false,
        }
    }

    pub fn project(&self) -> &ShowProject {
        &self.project
    }

    pub fn replace_project(&mut self, project: ShowProject) -> Result<(), String> {
        project.validate()?;
        if let Some(ref next_id) = self.next_cue_id {
            if !project.cues.iter().any(|c| &c.id == next_id) {
                self.next_cue_id = project.cues.first().map(|c| c.id.clone());
            }
        } else {
            self.next_cue_id = project.cues.first().map(|c| c.id.clone());
        }
        if let Some(ref live_id) = self.live_cue_id {
            self.active_paired_audio_slot_id = project
                .cues
                .iter()
                .find(|c| &c.id == live_id)
                .and_then(|c| c.linked_audio_slot_id);
        }
        self.next_prewarmed = self.next_cue_id.is_some();
        self.project = project;
        Ok(())
    }

    pub fn select_next_cue(&mut self, cue_id: &str) -> Result<(), String> {
        if !self.project.cues.iter().any(|c| c.id == cue_id) {
            return Err(format!("Không tìm thấy tiết mục kế tiếp: '{cue_id}'"));
        }
        self.next_cue_id = Some(cue_id.to_string());
        self.next_prewarmed = true;
        Ok(())
    }

    pub fn trigger_go(&mut self) -> Result<EngineSideEffects, String> {
        let target_id = self
            .next_cue_id
            .clone()
            .or_else(|| self.project.cues.first().map(|c| c.id.clone()))
            .ok_or_else(|| "Danh sách kịch bản đang trống".to_string())?;
        self.activate_cue_by_id(&target_id)
    }

    pub fn jump_to_cue(&mut self, cue_id: &str) -> Result<EngineSideEffects, String> {
        self.activate_cue_by_id(cue_id)
    }

    fn activate_cue_by_id(&mut self, cue_id: &str) -> Result<EngineSideEffects, String> {
        let idx = self
            .project
            .cues
            .iter()
            .position(|c| c.id == cue_id)
            .ok_or_else(|| format!("Không tìm thấy tiết mục '{cue_id}'"))?;

        let cue = self.project.cues[idx].clone();
        let previous_paired_slot = self.active_paired_audio_slot_id;
        let had_live = self.live_cue_id.is_some();

        self.live_cue_id = Some(cue.id.clone());
        self.elapsed_ms = cue.in_point_ms;
        self.is_playing = true;
        self.is_blackout = false;
        self.is_logo_active = false;
        self.is_frozen = false;
        self.sync_trigger_flags();

        let next_idx = idx + 1;
        self.next_cue_id = self.project.cues.get(next_idx).map(|c| c.id.clone());
        self.next_prewarmed = self.next_cue_id.is_some();

        self.transition_kind = cue.transition.kind;
        self.transition_duration_ms = cue.transition.duration_ms;
        self.transition_elapsed_ms = 0;
        self.in_transition = had_live
            && !matches!(cue.transition.kind, TransitionKind::Cut)
            && cue.transition.duration_ms > 0;

        if let Some(ov) = cue.overlay.clone() {
            self.countdown_remaining_ms = (ov.countdown_seconds as u64) * 1000;
            self.overlay_target_opacity = if ov.enabled { 1.0 } else { 0.0 };
            self.project.live_overlay = ov;
        } else {
            self.project.live_overlay.enabled = false;
            self.overlay_target_opacity = 0.0;
        }

        let mut effects = self.reconcile_auto_duck_signal(Some(&cue));
        let next_paired_slot = cue.linked_audio_slot_id.filter(|&id| id >= 1);

        if let Some(old_slot) = previous_paired_slot {
            if Some(old_slot) != next_paired_slot {
                effects.deck_commands.push(DeckCommandSignal {
                    action: PlayMusicAction::Stop,
                    slot_id: old_slot,
                    fade_ms: PAIRED_AUDIO_STOP_FADE_MS,
                });
            }
        }

        self.active_paired_audio_slot_id = next_paired_slot;
        if let Some(slot_id) = next_paired_slot {
            effects.deck_commands.push(DeckCommandSignal {
                action: PlayMusicAction::Restart,
                slot_id,
                fade_ms: 0,
            });
        } else if cue.play_music.enabled {
            if let Some(slot_id) = cue.play_music.slot_id.filter(|&id| id >= 1) {
                effects.deck_commands.push(DeckCommandSignal {
                    action: cue.play_music.action,
                    slot_id,
                    fade_ms: cue.play_music.fade_ms,
                });
            }
        }
        Ok(effects)
    }

    pub fn set_live_playback(&mut self, playing: bool) -> EngineSideEffects {
        if self.live_cue_id.is_none() || self.is_playing == playing {
            return EngineSideEffects::default();
        }
        self.is_playing = playing;
        let mut effects = EngineSideEffects::default();
        if let Some(slot_id) = self.active_paired_audio_slot_id {
            effects.deck_commands.push(DeckCommandSignal {
                action: if playing {
                    PlayMusicAction::Play
                } else {
                    PlayMusicAction::Pause
                },
                slot_id,
                fade_ms: PAUSE_RESUME_FADE_MS,
            });
        }
        effects
    }

    pub fn restart_live_cue(&mut self) -> EngineSideEffects {
        let Some(in_ms) = self.live_cue().map(|c| c.in_point_ms) else {
            return EngineSideEffects::default();
        };
        self.elapsed_ms = in_ms;
        self.is_playing = true;
        self.is_frozen = false;
        self.sync_trigger_flags();

        let mut effects = EngineSideEffects::default();
        if let Some(slot_id) = self.active_paired_audio_slot_id {
            effects.deck_commands.push(DeckCommandSignal {
                action: PlayMusicAction::Restart,
                slot_id,
                fade_ms: 0,
            });
        }
        effects
    }

    pub fn set_freeze(&mut self, frozen: bool) {
        self.is_frozen = frozen;
        self.sync_trigger_flags();
    }

    pub fn update_live_overlay(&mut self, spec: OverlaySpec) {
        let countdown_changed = spec.countdown_seconds != self.project.live_overlay.countdown_seconds
            || spec.template != self.project.live_overlay.template;
        if countdown_changed && matches!(spec.template, OverlayTemplate::Countdown) {
            self.countdown_remaining_ms = (spec.countdown_seconds as u64) * 1000;
        }
        self.overlay_target_opacity = if spec.enabled { 1.0 } else { 0.0 };
        self.project.live_overlay = spec;
    }

    pub fn set_blackout(&mut self, active: bool) -> EngineSideEffects {
        self.is_blackout = active;
        self.sync_trigger_flags();
        let current_cue = self.live_cue().cloned();
        self.reconcile_auto_duck_signal(current_cue.as_ref())
    }

    pub fn set_quick_trigger(
        &mut self,
        trigger_id: &str,
        mode: &str,
    ) -> Result<EngineSideEffects, String> {
        if trigger_id == "freeze" {
            let next_frozen = match mode {
                "activate" => true,
                "deactivate" => false,
                _ => !self.is_frozen,
            };
            self.set_freeze(next_frozen);
            return Ok(EngineSideEffects::default());
        }

        let idx = self
            .project
            .quick_triggers
            .iter()
            .position(|t| t.id == trigger_id)
            .ok_or_else(|| format!("Không tìm thấy nút kích nhanh '{trigger_id}'"))?;

        let current = self.project.quick_triggers[idx].active;
        let next_active = match mode {
            "activate" => true,
            "deactivate" => false,
            _ => !current,
        };
        let kind = self.project.quick_triggers[idx].kind;
        self.project.quick_triggers[idx].active = next_active;

        match kind {
            QuickTriggerKind::Blackout => return Ok(self.set_blackout(next_active)),
            QuickTriggerKind::Logo => self.is_logo_active = next_active,
            QuickTriggerKind::Freeze => self.is_frozen = next_active,
            QuickTriggerKind::Loop | QuickTriggerKind::Custom => {}
        }

        let current_cue = self.live_cue().cloned();
        Ok(self.reconcile_auto_duck_signal(current_cue.as_ref()))
    }

    pub fn set_output_config(&mut self, config: OutputConfig) {
        self.project.output = config;
    }

    pub fn tick(&mut self, delta_ms: u64) -> EngineSideEffects {
        let step_op = (delta_ms as f32) / (OVERLAY_FADE_DURATION_MS as f32);
        if self.overlay_opacity < self.overlay_target_opacity {
            self.overlay_opacity = (self.overlay_opacity + step_op).min(self.overlay_target_opacity);
        } else if self.overlay_opacity > self.overlay_target_opacity {
            self.overlay_opacity = (self.overlay_opacity - step_op).max(self.overlay_target_opacity);
        }

        if self.in_transition {
            self.transition_elapsed_ms += delta_ms;
            if self.transition_elapsed_ms >= self.transition_duration_ms as u64 {
                self.in_transition = false;
            }
        }

        if self.is_playing && !self.is_frozen {
            self.elapsed_ms = self.elapsed_ms.saturating_add(delta_ms);
            if let Some(cue) = self.live_cue() {
                let dur = cue.out_point_ms.or(match &cue.source {
                    crate::show::model::CueSource::Video { duration_ms, .. } => *duration_ms,
                    _ => None,
                });
                let force_loop =
                    cue.linked_audio_slot_id.is_some() || matches!(cue.loop_mode, LoopMode::Loop);
                if let Some(total_dur) = dur.filter(|&d| d > 0) {
                    if self.elapsed_ms >= total_dur {
                        if force_loop {
                            self.elapsed_ms %= total_dur;
                        } else {
                            self.elapsed_ms = total_dur;
                            self.is_playing = false;
                        }
                    }
                }
            }
        }

        if self.project.live_overlay.enabled
            && matches!(self.project.live_overlay.template, OverlayTemplate::Countdown)
            && self.countdown_remaining_ms > 0
        {
            self.countdown_remaining_ms = self.countdown_remaining_ms.saturating_sub(delta_ms);
            if self.countdown_remaining_ms == 0 {
                match self.project.live_overlay.on_finish {
                    CountdownFinishAction::HoldZero => {}
                    CountdownFinishAction::HideOverlay => {
                        self.project.live_overlay.enabled = false;
                        self.overlay_target_opacity = 0.0;
                    }
                    CountdownFinishAction::NextCue => {
                        if let Ok(effects) = self.trigger_go() {
                            return effects;
                        }
                    }
                }
            }
        }
        EngineSideEffects::default()
    }

    pub fn live_cue(&self) -> Option<&CueItem> {
        let id = self.live_cue_id.as_deref()?;
        self.project.cues.iter().find(|c| c.id == id)
    }

    pub fn next_cue(&self) -> Option<&CueItem> {
        let id = self.next_cue_id.as_deref()?;
        self.project.cues.iter().find(|c| c.id == id)
    }

    pub fn snapshot(&self) -> EngineStateSnapshot {
        let live = self.live_cue();
        let next = self.next_cue();
        let duration_ms = live.and_then(|c| {
            c.out_point_ms.or(match &c.source {
                crate::show::model::CueSource::Video { duration_ms, .. } => *duration_ms,
                _ => None,
            })
        });
        let remaining_seconds = duration_ms
            .map(|dur| (dur.saturating_sub(self.elapsed_ms) / 1000) as u32)
            .unwrap_or(0);
        let progress = if self.in_transition && self.transition_duration_ms > 0 {
            ((self.transition_elapsed_ms as f32) / (self.transition_duration_ms as f32)).clamp(0.0, 1.0)
        } else {
            0.0
        };

        EngineStateSnapshot {
            show_name: self.project.name.clone(),
            output_active: self.project.output.active,
            output_config: self.project.output.clone(),
            live_cue_id: self.live_cue_id.clone(),
            next_cue_id: self.next_cue_id.clone(),
            live_cue_title: live.map(|c| c.title.clone()).unwrap_or_default(),
            next_cue_title: next.map(|c| c.title.clone()).unwrap_or_default(),
            next_prewarmed: self.next_prewarmed,
            is_playing: self.is_playing,
            elapsed_ms: self.elapsed_ms,
            duration_ms,
            remaining_seconds,
            in_transition: self.in_transition,
            transition_kind: self.transition_kind,
            transition_progress: progress,
            is_blackout: self.is_blackout,
            is_logo_active: self.is_logo_active,
            is_frozen: self.is_frozen,
            is_freeze_active: self.is_frozen,
            active_paired_audio_slot_id: self.active_paired_audio_slot_id,
            overlay_visible: self.overlay_opacity > 0.01,
            overlay_opacity: self.overlay_opacity,
            live_overlay: self.project.live_overlay.clone(),
            countdown_remaining_seconds: ((self.countdown_remaining_ms + 999) / 1000) as u32,
            is_playmusic_ducked: self.duck_currently_active,
            project: self.project.clone(),
        }
    }

    fn sync_trigger_flags(&mut self) {
        for item in &mut self.project.quick_triggers {
            match item.kind {
                QuickTriggerKind::Blackout => item.active = self.is_blackout,
                QuickTriggerKind::Logo => item.active = self.is_logo_active,
                QuickTriggerKind::Freeze => item.active = self.is_frozen,
                QuickTriggerKind::Loop | QuickTriggerKind::Custom => {}
            }
        }
    }

    fn reconcile_auto_duck_signal(&mut self, live_cue: Option<&CueItem>) -> EngineSideEffects {
        let has_paired_backing = live_cue
            .and_then(|c| c.linked_audio_slot_id)
            .is_some();
        let should_duck = !self.is_blackout
            && !self.is_logo_active
            && !has_paired_backing
            && live_cue
                .map(|c| c.emits_live_audio() && c.play_music.auto_duck_play_music)
                .unwrap_or(false);

        if should_duck == self.duck_currently_active {
            return EngineSideEffects::default();
        }
        self.duck_currently_active = should_duck;

        let (ratio, fade_ms) = if should_duck {
            live_cue
                .map(|c| (c.play_music.duck_ratio, c.play_music.fade_ms))
                .unwrap_or((0.15, DEFAULT_DUCK_RELEASE_FADE_MS))
        } else {
            (1.0, DEFAULT_DUCK_RELEASE_FADE_MS)
        };

        EngineSideEffects {
            auto_duck: Some(AutoDuckSignal {
                active: should_duck,
                ratio,
                fade_ms,
            }),
            deck_commands: Vec::new(),
        }
    }
}

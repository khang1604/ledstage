use std::sync::{Arc, Mutex};

use eventlink_rs::{
    AppRole, AudioDeckAction, AuthPolicy, EventLinkMessage, EventLinkPeer, EventLinkPeerConfig,
    LedCueAction, LedCueSummary, LedTriggerMode, PeerMode, QuickTriggerKind as ElTriggerKind,
    QuickTriggerSummary, StageColor as ElStageColor, DEFAULT_EVENTLINK_HOST,
    DEFAULT_EVENTLINK_PORT, MAX_SNAPSHOT_ITEMS,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::engine::state::{EngineSideEffects, EngineStateSnapshot};
use crate::engine::SharedEngine;
use crate::show::model::{PlayMusicAction, QuickTriggerKind, StageColor};

fn default_host() -> String {
    DEFAULT_EVENTLINK_HOST.to_string()
}

fn default_port() -> u16 {
    DEFAULT_EVENTLINK_PORT
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventLinkSettings {
    #[serde(default = "default_host")]
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default)]
    pub pin: String,
    #[serde(default)]
    pub lan_enabled: bool,
}

impl Default for EventLinkSettings {
    fn default() -> Self {
        Self {
            host: default_host(),
            port: default_port(),
            pin: String::new(),
            lan_enabled: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventLinkStatusDto {
    pub mode: String,
    pub host: String,
    pub port: u16,
    pub lan_enabled: bool,
}

pub struct EventLinkHubBridge {
    settings: EventLinkSettings,
    peer: Option<EventLinkPeer>,
}

impl Default for EventLinkHubBridge {
    fn default() -> Self {
        Self::new()
    }
}

impl EventLinkHubBridge {
    pub fn new() -> Self {
        Self {
            settings: EventLinkSettings::default(),
            peer: None,
        }
    }

    pub fn status(&self) -> EventLinkStatusDto {
        let mode_str = match self.peer.as_ref().map(EventLinkPeer::mode) {
            Some(PeerMode::Hub) => "hub",
            Some(PeerMode::Client) => "client",
            _ => "disconnected",
        };
        EventLinkStatusDto {
            mode: mode_str.to_string(),
            host: self.settings.host.clone(),
            port: self.settings.port,
            lan_enabled: self.settings.lan_enabled,
        }
    }

    pub fn send_message(&self, message: &EventLinkMessage) -> Result<(), String> {
        let Some(ref peer) = self.peer else {
            return Err("Chưa khởi tạo kết nối EventLink".to_string());
        };
        peer.send(message)
            .map_err(|e| format!("Lỗi gửi gói tin EventLink: {e}"))
    }

    pub fn dispatch_engine_effects(
        &self,
        snapshot: &EngineStateSnapshot,
        effects: &EngineSideEffects,
    ) {
        let Some(ref peer) = self.peer else {
            return;
        };
        if let Some(ref duck) = effects.auto_duck {
            let _ = peer.send(&EventLinkMessage::AudioDuckCommand {
                active: duck.active,
                ratio: f64::from(duck.ratio).clamp(0.0, 1.0),
                fade_ms: duck.fade_ms,
            });
        }
        for deck in &effects.deck_commands {
            if deck.slot_id >= 1 {
                let action = map_deck_action(deck.action);
                let _ = peer.send(&EventLinkMessage::AudioDeckCommand {
                    action,
                    slot_id: deck.slot_id,
                    fade_ms: Some(deck.fade_ms),
                });
            }
        }
        let _ = peer.send(&build_ledstage_snapshot_message(snapshot));
    }

    pub fn reconfigure(
        bridge_arc: &Arc<Mutex<Self>>,
        settings: EventLinkSettings,
        app: AppHandle,
        engine: SharedEngine,
    ) -> EventLinkStatusDto {
        let mut cfg =
            EventLinkPeerConfig::new("ledstage-native", "LEDStage Studio", AppRole::LedStage);
        cfg.capabilities = vec![
            "led.cues".to_string(),
            "led.triggers".to_string(),
            "led.overlay".to_string(),
        ];
        cfg.connect_host = if settings.host.trim().is_empty() {
            default_host()
        } else {
            settings.host.trim().to_string()
        };
        cfg.port = if settings.port == 0 {
            default_port()
        } else {
            settings.port
        };
        cfg.bind_host = if settings.lan_enabled {
            "0.0.0.0".to_string()
        } else {
            DEFAULT_EVENTLINK_HOST.to_string()
        };
        let clean_pin = (!settings.pin.trim().is_empty()).then(|| settings.pin.trim().to_string());
        cfg.client_pin = clean_pin.clone();
        cfg.auth_policy = AuthPolicy {
            allow_lan: settings.lan_enabled,
            lan_pin: clean_pin,
            ..AuthPolicy::default()
        };

        let bridge_for_task = Arc::clone(bridge_arc);
        let settings_clone = settings.clone();
        tauri::async_runtime::spawn(async move {
            let new_peer = EventLinkPeer::spawn(cfg);
            let mut rx = new_peer.subscribe();
            {
                let mut guard = bridge_for_task.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(ref old) = guard.peer {
                    old.shutdown();
                }
                guard.settings = settings_clone;
                guard.peer = Some(new_peer);
            }

            while let Ok(inbound_msg) = rx.recv().await {
                let _ = app.emit("eventlink://message", &inbound_msg);
                apply_inbound_command(&inbound_msg, &engine, &bridge_for_task);
            }
        });

        EventLinkStatusDto {
            mode: "connecting".to_string(),
            host: settings.host,
            port: settings.port,
            lan_enabled: settings.lan_enabled,
        }
    }
}

fn apply_inbound_command(
    msg: &EventLinkMessage,
    engine: &SharedEngine,
    bridge: &Arc<Mutex<EventLinkHubBridge>>,
) {
    let outcome = {
        let mut eng = engine.lock().unwrap_or_else(|e| e.into_inner());
        match msg {
            EventLinkMessage::LedCueCommand { action, cue_id } => match action {
                LedCueAction::Go => eng.trigger_go().ok(),
                LedCueAction::Jump => cue_id
                    .as_deref()
                    .and_then(|id| eng.jump_to_cue(id).ok()),
            },
            EventLinkMessage::LedTriggerCommand { trigger_id, mode } => {
                let mode_str = match mode {
                    LedTriggerMode::Activate => "activate",
                    LedTriggerMode::Deactivate => "deactivate",
                    LedTriggerMode::Toggle => "toggle",
                };
                eng.set_quick_trigger(trigger_id, mode_str).ok()
            }
            EventLinkMessage::LedBlackoutCommand { active } => Some(eng.set_blackout(*active)),
            _ => None,
        }
    };

    if let Some((snap, effects)) = outcome {
        let guard = bridge.lock().unwrap_or_else(|e| e.into_inner());
        guard.dispatch_engine_effects(&snap, &effects);
    }
}

pub fn build_ledstage_snapshot_message(snap: &EngineStateSnapshot) -> EventLinkMessage {
    let cues: Vec<LedCueSummary> = snap
        .project
        .cues
        .iter()
        .take(MAX_SNAPSHOT_ITEMS)
        .enumerate()
        .map(|(index, c)| {
            let dur_ms = c.out_point_ms.unwrap_or(0);
            LedCueSummary {
                id: c.id.clone(),
                index,
                title: c.title.clone(),
                kind: c.source.kind_slug().to_string(),
                color: map_color(c.color),
                has_audio: c.emits_live_audio(),
                duration_seconds: (dur_ms as f64) / 1000.0,
            }
        })
        .collect();

    let triggers: Vec<QuickTriggerSummary> = snap
        .project
        .quick_triggers
        .iter()
        .take(MAX_SNAPSHOT_ITEMS)
        .map(|t| QuickTriggerSummary {
            id: t.id.clone(),
            label: t.label.clone(),
            kind: map_trigger_kind(t.kind),
            active: t.active,
            color: map_color(t.color),
        })
        .collect();

    EventLinkMessage::LedStageSnapshot {
        show_name: snap.show_name.clone(),
        output_active: snap.output_active,
        live_cue_id: snap.live_cue_id.clone(),
        next_cue_id: snap.next_cue_id.clone(),
        live_cue_title: (!snap.live_cue_title.is_empty()).then(|| snap.live_cue_title.clone()),
        remaining_seconds: f64::from(snap.remaining_seconds),
        is_blackout: snap.is_blackout,
        is_logo_active: snap.is_logo_active,
        overlay_visible: snap.overlay_visible,
        cues,
        triggers,
    }
}

fn map_color(c: StageColor) -> ElStageColor {
    match c {
        StageColor::Slate => ElStageColor::Slate,
        StageColor::Blue => ElStageColor::Blue,
        StageColor::Emerald => ElStageColor::Emerald,
        StageColor::Amber => ElStageColor::Amber,
        StageColor::Rose => ElStageColor::Rose,
        StageColor::Purple => ElStageColor::Purple,
        StageColor::Cyan => ElStageColor::Cyan,
        StageColor::Orange => ElStageColor::Orange,
    }
}

fn map_trigger_kind(k: QuickTriggerKind) -> ElTriggerKind {
    match k {
        QuickTriggerKind::Blackout => ElTriggerKind::Blackout,
        QuickTriggerKind::Logo => ElTriggerKind::Logo,
        QuickTriggerKind::Loop => ElTriggerKind::Loop,
        QuickTriggerKind::Freeze => ElTriggerKind::Freeze,
        QuickTriggerKind::Custom => ElTriggerKind::Custom,
    }
}

pub fn map_deck_action(action: PlayMusicAction) -> AudioDeckAction {
    match action {
        PlayMusicAction::Play => AudioDeckAction::Play,
        PlayMusicAction::Pause => AudioDeckAction::Pause,
        PlayMusicAction::Stop => AudioDeckAction::Stop,
        PlayMusicAction::Toggle => AudioDeckAction::Toggle,
        PlayMusicAction::Restart => AudioDeckAction::Restart,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_all_paired_audio_actions_including_restart_and_pause() {
        assert_eq!(map_deck_action(PlayMusicAction::Restart), AudioDeckAction::Restart);
        assert_eq!(map_deck_action(PlayMusicAction::Pause), AudioDeckAction::Pause);
        assert_eq!(map_deck_action(PlayMusicAction::Play), AudioDeckAction::Play);
        assert_eq!(map_deck_action(PlayMusicAction::Stop), AudioDeckAction::Stop);
        assert_eq!(map_deck_action(PlayMusicAction::Toggle), AudioDeckAction::Toggle);
    }
}

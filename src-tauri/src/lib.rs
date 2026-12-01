pub mod commands_io;
pub mod engine;
pub mod envelope;
pub mod media;
pub mod remote;
pub mod show;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use eventlink_rs::EventLinkMessage;
use tauri::{AppHandle, Manager, State};

use crate::commands_io::{
    pick_or_resolve_bundle_dir, pick_or_resolve_open_path, pick_or_resolve_save_path,
    read_bounded_show_file, write_show_file,
};
use crate::engine::compositor::CompositorThreadHandle;
use crate::engine::output_window::{ensure_native_led_window, list_monitors_info, MonitorInfo};
use crate::engine::state::EngineStateSnapshot;
use crate::engine::{RuntimeEngine, SharedEngine};
use crate::envelope::JSendResponse;
use crate::media::audio::{list_audio_output_devices, AudioDeviceInfo};
use crate::remote::{EventLinkHubBridge, EventLinkSettings, EventLinkStatusDto};
use crate::show::model::{OutputConfig, OverlaySpec, ShowProject};
use crate::show::packer::{pack_show_to_directory, PackShowSummary};

pub struct AppManagedState {
    pub engine: SharedEngine,
    pub eventlink: Arc<Mutex<EventLinkHubBridge>>,
}

#[tauri::command]
pub fn get_engine_state(state: State<'_, AppManagedState>) -> JSendResponse<EngineStateSnapshot> {
    let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
    JSendResponse::ok(eng.state.snapshot())
}

#[tauri::command]
pub fn load_show_file(
    state: State<'_, AppManagedState>,
    path: Option<String>,
) -> JSendResponse<Option<ShowProject>> {
    let Some(chosen) = pick_or_resolve_open_path(path) else {
        return JSendResponse::ok(None);
    };
    match read_bounded_show_file(&chosen) {
        Ok(project) => {
            let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
            eng.show_base_dir = chosen.parent().map(|p| p.to_path_buf());
            if let Err(err) = eng.state.replace_project(project.clone()) {
                return JSendResponse::err("VALIDATION_ERROR", err);
            }
            eng.prewarm_slot_b();
            JSendResponse::ok_with_message(Some(project), "Đã nạp kịch bản thành công")
        }
        Err(err) => JSendResponse::err("LOAD_SHOW_ERROR", err),
    }
}

#[tauri::command]
pub fn save_show_file(
    state: State<'_, AppManagedState>,
    project: Option<ShowProject>,
    path: Option<String>,
) -> JSendResponse<Option<String>> {
    let to_save = match project {
        Some(p) => p,
        None => {
            let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
            eng.state.project().clone()
        }
    };
    let Some(dest) = pick_or_resolve_save_path(path, "show.ledstage.json") else {
        return JSendResponse::ok(None);
    };
    match write_show_file(&dest, &to_save) {
        Ok(saved_path) => {
            let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
            eng.show_base_dir = dest.parent().map(|p| p.to_path_buf());
            let _ = eng.state.replace_project(to_save);
            JSendResponse::ok_with_message(Some(saved_path), "Đã lưu kịch bản Show")
        }
        Err(err) => JSendResponse::err("SAVE_SHOW_ERROR", err),
    }
}

#[tauri::command]
pub fn pack_show_bundle(
    state: State<'_, AppManagedState>,
    project: Option<ShowProject>,
    bundle_dir: Option<String>,
) -> JSendResponse<Option<PackShowSummary>> {
    let Some(target_dir) = pick_or_resolve_bundle_dir(bundle_dir) else {
        return JSendResponse::ok(None);
    };
    let (source_project, base_dir) = {
        let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        let proj = project.unwrap_or_else(|| eng.state.project().clone());
        (proj, eng.show_base_dir.clone())
    };
    match pack_show_to_directory(&source_project, &target_dir, base_dir.as_deref()) {
        Ok((packed_project, summary)) => {
            let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
            eng.show_base_dir = Some(target_dir);
            let _ = eng.state.replace_project(packed_project);
            eng.prewarm_slot_b();
            JSendResponse::ok_with_message(Some(summary), "Đã đóng gói Show an toàn vào ./media/")
        }
        Err(err) => JSendResponse::err("PACK_SHOW_ERROR", err),
    }
}

#[tauri::command]
pub fn update_show_project(
    state: State<'_, AppManagedState>,
    project: ShowProject,
) -> JSendResponse<EngineStateSnapshot> {
    let snap = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        if let Err(err) = eng.state.replace_project(project) {
            return JSendResponse::err("INVALID_SHOW_PROJECT", err);
        }
        eng.prewarm_slot_b();
        eng.state.snapshot()
    };
    let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
    bridge.dispatch_engine_effects(&snap, &Default::default());
    JSendResponse::ok(snap)
}

#[tauri::command]
pub fn trigger_cue_go(state: State<'_, AppManagedState>) -> JSendResponse<EngineStateSnapshot> {
    let res = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.trigger_go()
    };
    match res {
        Ok((snap, effects)) => {
            let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
            bridge.dispatch_engine_effects(&snap, &effects);
            JSendResponse::ok(snap)
        }
        Err(err) => JSendResponse::err("CUE_GO_ERROR", err),
    }
}

#[tauri::command]
pub fn select_next_cue(
    state: State<'_, AppManagedState>,
    cue_id: String,
) -> JSendResponse<EngineStateSnapshot> {
    let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
    match eng.select_next(&cue_id) {
        Ok(snap) => JSendResponse::ok(snap),
        Err(err) => JSendResponse::err("SELECT_NEXT_ERROR", err),
    }
}

#[tauri::command]
pub fn jump_to_cue(
    state: State<'_, AppManagedState>,
    cue_id: String,
) -> JSendResponse<EngineStateSnapshot> {
    let res = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.jump_to_cue(&cue_id)
    };
    match res {
        Ok((snap, effects)) => {
            let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
            bridge.dispatch_engine_effects(&snap, &effects);
            JSendResponse::ok(snap)
        }
        Err(err) => JSendResponse::err("JUMP_CUE_ERROR", err),
    }
}

#[tauri::command]
pub fn set_quick_trigger(
    state: State<'_, AppManagedState>,
    trigger_id: String,
    mode: Option<String>,
) -> JSendResponse<EngineStateSnapshot> {
    let mode_ref = mode.as_deref().unwrap_or("toggle");
    let res = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.set_quick_trigger(&trigger_id, mode_ref)
    };
    match res {
        Ok((snap, effects)) => {
            let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
            bridge.dispatch_engine_effects(&snap, &effects);
            JSendResponse::ok(snap)
        }
        Err(err) => JSendResponse::err("QUICK_TRIGGER_ERROR", err),
    }
}

#[tauri::command]
pub fn set_blackout(
    state: State<'_, AppManagedState>,
    active: bool,
) -> JSendResponse<EngineStateSnapshot> {
    let (snap, effects) = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.set_blackout(active)
    };
    let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
    bridge.dispatch_engine_effects(&snap, &effects);
    JSendResponse::ok(snap)
}

#[tauri::command]
pub fn set_freeze(
    state: State<'_, AppManagedState>,
    frozen: bool,
) -> JSendResponse<EngineStateSnapshot> {
    let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
    JSendResponse::ok(eng.set_freeze(frozen))
}

#[tauri::command]
pub fn set_live_playback(
    state: State<'_, AppManagedState>,
    playing: bool,
) -> JSendResponse<EngineStateSnapshot> {
    let (snap, effects) = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.set_live_playback(playing)
    };
    let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
    bridge.dispatch_engine_effects(&snap, &effects);
    JSendResponse::ok(snap)
}

#[tauri::command]
pub fn restart_live_cue(
    state: State<'_, AppManagedState>,
) -> JSendResponse<EngineStateSnapshot> {
    let (snap, effects) = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.restart_live_cue()
    };
    let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
    bridge.dispatch_engine_effects(&snap, &effects);
    JSendResponse::ok(snap)
}

#[tauri::command]
pub fn update_live_overlay(
    state: State<'_, AppManagedState>,
    overlay: OverlaySpec,
) -> JSendResponse<EngineStateSnapshot> {
    let snap = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.update_live_overlay(overlay)
    };
    let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
    bridge.dispatch_engine_effects(&snap, &Default::default());
    JSendResponse::ok(snap)
}

#[tauri::command]
pub fn configure_led_output(
    app: AppHandle,
    state: State<'_, AppManagedState>,
    config: OutputConfig,
) -> JSendResponse<OutputConfig> {
    match ensure_native_led_window(&app, &config) {
        Ok(Some((window, width, height))) => {
            let comp_res = CompositorThreadHandle::spawn(window, width, height);
            let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
            eng.set_output_config(config.clone());
            match comp_res {
                Ok(handle) => {
                    eng.attach_compositor(Some(handle), width, height);
                    JSendResponse::ok_with_message(config, "Đã bật màn hình LED thuần GPU")
                }
                Err(err) => JSendResponse::err("GPU_SURFACE_ERROR", err),
            }
        }
        Ok(None) => {
            let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
            eng.set_output_config(config.clone());
            eng.attach_compositor(None, 1920, 1080);
            JSendResponse::ok_with_message(config, "Đã tắt đầu ra màn hình LED")
        }
        Err(err) => JSendResponse::err("LED_WINDOW_ERROR", err),
    }
}

#[tauri::command]
pub fn list_monitors(app: AppHandle) -> JSendResponse<Vec<MonitorInfo>> {
    match list_monitors_info(&app) {
        Ok(list) => JSendResponse::ok(list),
        Err(err) => JSendResponse::err("LIST_MONITORS_ERROR", err),
    }
}

#[tauri::command]
pub fn list_audio_devices() -> JSendResponse<Vec<AudioDeviceInfo>> {
    JSendResponse::ok(list_audio_output_devices())
}

#[tauri::command]
pub fn set_audio_output(
    state: State<'_, AppManagedState>,
    device_id: Option<String>,
    master_volume: Option<f32>,
    master_muted: Option<bool>,
) -> JSendResponse<Option<String>> {
    let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
    let current_vol = master_volume.unwrap_or_else(|| eng.state.project().master_volume);
    let current_mute = master_muted.unwrap_or_else(|| eng.state.project().master_muted);
    eng.audio.set_master_volume(current_vol, current_mute);

    match eng.audio.select_output_device(device_id) {
        Ok(selected) => JSendResponse::ok(selected),
        Err(err) => JSendResponse::err("AUDIO_DEVICE_ERROR", err),
    }
}

#[tauri::command]
pub fn configure_eventlink(
    app: AppHandle,
    state: State<'_, AppManagedState>,
    config: EventLinkSettings,
) -> JSendResponse<EventLinkStatusDto> {
    let status = EventLinkHubBridge::reconfigure(
        &state.eventlink,
        config,
        app,
        Arc::clone(&state.engine),
    );
    JSendResponse::ok(status)
}

#[tauri::command]
pub fn send_eventlink_command(
    state: State<'_, AppManagedState>,
    message: EventLinkMessage,
) -> JSendResponse<bool> {
    let bridge = state.eventlink.lock().unwrap_or_else(|e| e.into_inner());
    match bridge.send_message(&message) {
        Ok(()) => JSendResponse::ok(true),
        Err(err) => JSendResponse::err("EVENTLINK_SEND_ERROR", err),
    }
}

pub fn run() {
    let shared_engine: SharedEngine = Arc::new(Mutex::new(RuntimeEngine::new(ShowProject::default())));
    let shared_eventlink = Arc::new(Mutex::new(EventLinkHubBridge::new()));

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(AppManagedState {
            engine: Arc::clone(&shared_engine),
            eventlink: Arc::clone(&shared_eventlink),
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            let _ = EventLinkHubBridge::reconfigure(
                &shared_eventlink,
                EventLinkSettings::default(),
                handle,
                Arc::clone(&shared_engine),
            );

            let tick_app = app.handle().clone();
            let tick_engine = Arc::clone(&shared_engine);
            let tick_bridge = Arc::clone(&shared_eventlink);
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_millis(33));
                loop {
                    interval.tick().await;
                    let maybe_fx = {
                        let mut eng = tick_engine.lock().unwrap_or_else(|e| e.into_inner());
                        let fx = eng.state.tick(33);
                        if eng.compositor.is_some() || eng.state.snapshot().is_playing {
                            eng.pump_compositor_frame_with_app(Some(&tick_app));
                        }
                        (fx.auto_duck.is_some() || !fx.deck_commands.is_empty())
                            .then(|| (eng.state.snapshot(), fx))
                    };
                    if let Some((snap, fx)) = maybe_fx {
                        let b = tick_bridge.lock().unwrap_or_else(|e| e.into_inner());
                        b.dispatch_engine_effects(&snap, &fx);
                    }
                }
            });
            let _ = app.get_webview_window("main");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_engine_state,
            load_show_file,
            save_show_file,
            pack_show_bundle,
            update_show_project,
            trigger_cue_go,
            select_next_cue,
            jump_to_cue,
            set_quick_trigger,
            set_blackout,
            set_freeze,
            set_live_playback,
            restart_live_cue,
            update_live_overlay,
            configure_led_output,
            list_monitors,
            list_audio_devices,
            set_audio_output,
            configure_eventlink,
            send_eventlink_command,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LEDStage application");
}

use std::f32::consts::FRAC_PI_2;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use ringbuf::{Consumer, HeapConsumer, HeapProducer, HeapRb, Producer};
use serde::{Deserialize, Serialize};

const RING_CAPACITY_SAMPLES: usize = 48_000 * 2 * 2; // ~2 seconds stereo @ 48kHz

#[derive(Debug)]
pub struct AtomicF32 {
    bits: AtomicU32,
}

impl AtomicF32 {
    pub fn new(value: f32) -> Self {
        Self {
            bits: AtomicU32::new(value.to_bits()),
        }
    }

    pub fn load(&self) -> f32 {
        f32::from_bits(self.bits.load(Ordering::Acquire))
    }

    pub fn store(&self, value: f32) {
        self.bits.store(value.to_bits(), Ordering::Release);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum FadeCurve {
    Linear,
    #[default]
    EqualPower,
}

pub fn compute_crossfade_gains(progress: f32, curve: FadeCurve) -> (f32, f32) {
    let t = progress.clamp(0.0, 1.0);
    match curve {
        FadeCurve::Linear => (1.0 - t, t),
        FadeCurve::EqualPower => {
            let angle = t * FRAC_PI_2;
            (angle.cos(), angle.sin())
        }
    }
}

#[derive(Debug)]
pub struct SharedAudioControls {
    pub master_volume: AtomicF32,
    pub master_muted: AtomicBool,
    pub slot_a_volume: AtomicF32,
    pub slot_b_volume: AtomicF32,
    pub crossfade_progress: AtomicF32,
    pub equal_power_curve: AtomicBool,
}

impl Default for SharedAudioControls {
    fn default() -> Self {
        Self {
            master_volume: AtomicF32::new(1.0),
            master_muted: AtomicBool::new(false),
            slot_a_volume: AtomicF32::new(1.0),
            slot_b_volume: AtomicF32::new(0.0),
            crossfade_progress: AtomicF32::new(0.0),
            equal_power_curve: AtomicBool::new(true),
        }
    }
}

pub struct DualSlotProducers {
    pub slot_a: HeapProducer<f32>,
    pub slot_b: HeapProducer<f32>,
}

pub struct DualSlotMixer {
    slot_a: HeapConsumer<f32>,
    slot_b: HeapConsumer<f32>,
    controls: Arc<SharedAudioControls>,
}

impl DualSlotMixer {
    pub fn create_pair(controls: Arc<SharedAudioControls>) -> (DualSlotProducers, Self) {
        let (prod_a, cons_a) = HeapRb::<f32>::new(RING_CAPACITY_SAMPLES).split();
        let (prod_b, cons_b) = HeapRb::<f32>::new(RING_CAPACITY_SAMPLES).split();
        (
            DualSlotProducers {
                slot_a: prod_a,
                slot_b: prod_b,
            },
            Self {
                slot_a: cons_a,
                slot_b: cons_b,
                controls,
            },
        )
    }

    pub fn mix_interleaved(&mut self, output: &mut [f32]) {
        if self.controls.master_muted.load(Ordering::Acquire) {
            for sample in output.iter_mut() {
                *sample = 0.0;
            }
            let drain_len = output.len();
            self.discard_samples(drain_len);
            return;
        }

        let master = self.controls.master_volume.load().clamp(0.0, 1.0);
        let vol_a = self.controls.slot_a_volume.load().clamp(0.0, 1.0);
        let vol_b = self.controls.slot_b_volume.load().clamp(0.0, 1.0);
        let progress = self.controls.crossfade_progress.load();
        let curve = if self.controls.equal_power_curve.load(Ordering::Relaxed) {
            FadeCurve::EqualPower
        } else {
            FadeCurve::Linear
        };
        let (fade_a, fade_b) = compute_crossfade_gains(progress, curve);

        for out_sample in output.iter_mut() {
            let a = self.slot_a.pop().unwrap_or(0.0) * vol_a * fade_a;
            let b = self.slot_b.pop().unwrap_or(0.0) * vol_b * fade_b;
            *out_sample = ((a + b) * master).clamp(-1.0, 1.0);
        }
    }

    fn discard_samples(&mut self, count: usize) {
        for _ in 0..count {
            let _ = self.slot_a.pop();
            let _ = self.slot_b.pop();
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

pub fn list_audio_output_devices() -> Vec<AudioDeviceInfo> {
    let host = cpal::default_host();
    let default_name = host
        .default_output_device()
        .and_then(|d| d.name().ok());

    let mut devices = Vec::new();
    if let Ok(iter) = host.output_devices() {
        for dev in iter.take(64) {
            if let Ok(name) = dev.name() {
                let is_default = default_name.as_deref() == Some(name.as_str());
                devices.push(AudioDeviceInfo {
                    id: name.clone(),
                    name,
                    is_default,
                });
            }
        }
    }
    devices
}

pub struct AudioOutputManager {
    controls: Arc<SharedAudioControls>,
    selected_device_id: Option<String>,
    active_stream: Option<cpal::Stream>,
    producers: DualSlotProducers,
}

// Safety: `cpal::Stream` is owned and mutated exclusively under `Mutex<AudioOutputManager>`
// on the controller thread and dropped cleanly on device switch or shutdown.
unsafe impl Send for AudioOutputManager {}

impl AudioOutputManager {
    pub fn new() -> Self {
        let controls = Arc::new(SharedAudioControls::default());
        let (producers, _unused_mixer) = DualSlotMixer::create_pair(Arc::clone(&controls));
        Self {
            controls,
            selected_device_id: None,
            active_stream: None,
            producers,
        }
    }

    pub fn controls(&self) -> &Arc<SharedAudioControls> {
        &self.controls
    }

    pub fn selected_device_id(&self) -> Option<&str> {
        self.selected_device_id.as_deref()
    }

    pub fn set_master_volume(&self, volume: f32, muted: bool) {
        self.controls.master_volume.store(volume.clamp(0.0, 1.0));
        self.controls.master_muted.store(muted, Ordering::Release);
    }

    pub fn select_output_device(&mut self, device_id: Option<String>) -> Result<Option<String>, String> {
        self.active_stream = None;
        let host = cpal::default_host();
        let target_device = match device_id.as_deref() {
            Some(wanted) if !wanted.trim().is_empty() && wanted != "default" => {
                let mut matched = None;
                if let Ok(iter) = host.output_devices() {
                    for dev in iter {
                        if dev.name().ok().as_deref() == Some(wanted) {
                            matched = Some(dev);
                            break;
                        }
                    }
                }
                matched.ok_or_else(|| format!("Không tìm thấy thiết bị âm thanh '{wanted}'"))?
            }
            _ => match host.default_output_device() {
                Some(dev) => dev,
                None => {
                    self.selected_device_id = None;
                    return Ok(None);
                }
            },
        };

        let resolved_name = target_device.name().unwrap_or_else(|_| "Default Output".to_string());
        let config: cpal::StreamConfig = target_device
            .default_output_config()
            .map_err(|e| format!("Không đọc được cấu hình âm thanh: {e}"))?
            .into();

        let (producers, mut mixer) = DualSlotMixer::create_pair(Arc::clone(&self.controls));
        let stream = target_device
            .build_output_stream(
                &config,
                move |data: &mut [f32], _: &cpal::OutputCallbackInfo| {
                    mixer.mix_interleaved(data);
                },
                |_err| {},
                None,
            )
            .map_err(|e| format!("Không thể mở luồng âm thanh ra: {e}"))?;

        stream
            .play()
            .map_err(|e| format!("Không thể khởi chạy luồng âm thanh: {e}"))?;

        self.producers = producers;
        self.active_stream = Some(stream);
        self.selected_device_id = Some(resolved_name.clone());
        Ok(Some(resolved_name))
    }
}

impl Default for AudioOutputManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_linear_and_equal_power_crossfade_gains_accurately() {
        let (la0, lb0) = compute_crossfade_gains(0.0, FadeCurve::Linear);
        assert!((la0 - 1.0).abs() < 1e-6 && lb0.abs() < 1e-6);

        let (la5, lb5) = compute_crossfade_gains(0.5, FadeCurve::Linear);
        assert!((la5 - 0.5).abs() < 1e-6 && (lb5 - 0.5).abs() < 1e-6);

        let (ea5, eb5) = compute_crossfade_gains(0.5, FadeCurve::EqualPower);
        let power_sum = ea5 * ea5 + eb5 * eb5;
        assert!((power_sum - 1.0).abs() < 1e-5);
        assert!((ea5 - 0.70710677).abs() < 1e-5);
    }

    #[test]
    fn mixes_dual_slot_ringbuffers_with_master_volume_and_mute() {
        let controls = Arc::new(SharedAudioControls::default());
        controls.slot_a_volume.store(1.0);
        controls.slot_b_volume.store(1.0);
        controls.crossfade_progress.store(0.5);
        controls.equal_power_curve.store(false, Ordering::Release);
        controls.master_volume.store(0.8);

        let (mut producers, mut mixer) = DualSlotMixer::create_pair(Arc::clone(&controls));
        producers.slot_a.push_slice(&[0.5, 0.5]);
        producers.slot_b.push_slice(&[0.5, 0.5]);

        let mut out = [0.0_f32; 2];
        mixer.mix_interleaved(&mut out);
        // Linear 0.5 -> (0.5 * 0.5 + 0.5 * 0.5) * 0.8 = 0.4
        assert!((out[0] - 0.4).abs() < 1e-5);

        controls.master_muted.store(true, Ordering::Release);
        producers.slot_a.push_slice(&[1.0, 1.0]);
        mixer.mix_interleaved(&mut out);
        assert_eq!(out, [0.0, 0.0]);
    }
}

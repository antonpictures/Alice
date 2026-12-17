//! `ol-tts` — Chatterbox-Turbo voice cloning (Resemble AI, MIT weights) as a
//! napi addon, wrapping the `chatterbox-rs` Rust pipeline over ONNX Runtime.
//!
//! The agent's clone worker (`services/agent/src/voice/clone-worker.ts`) calls
//! this on a worker thread, so a multi-second synthesis never blocks the agent's
//! event loop. When the addon is not built, the worker falls back to the
//! TypeScript loader in `chatterbox.ts` (same graphs, same manifest).
//!
//! Model files live under the app's data dir in the bake-off's pinned layout
//! (`<dir>/tokenizer.json`, `<dir>/onnx/*.onnx{,_data}`) at the mix measured in
//! `tools/voice-regress`: q4 language model + q4 embedder, int8 (quantized)
//! speech encoder, fp32 conditional decoder.

use chatterbox_rs::{
    conditional_decoder, config, language_model, model::Variant, speech_encoder, token_embedder,
    ChatterboxTurbo, GenerateOptions, LoadOptions, VoiceConditioning,
};
use napi::bindgen_prelude::Buffer;
use napi_derive::napi;
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::Mutex,
    time::SystemTime,
};

type Engine = ChatterboxTurbo<f32, f32, f32, f32>;
type VoiceKey = (PathBuf, u64, Option<SystemTime>);

fn err(reason: impl ToString) -> napi::Error {
    napi::Error::from_reason(reason.to_string())
}

/// 25 speech tokens per second of audio; a text gets 3 s plus 1 s per 8
/// characters before a runaway render is cut (the bake-off's budget).
fn token_budget(text: &str) -> u32 {
    let est = 25.0 * (3.0 + text.chars().count() as f32 / 8.0);
    (est.round() as u32).clamp(50, 1000)
}

fn f32_bytes(samples: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(samples.len() * 4);
    for s in samples {
        bytes.extend_from_slice(&s.to_le_bytes());
    }
    bytes
}

#[napi]
pub struct Chatterbox {
    model_dir: String,
    engine: Mutex<Option<Engine>>,
    load_error: Mutex<Option<String>>,
    voices: Mutex<HashMap<VoiceKey, VoiceConditioning>>,
}

#[napi]
impl Chatterbox {
    #[napi(constructor)]
    pub fn new(model_dir: String) -> Self {
        Self {
            model_dir,
            engine: Mutex::new(None),
            load_error: Mutex::new(None),
            voices: Mutex::new(HashMap::new()),
        }
    }

    #[napi(getter)]
    pub fn sample_rate(&self) -> u32 {
        24_000
    }

    /// Speak `text` in the voice of the reference WAV at `ref_wav_path`.
    /// Returns little-endian Float32 PCM at 24 kHz, as raw bytes.
    #[napi]
    pub fn synthesize(&self, text: String, ref_wav_path: String) -> napi::Result<Buffer> {
        let mut guard = self.engine.lock().unwrap();
        if guard.is_none() {
            if let Some(e) = self.load_error.lock().unwrap().as_ref() {
                return Err(err(e.clone()));
            }
            match self.load() {
                Ok(m) => *guard = Some(m),
                Err(e) => {
                    *self.load_error.lock().unwrap() = Some(e.to_string());
                    return Err(err(e));
                }
            }
        }
        let model = guard.as_mut().expect("engine loaded above");
        let key = voice_key(&ref_wav_path);
        let voice = {
            let mut cache = self.voices.lock().unwrap();
            match cache.get(&key) {
                Some(v) => v.clone(),
                None => {
                    let bytes = fs::read(&ref_wav_path)
                        .map_err(|e| err(format!("reference voice: {e}")))?;
                    let v = model
                        .prepare_voice(bytes)
                        .map_err(|e| err(format!("encoding reference voice: {e}")))?;
                    cache.insert(key, v.clone());
                    v
                }
            }
        };
        let mut options = GenerateOptions::default();
        options.max_new_tokens = token_budget(&text).try_into().unwrap();
        let samples = model
            .generate_with_voice(&text, &voice, options)
            .map_err(|e| err(format!("synthesis: {e}")))?;
        Ok(f32_bytes(&samples).into())
    }

    fn load(&self) -> Result<Engine, String> {
        let dir = PathBuf::from(&self.model_dir);
        *config::ONNX_DIR.write().unwrap() = dir.join("onnx");
        *config::TOKENIZER_PATH.write().unwrap() = dir.join("tokenizer.json");
        let mut options = LoadOptions::default();
        options.speech_encoder = speech_encoder::Metadata {
            variant: Variant::<f32>::INT8,
        };
        options.token_embedder = token_embedder::Metadata {
            variant: Variant::<f32>::Q4,
        };
        options.language_model = language_model::Metadata {
            variant: Variant::<f32>::Q4,
        };
        options.conditional_decoder = conditional_decoder::Metadata {
            variant: Variant::<f32>::FP32,
        };
        ChatterboxTurbo::load_with_options(options).map_err(|e| e.to_string())
    }
}

fn voice_key(path: &str) -> VoiceKey {
    let p = PathBuf::from(path);
    match fs::metadata(&p) {
        Ok(m) => (p, m.len(), m.modified().ok()),
        Err(_) => (p, 0, None),
    }
}

#[cfg(test)]
mod tests {
    use super::token_budget;

    #[test]
    fn budget_grows_with_text_and_is_capped() {
        assert_eq!(token_budget(""), 75);
        assert!(token_budget(&"word ".repeat(100)) > token_budget("Hello."));
        assert_eq!(token_budget(&"word ".repeat(10_000)), 1000);
    }
}

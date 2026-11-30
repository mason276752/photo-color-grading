//! The JavaScript face of [`grade_core`]: JSON text in, JSON text and pixel bytes out. The page
//! runs it in a Web Worker (`web/worker.js`).

use grade_core::Host;
use serde_json::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console, js_name = error)]
    fn console_error(s: &str);
}

/// Log panics to the console before the module aborts (the web build has `panic = "abort"`).
#[wasm_bindgen(start)]
pub fn start() {
    std::panic::set_hook(Box::new(|info| console_error(&format!("grade-wasm panicked: {info}"))));
}

fn parse(json: &str) -> Result<Value, JsError> {
    if json.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(json).map_err(|e| JsError::new(&format!("bad JSON: {e}")))
}

/// Controls, white balance modes, profiles and mask views, as JSON (see [`grade_core::catalog`]).
#[wasm_bindgen]
pub fn catalog() -> String {
    grade_core::catalog().to_string()
}

/// One rendered view.
#[wasm_bindgen]
pub struct Frame {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
    map: String,
}

#[wasm_bindgen]
impl Frame {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.width
    }
    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.height
    }
    /// How the render's pixels map onto the photo (JSON, see `grade_core::upstream::View::map`).
    #[wasm_bindgen(getter)]
    pub fn map(&self) -> String {
        self.map.clone()
    }
    /// The RGBA bytes (moved out: a second call returns nothing).
    #[wasm_bindgen(js_name = takePixels)]
    pub fn take_pixels(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.pixels)
    }
}

/// An exported file.
#[wasm_bindgen]
pub struct Exported {
    bytes: Vec<u8>,
    file_name: String,
    mime: String,
}

#[wasm_bindgen]
impl Exported {
    #[wasm_bindgen(js_name = takeBytes)]
    pub fn take_bytes(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.bytes)
    }
    #[wasm_bindgen(getter, js_name = fileName)]
    pub fn file_name(&self) -> String {
        self.file_name.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn mime(&self) -> String {
        self.mime.clone()
    }
}

/// A LightCraft session holding the open photo.
#[wasm_bindgen(js_name = Editor)]
pub struct WasmEditor(Host, Vec<(String, Vec<u8>)>);

impl Default for WasmEditor {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen(js_class = Editor)]
impl WasmEditor {
    #[wasm_bindgen(constructor)]
    pub fn new() -> WasmEditor {
        WasmEditor(Host::new(), Vec::new())
    }

    /// Hand over one stored library file (as `takeChanges` gave it out) before `openLibrary`.
    pub fn stage(&mut self, name: &str, container: Vec<u8>) {
        self.1.push((name.to_string(), container));
    }

    /// Open the library from the staged files (a new one when none): returns its photo count. On an
    /// error the editor keeps working in memory and stores nothing.
    #[wasm_bindgen(js_name = openLibrary)]
    pub fn open_library(&mut self) -> Result<u32, JsError> {
        let (host, opened) = Host::with_library(&std::mem::take(&mut self.1));
        self.0 = host;
        opened.map(|n| n as u32).map_err(|e| JsError::new(&e))
    }

    /// The library files that changed, compressed, as one bundle: per file a u16 name length, the
    /// name, a u8 (1 = removed), a u32 length and the container (all little-endian).
    #[wasm_bindgen(js_name = takeChanges)]
    pub fn take_changes(&mut self) -> Result<Vec<u8>, JsError> {
        let mut out = Vec::new();
        for c in self.0.take_changes().map_err(|e| JsError::new(&e))? {
            out.extend_from_slice(&(c.name.len() as u16).to_le_bytes());
            out.extend_from_slice(c.name.as_bytes());
            let bytes = c.container.unwrap_or_default();
            out.push(u8::from(bytes.is_empty()));
            out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
            out.extend_from_slice(&bytes);
        }
        Ok(out)
    }

    /// `{stored, photos, bytes, compressed}` (JSON).
    pub fn storage(&self) -> String {
        self.0.storage().to_string()
    }

    /// Open a photo from its file's bytes; returns the state (JSON).
    pub fn open(&mut self, name: &str, bytes: Vec<u8>) -> Result<String, JsError> {
        self.0.open(name, bytes).map(|v| v.to_string()).map_err(|e| JsError::new(&e))
    }

    /// Add a photo to the filmstrip without showing it; returns its id.
    pub fn add(&mut self, name: &str, bytes: Vec<u8>) -> Result<f64, JsError> {
        self.0.add(name, bytes).map(|id| id as f64).map_err(|e| JsError::new(&e))
    }

    /// Run one LightCraft command (`develop.set`, `mask.add`…); returns its result (JSON).
    pub fn run(&mut self, id: &str, params: &str) -> Result<String, JsError> {
        self.0.run(id, &parse(params)?).map(|v| v.to_string()).map_err(|e| JsError::new(&e))
    }

    /// Run `[{id, params}]` in order; returns `[{ok} | {error}]` (JSON).
    pub fn batch(&mut self, commands: &str) -> Result<String, JsError> {
        Ok(self.0.run_batch(&parse(commands)?).to_string())
    }

    /// The open photo's state (JSON, see [`Host::state`]).
    pub fn state(&mut self) -> String {
        self.0.state().to_string()
    }

    /// Render the open photo: `{w, h, draft?, before?, applyCrop?, overlay?}` (JSON).
    pub fn render(&mut self, request: &str) -> Result<Frame, JsError> {
        let v = self.0.render(&parse(request)?).map_err(|e| JsError::new(&e))?;
        Ok(Frame { width: v.width as u32, height: v.height as u32, pixels: v.pixels, map: v.map.to_string() })
    }

    /// Export the open photo with LightCraft's export options (JSON).
    pub fn export(&mut self, options: &str) -> Result<Exported, JsError> {
        let e = self.0.export(&parse(options)?).map_err(|e| JsError::new(&e))?;
        Ok(Exported { bytes: e.bytes, file_name: e.file_name, mime: e.mime.to_string() })
    }
}

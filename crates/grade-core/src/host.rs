//! The photo being edited, in a LightCraft session whose library keeps every photo opened before.

use std::sync::Arc;

use serde_json::{Value, json};

use crate::storage::{Change, Files};
use crate::upstream::{self, Originals, StageCacheHandle, View};

/// Command namespaces the page may run: the editing ones. Library management, files, export
/// paths and the app itself stay out of reach (the page has its own way to open and export).
const ALLOWED: &[&str] = &[
    "develop.", "mask.", "spot.", "redeye.", "crop.", "curve.", "pointColor.", "geometry.", "history.", "version.", "beforeAfter.", "edit.undo",
    "edit.redo", "photo.rotateLeft", "photo.rotateRight", "photo.flipHorizontal", "photo.flipVertical", "photo.inspect",
];

/// Where the library lives.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Keep {
    /// Only for this visit (no storage, or the stored library couldn't be read: it is left alone).
    Memory,
    /// Persisted: [`Host::take_changes`] hands out what to store.
    Stored,
}

pub struct Host {
    session: lightcraft_engine::Session,
    originals: Originals,
    files: Files,
    keep: Keep,
    photo: Option<lightcraft_engine::catalog::PhotoId>,
    camera: String,
    stages: StageCacheHandle,
    before_stages: StageCacheHandle,
}

impl Default for Host {
    fn default() -> Self {
        Self::new()
    }
}

impl Host {
    /// A host whose library lasts as long as it does.
    pub fn new() -> Host {
        let originals = Originals::default();
        Host {
            session: upstream::new_session(&originals),
            originals,
            files: Files::default(),
            keep: Keep::Memory,
            photo: None,
            camera: String::new(),
            stages: Arc::default(),
            before_stages: Arc::default(),
        }
    }

    /// A host on the library stored earlier (`persisted`: the containers [`Host::take_changes`]
    /// handed out; none for a new library). When they can't be read, the host keeps its library in
    /// memory only and stores nothing, so what is stored is never overwritten; the error says why.
    pub fn with_library(persisted: &[(String, Vec<u8>)]) -> (Host, Result<usize, String>) {
        let mut h = Host::new();
        let opened = Files::load(persisted).and_then(|files| {
            let n = upstream::open_library(&mut h.session, &files)?;
            Ok((files, n))
        });
        match opened {
            Ok((files, n)) => {
                h.files = files;
                h.keep = Keep::Stored;
                (h, Ok(n))
            }
            Err(e) => (Host::new(), Err(e)),
        }
    }

    /// Open a photo from its file's bytes. A file opened before (the same content) comes back as it
    /// was left: edit, history, versions.
    pub fn open(&mut self, name: &str, bytes: Vec<u8>) -> Result<Value, String> {
        let hash = upstream::content_hash(&bytes);
        let known = upstream::photo_with_content(&self.session, &hash);
        let clean: String = name.chars().filter(|c| !matches!(c, '/' | '\\')).collect();
        let path = match &known {
            Some((_, path)) => path.clone(),
            None => format!("web/{hash}/{}", if clean.is_empty() { "photo" } else { &clean }),
        };
        // only the photo being edited is held in memory
        if let Ok(mut m) = self.originals.lock() {
            m.clear();
            m.insert(path.clone(), Arc::new(bytes));
        }
        let id = match known {
            Some((id, _)) => {
                upstream::focus(&mut self.session, id)?;
                id
            }
            None => upstream::import(&mut self.session, &path)?,
        };
        self.photo = Some(id);
        self.camera = upstream::camera_of(&mut self.session);
        self.stages = Arc::default();
        self.before_stages = Arc::default();
        Ok(self.state())
    }

    fn photo(&self) -> Result<lightcraft_engine::catalog::PhotoId, String> {
        self.photo.ok_or_else(|| "no photo is open".to_string())
    }

    /// Run one engine command (`develop.set`, `mask.add`, `edit.undo`…) with JSON parameters.
    pub fn run(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        self.photo()?;
        if !ALLOWED.iter().any(|p| if p.ends_with('.') { id.starts_with(p) } else { id == *p }) {
            return Err(format!("`{id}` isn't available here"));
        }
        let params = if params.is_null() { json!({}) } else { params.clone() };
        upstream::execute(&mut self.session, id, &params)
    }

    /// Run `[{id, params}]` in order: one `{ok: value}` or `{error: text}` per command (a failed
    /// command doesn't stop the ones after it, as separate calls wouldn't).
    pub fn run_batch(&mut self, commands: &Value) -> Value {
        let list = commands.as_array().cloned().unwrap_or_default();
        let out: Vec<Value> = list
            .iter()
            .map(|c| {
                let id = c.get("id").and_then(Value::as_str).unwrap_or("");
                match self.run(id, c.get("params").unwrap_or(&Value::Null)) {
                    Ok(v) => json!({"ok": v}),
                    Err(e) => json!({"error": e}),
                }
            })
            .collect();
        Value::from(out)
    }

    /// Everything the page shows about the open photo: `photo` (facts), `settings` (LightCraft's
    /// develop settings JSON), `values` (every control as its slider shows it), `tools` (selected
    /// mask / spot, undo and redo) and `history` (`history.list`: labels, cursor, versions).
    pub fn state(&mut self) -> Value {
        let Some(id) = self.photo else { return json!({"photo": null}) };
        let history = upstream::execute(&mut self.session, "history.list", &json!({})).unwrap_or(Value::Null);
        json!({
            "photo": upstream::photo_facts(&self.session, id, &self.camera),
            "settings": upstream::settings_json(&self.session, id),
            "values": upstream::control_values(&self.session, id),
            "tools": upstream::tool_state(&self.session),
            "history": history,
            "parametricCurve": upstream::parametric_curve(&self.session, id),
        })
    }

    /// Render the open photo: `{w, h, draft?, before?, applyCrop?, overlay?}`.
    pub fn render(&mut self, req: &Value) -> Result<View, String> {
        let id = self.photo()?;
        let req = upstream::ViewRequest::from_json(req);
        let stages = if req.before { self.before_stages.clone() } else { self.stages.clone() };
        upstream::render_view(&mut self.session, id, &req, &stages)
    }

    /// Export the open photo with LightCraft's export options (JSON).
    pub fn export(&mut self, options: &Value) -> Result<upstream::Encoded, String> {
        let id = self.photo()?;
        upstream::export(&mut self.session, id, options)
    }

    /// The library files that changed since the last call, losslessly compressed, to store; none
    /// while the library isn't stored.
    pub fn take_changes(&mut self) -> Result<Vec<Change>, String> {
        if self.keep != Keep::Stored {
            return Ok(Vec::new());
        }
        self.files.take_changes().map_err(|e| e.to_string())
    }

    /// `{stored, photos, bytes, compressed}`: whether the library is kept, how many photos it
    /// holds, and its size as LightCraft writes it and as it is stored.
    pub fn storage(&self) -> Value {
        let (bytes, compressed) = self.files.sizes();
        json!({"stored": self.keep == Keep::Stored, "photos": upstream::photo_count(&self.session), "bytes": bytes, "compressed": compressed})
    }
}

//! The photo being edited, in a LightCraft session whose library keeps every photo opened before.

use std::sync::Arc;

use serde_json::{Value, json};

use crate::storage::{Change, Files};
use crate::upstream::{self, Originals, StageCacheHandle, View};

/// Command namespaces the page may run: the editing ones. Library management, files, export
/// paths and the app itself stay out of reach (the page has its own way to open and export).
const ALLOWED: &[&str] = &[
    "develop.",
    "mask.",
    "spot.",
    "redeye.",
    "crop.",
    "curve.",
    "pointColor.",
    "geometry.",
    "history.",
    "version.",
    "beforeAfter.",
    "edit.undo",
    "edit.redo",
    "photo.rotateLeft",
    "photo.rotateRight",
    "photo.flipHorizontal",
    "photo.flipVertical",
    "photo.inspect",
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
    /// The photos opened this visit (their files are in memory), in the order they were opened.
    visit: Vec<lightcraft_engine::catalog::PhotoId>,
    camera: String,
    stages: StageCacheHandle,
    before_stages: StageCacheHandle,
    /// The view of the photo with a hovered profile (its own cache, so the edit's isn't thrown away)
    hover_stages: StageCacheHandle,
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
            visit: Vec::new(),
            camera: String::new(),
            stages: Arc::default(),
            before_stages: Arc::default(),
            hover_stages: Arc::default(),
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

    /// Open a photo from its file's bytes and show it. A file opened before (the same content)
    /// comes back as it was left: edit, history, versions.
    pub fn open(&mut self, name: &str, bytes: Vec<u8>) -> Result<Value, String> {
        let id = self.add(name, bytes)?;
        self.show(id)?;
        Ok(self.state())
    }

    /// Add a photo to this visit's photos (the filmstrip) without showing it; returns its id.
    pub fn add(&mut self, name: &str, bytes: Vec<u8>) -> Result<u64, String> {
        let hash = upstream::content_hash(&bytes);
        let known = upstream::photo_with_content(&self.session, &hash);
        let clean: String = name.chars().filter(|c| !matches!(c, '/' | '\\')).collect();
        let path = match &known {
            Some((_, path)) => path.clone(),
            None => format!("web/{hash}/{}", if clean.is_empty() { "photo" } else { &clean }),
        };
        if let Ok(mut m) = self.originals.lock() {
            m.insert(path.clone(), Arc::new(bytes));
        }
        let id = match known {
            Some((id, _)) => id,
            None => match upstream::import(&mut self.session, &path) {
                Ok(id) => id,
                Err(e) => {
                    if let Ok(mut m) = self.originals.lock() {
                        m.remove(&path);
                    }
                    return Err(e);
                }
            },
        };
        if !self.visit.contains(&id) {
            self.visit.push(id);
        }
        // (the import selected the new photo: the one shown stays shown)
        if let Some(shown) = self.photo.filter(|p| *p != id) {
            upstream::select(&mut self.session, &[shown.0], Some(shown.0), "replace")?;
        }
        Ok(id.0)
    }

    /// Show photo `id` of this visit (selecting it alone).
    fn show(&mut self, id: u64) -> Result<(), String> {
        let id = upstream::photo_id(id);
        if !self.visit.contains(&id) {
            return Err("that photo isn't open".into());
        }
        upstream::focus(&mut self.session, id)?;
        self.photo = Some(id);
        self.camera = upstream::camera_of(&mut self.session);
        self.stages = Arc::default();
        self.before_stages = Arc::default();
        self.hover_stages = Arc::default();
        Ok(())
    }

    /// The filmstrip's selection: `ids` (`mode`: replace | add | toggle | range) with `active` the
    /// photo shown; showing another photo gives it its own undo.
    fn select(&mut self, params: &Value) -> Result<Value, String> {
        let ids: Vec<u64> = params["ids"].as_array().map(|a| a.iter().filter_map(Value::as_u64).collect()).unwrap_or_default();
        if ids.iter().any(|i| !self.visit.contains(&upstream::photo_id(*i))) {
            return Err("that photo isn't open".into());
        }
        let mode = params["mode"].as_str().unwrap_or("replace");
        let active = params["active"].as_u64();
        let before = self.photo;
        if let Some(a) = active
            && Some(upstream::photo_id(a)) != before
        {
            self.show(a)?;
        }
        upstream::select(&mut self.session, &ids, active.or(before.map(|p| p.0)), mode)?;
        // a selection without the shown photo leaves nothing shown: show the first selected
        let (shown, selected) = upstream::selection(&self.session);
        if shown.is_none()
            && let Some(first) = selected.first()
        {
            self.show(first.0)?;
            upstream::select(&mut self.session, &selected.iter().map(|i| i.0).collect::<Vec<_>>(), Some(first.0), "replace")?;
        }
        Ok(Value::Null)
    }

    fn photo(&self) -> Result<lightcraft_engine::catalog::PhotoId, String> {
        self.photo.ok_or_else(|| "no photo is open".to_string())
    }

    /// Run one engine command (`develop.set`, `mask.add`, `edit.undo`…) with JSON parameters.
    pub fn run(&mut self, id: &str, params: &Value) -> Result<Value, String> {
        match id {
            "host.show" => return self.show(params["id"].as_u64().ok_or("host.show: missing id")?).map(|_| Value::Null),
            "host.select" => return self.select(params),
            _ => {}
        }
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
            "film": self.visit.iter().map(|p| upstream::film_cell(&self.session, *p)).collect::<Vec<_>>(),
        })
    }

    /// Render the open photo: `{w, h, draft?, before?, applyCrop?, overlay?, profile?}` (`profile`:
    /// with that profile instead of its own, for the profile browser's hover), a filmstrip thumbnail:
    /// `{thumb: id, edge}`, or the open photo with a profile, small: `{variant: profile, edge}`.
    pub fn render(&mut self, req: &Value) -> Result<View, String> {
        if let Some(profile) = req.get("variant").and_then(Value::as_str) {
            let edge = req.get("edge").and_then(Value::as_u64).unwrap_or(256) as usize;
            let id = self.photo()?;
            return upstream::profile_thumbnail(&mut self.session, id, profile, edge);
        }
        if let Some(t) = req.get("thumb").and_then(Value::as_u64) {
            let edge = req.get("edge").and_then(Value::as_u64).unwrap_or(256) as usize;
            if !self.visit.contains(&upstream::photo_id(t)) {
                return Err("that photo isn't open".into());
            }
            return upstream::thumbnail(&mut self.session, upstream::photo_id(t), edge);
        }
        let id = self.photo()?;
        let req = upstream::ViewRequest::from_json(req);
        let stages = if req.before {
            self.before_stages.clone()
        } else if req.profile.is_some() {
            self.hover_stages.clone()
        } else {
            self.stages.clone()
        };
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

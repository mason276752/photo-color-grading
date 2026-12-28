//! The one module that calls LightCraft.
//!
//! Everything else in this project (the rest of this crate, the wasm wrapper, the web page) talks
//! to the functions here. When LightCraft changes an API, this file is the only one that has to
//! follow. To keep that rare it leans on LightCraft's most stable surfaces:
//!
//! - **the engine's commands** (`Session::execute(id, json)`): every edit the desktop app makes,
//!   from `develop.set` to `mask.brushStroke`, `spot.add`, `crop.drag` or `history.restore`, is a
//!   command with a stable id and JSON parameters. They are LightCraft's automation interface
//!   (the control channel and the MCP server use them), documented in its `docs/control-protocol.md`
//!   and `docs/mcp.md`. The page sends them through unchanged, so the tools behave exactly as in
//!   LightCraft and new parameters need no change here;
//! - **the control registry** (`lightcraft_develop::controls`): slider ids, ranges, defaults and
//!   track colours, from which the page builds its sliders;
//! - **the develop settings as JSON**: the format LightCraft stores in catalogs and sidecars;
//! - a few session entry points: rendering a photo's view, the render frame's coordinate mapping
//!   (for drawing tools over the photo) and exporting to bytes.
//!
//! A few rules live only in LightCraft's egui UI. They are mirrored here or in the page, and each
//! names the upstream file it follows; `scripts/upstream-watch.txt` lists those files and the
//! update workflow reports when one of them changes.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use lightcraft_engine::Session;
use lightcraft_engine::catalog::PhotoId;
use lightcraft_engine::develop::controls;
use lightcraft_engine::pipeline::geometry::Frame;
use lightcraft_engine::pipeline::{MaskView, Overlay, StageCache};
use serde_json::{Map, Value, json};

use crate::storage::Files;

/// Photo bytes by the path the session knows them under.
pub type Originals = Arc<Mutex<HashMap<String, Arc<Vec<u8>>>>>;

/// A view's intermediate render results, kept between renders.
pub type StageCacheHandle = Arc<StageCache>;

/// The upstream version this build was made against (every LightCraft crate shares it).
pub fn lightcraft_version() -> &'static str {
    lightcraft_engine::catalog::APP_VERSION
}

fn bytes_of(originals: &Originals, path: &str) -> Result<Arc<Vec<u8>>, String> {
    originals.lock().ok().and_then(|m| m.get(path).cloned()).ok_or_else(|| format!("{path}: the photo isn't open"))
}

/// An in-memory session whose files are read from `originals` (no file system: the browser has
/// none). Mirrors `Originals::install` in `apps/lightcraft-web/src/store.rs`.
pub fn new_session(originals: &Originals) -> Session {
    let mut s = Session::new();
    let o = originals.clone();
    s.media.file_loader = Some(Arc::new(move |path: &str, max_edge: usize, with: lightcraft_engine::media::RawDecode<'_>| {
        let bytes = bytes_of(&o, path)?;
        // (Remove Hot Pixels runs in the browser too, since upstream's timer is `web_time`: #4017;
        // the rest of what the decode is asked for passes through, as in upstream's web store)
        lightcraft_engine::files::load_bytes_decoded(&bytes, max_edge, lightcraft_engine::media::RawDecode { dcp: None, ..with })
    }));
    let o = originals.clone();
    s.media.file_probe = Some(Arc::new(move |path: &str| lightcraft_engine::files::probe_bytes(path, &bytes_of(&o, path)?)));
    // the file's bytes for whatever reads them whole (All Metadata)
    let o = originals.clone();
    s.media.file_bytes = Some(Arc::new(move |path: &str| bytes_of(&o, path).map(|b| b.as_ref().clone())));
    let o = originals.clone();
    s.media.preview_loader =
        Some(Arc::new(move |path: &str, max_edge: usize| lightcraft_engine::files::embedded_preview_srgb(&bytes_of(&o, path).ok()?, max_edge)));
    // previews are large (≤ 2560 px, f32): keep few in a 32-bit address space (as the web app does)
    s.media.preview_capacity = 2;
    s
}

// ---------------------------------------------------------------------------------------------
// The library: photos, their history and versions, kept in the browser

/// LightCraft's library store over [`Files`] (as the web build's `FilesStore` in
/// `apps/lightcraft-web/src/files.rs`): the journal's files in memory, persisted by the page.
struct BrowserStore(Files);

impl lightcraft_engine::catalog::store::Store for BrowserStore {
    fn read(&mut self, name: &str) -> std::io::Result<Option<Vec<u8>>> {
        self.0.read(name)
    }
    fn write_atomic(&mut self, name: &str, data: &[u8]) -> std::io::Result<()> {
        self.0.write(name, data)
    }
    fn append(&mut self, name: &str, data: &[u8]) -> std::io::Result<()> {
        self.0.append(name, data)
    }
    fn truncate(&mut self, name: &str, len: u64) -> std::io::Result<()> {
        self.0.truncate(name, len)
    }
    fn remove(&mut self, name: &str) -> std::io::Result<()> {
        self.0.remove(name)
    }
    /// The browser always runs the newest build, and its storage is small.
    fn keeps_replaced_formats(&self) -> bool {
        false
    }
    fn describe(&self) -> String {
        "browser storage".into()
    }
}

/// Open the library kept in `files` (a new one when they are empty): every photo opened before,
/// with its edit, history and versions. Returns how many photos it holds.
pub fn open_library(s: &mut Session, files: &Files) -> Result<usize, String> {
    let stores = lightcraft_engine::library::LibraryStores {
        dir: "browser:library".into(),
        catalog: Box::new(BrowserStore(files.clone())),
        files: Box::new(BrowserStore(files.clone())),
        on_disk: false,
    };
    s.open_library_in(stores, false).map_err(|e| e.to_string())?;
    Ok(s.catalog.len())
}

/// The content hash LightCraft gives a file at import (`probe_bytes`): the same file opened again
/// is the same photo.
pub fn content_hash(bytes: &[u8]) -> String {
    lightcraft_preview::hash_bytes(bytes).to_string()
}

/// The photo already in the library for content `hash`, and the path its file is known by.
pub fn photo_with_content(s: &Session, hash: &str) -> Option<(PhotoId, String)> {
    s.catalog.photos().find_map(|p| match &p.source {
        lightcraft_engine::catalog::Source::File { path } if p.content_hash.as_deref() == Some(hash) => Some((p.id, path.clone())),
        _ => None,
    })
}

/// Make `id` the photo being edited: selected, the decoded pictures of the others let go, and an
/// undo stack of its own (its history steps stay; Undo never reaches into another photo).
pub fn focus(s: &mut Session, id: PhotoId) -> Result<(), String> {
    execute(s, "library.select", &json!({"ids": [id.0]}))?;
    let others: Vec<PhotoId> = s.catalog.photos().map(|p| p.id).filter(|p| *p != id).collect();
    for other in others {
        s.media.forget(other);
    }
    s.undo.clear();
    s.redo.clear();
    Ok(())
}

/// Select `ids` (`mode`: replace | add | toggle | range) with `active` as the photo shown.
pub fn select(s: &mut Session, ids: &[u64], active: Option<u64>, mode: &str) -> Result<(), String> {
    let mut p = json!({"ids": ids, "mode": mode});
    if let Some(a) = active {
        p["active"] = json!(a);
    }
    execute(s, "library.select", &p).map(|_| ())
}

/// The photo shown and the selected photos (what Paste applies to).
pub fn selection(s: &Session) -> (Option<PhotoId>, Vec<PhotoId>) {
    (s.selection.active, s.selection.ids.clone())
}

/// A filmstrip cell: `{id, name, edited}`.
pub fn film_cell(s: &Session, id: PhotoId) -> Value {
    match s.catalog.photo(id) {
        Some(p) => json!({"id": id.0, "name": p.file_name, "edited": !p.history.is_empty()}),
        None => Value::Null,
    }
}

/// Where photo `id`'s file is (the key of its bytes in the originals).
pub fn file_path(s: &Session, id: PhotoId) -> Option<String> {
    match &s.catalog.photo(id)?.source {
        lightcraft_engine::catalog::Source::File { path } => Some(path.clone()),
        _ => None,
    }
}

pub fn photo_id(n: u64) -> PhotoId {
    PhotoId(n)
}

/// A thumbnail of photo `id`, `edge` pixels on its long side (`Session::thumb_job`).
pub fn thumbnail(s: &mut Session, id: PhotoId, edge: usize) -> Result<View, String> {
    let job = s.thumb_job(id, edge.clamp(32, 1024)).ok_or("no such photo")?;
    let result = job.run();
    s.accept(&result);
    let img = result.rendered?.image;
    Ok(View { width: img.width, height: img.height, pixels: img.data.into_flattened(), map: json!({}) })
}

/// The groups Copy Settings offers, as `[{id, label, copy}]` (`copy`: in the default copy, which
/// leaves out crop, masks and Remove spots).
pub fn settings_groups_json() -> Vec<Value> {
    use lightcraft_engine::develop::SettingsGroup;
    let default = SettingsGroup::default_copy();
    SettingsGroup::ALL.iter().map(|g| json!({"id": g, "label": g.label(), "copy": default.contains(g)})).collect()
}

/// How many photos the library holds.
pub fn photo_count(s: &Session) -> usize {
    s.catalog.len()
}

/// Run an engine command.
pub fn execute(s: &mut Session, id: &str, params: &Value) -> Result<Value, String> {
    s.execute(id, params).map_err(|e| e.to_string())
}

/// Photo ▸ Convert Negative (`photo.convertNegative` in LightCraft's `menus/run.rs`): every
/// selected frame that isn't converted, shown and measured yet is converted and measured on its
/// own scan, in one undo step; the ones that are ready are left as they are. Returns
/// `develop.negative`'s answer (`notMeasured` when a scan has no tonal range), or `{}` when every
/// frame was ready.
pub fn convert_negative(s: &mut Session) -> Result<Value, String> {
    let ready = |s: &Session, id: PhotoId| {
        s.develop_of(id).is_some_and(|d| d.negative.enabled && d.section_enabled("negative") && d.negative.measured.is_some())
    };
    let todo: Vec<u64> = s.selected().into_iter().filter(|id| !ready(s, *id)).map(|id| id.0).collect();
    if todo.is_empty() {
        return Ok(json!({}));
    }
    execute(s, "develop.negative", &json!({"photos": todo}))
}

/// Import the file at `path` (already in the originals) and make it the active photo.
pub fn import(s: &mut Session, path: &str) -> Result<PhotoId, String> {
    let report = execute(s, "library.import", &json!({"paths": [path]}))?;
    let id = s
        .catalog
        .photos()
        .find(|p| matches!(&p.source, lightcraft_engine::catalog::Source::File { path: q } if q == path))
        .map(|p| p.id)
        .ok_or_else(|| {
            let why = report.get("failed").or_else(|| report.get("errors")).map(Value::to_string).unwrap_or_default();
            format!("this file couldn't be opened {why}").trim().to_string()
        })?;
    // the import itself is not an edit: Undo must never take the photo away again
    focus(s, id)?;
    Ok(id)
}

// ---------------------------------------------------------------------------------------------
// State the page shows

/// The camera a photo was taken with, as `photo.inspect` reports it (read once when it opens).
pub fn camera_of(s: &mut Session) -> String {
    execute(s, "photo.inspect", &json!({})).ok().and_then(|v| v["meta"]["camera"].as_str().map(str::to_string)).unwrap_or_default()
}

/// The photo's embedded lens corrections, however the catalog holds them (a value in older
/// LightCraft, a box since 0.22: `Borrow` reads both).
fn embedded_lens(p: &lightcraft_engine::catalog::Photo) -> Option<&lightcraft_engine::develop::EmbeddedLens> {
    p.embedded_lens.as_ref().map(std::borrow::Borrow::borrow)
}

/// Facts about photo `id`: size, name, camera, and how its white balance is edited.
pub fn photo_facts(s: &Session, id: PhotoId, camera: &str) -> Value {
    let Some(p) = s.catalog.photo(id) else { return Value::Null };
    let info = s.source_info(id);
    json!({
        "id": id.0,
        "name": p.file_name,
        "camera": camera,
        "width": p.width,
        "height": p.height,
        "raw": p.develops_raw(),
        // Kelvin sliders for raws edited in Kelvin, a relative −100…100 scale for everything else
        // (crates/ui-egui/src/panels/edit.rs: `raw` in `show`)
        "kelvin": p.develops_raw() && !p.relative_wb(),
        "lens": p.embedded_lens.is_some(),
        "localTone": info.local_tone.is_some(),
        // on an older rendering process: Photo ▸ Update to Current Process applies
        // (`develop.updateProcess`, docs/process-versions.md)
        "processOutdated": s.develop_of(id).is_some_and(|d| d.process.is_outdated()),
    })
}

/// Every control's value as its slider shows it, indexed controls (`pointColor.0.hueShift`,
/// `redEye.1.darken`) included. White balance follows `show` in
/// `crates/ui-egui/src/panels/edit.rs`: a Kelvin raw shows the white in effect, a relative photo
/// as shot reads 6500 K / 0.
pub fn control_values(s: &Session, id: PhotoId) -> Map<String, Value> {
    let mut out = Map::new();
    let (Some(p), Some(d)) = (s.catalog.photo(id), s.develop_of(id)) else { return out };
    for c in controls::CONTROLS {
        if let Some(v) = controls::get(&d, c.id) {
            out.insert(c.id.into(), v.into());
        }
    }
    for (cid, _) in controls::indexed_instances(&d) {
        if let Some(v) = controls::get(&d, &cid) {
            out.insert(cid, v.into());
        }
    }
    let (temp, tint) = if p.develops_raw() && !p.relative_wb() {
        lightcraft_engine::pipeline::local::effective_wb(&s.source_info(id), &d)
    } else if d.wb.mode == lightcraft_engine::develop::WbMode::AsShot && p.relative_wb() {
        (6500.0, 0.0)
    } else {
        (d.wb.temp, d.wb.tint)
    };
    out.insert("wb.temp".into(), temp.into());
    out.insert("wb.tint".into(), tint.into());
    out
}

/// The photo's develop settings as JSON (masks, spots, red eyes and crop included).
pub fn settings_json(s: &Session, id: PhotoId) -> Value {
    s.develop_of(id).map(|d| d.to_json()).unwrap_or(Value::Null)
}

/// The parametric tone curve as the renderer builds it from the region sliders: 65 output levels
/// at x = i / 64 (the curve editor draws it).
pub fn parametric_curve(s: &Session, id: PhotoId) -> Vec<f64> {
    let Some(d) = s.develop_of(id) else { return Vec::new() };
    let model = lightcraft_engine::pipeline::ParametricCurve::new(&d.curve);
    (0..=64).map(|i| model.at(f64::from(i) / 64.0)).collect()
}

/// What the editing tools have selected, and whether there is something to undo or redo.
pub fn tool_state(s: &Session) -> Value {
    // masks that change the photo (an adjustment, or Point Color samples of their own): their
    // overlay shows only when asked for (`mask_has_settings` in crates/ui-egui/src/panels/detail.rs)
    let with_settings: Vec<u32> = s
        .active()
        .and_then(|id| s.develop_of(id))
        .map(|d| {
            d.masks
                .iter()
                .filter(|m| m.adjust != lightcraft_engine::develop::LocalAdjustments::default() || !m.point_colors.is_empty())
                .map(|m| m.id)
                .collect()
        })
        .unwrap_or_default();
    json!({
        "maskSettings": with_settings,
        "activeMask": s.active_mask,
        "activeSpot": s.active_spot,
        "canUndo": !s.undo.is_empty(),
        "canRedo": !s.redo.is_empty(),
        "clipboard": s.clipboard.is_some(),
        "selected": s.selection.ids.iter().map(|i| i.0).collect::<Vec<_>>(),
    })
}

// ---------------------------------------------------------------------------------------------
// The registry the page builds its sliders from

/// Every numeric control, in panel order: `{id, label, section, min, max, default, step,
/// decimals, track, positions?}`, and the indexed templates (`pointColor.hueShift`, addressed as
/// `pointColor.<i>.hueShift`) under `indexed`. `positions` is present only for a track that isn't
/// linear (the Kelvin temperature): 1001 values, `positions[i]` = the value at track position
/// `i / 1000`.
pub fn controls_json() -> Value {
    let spec = |c: &controls::ControlSpec| {
        let mut v = json!({
            "id": c.id, "label": c.label, "section": c.section, "min": c.min, "max": c.max,
            "default": c.default, "step": c.step, "decimals": c.decimals, "track": c.track,
        });
        let linear = (0..=10).all(|i| {
            let p = f64::from(i) / 10.0;
            (c.value_at(p) - (c.min + p * (c.max - c.min))).abs() <= 1e-9 * (c.max - c.min).abs().max(1.0)
        });
        if !linear {
            v["positions"] = Value::from((0..=1000).map(|i| c.value_at(f64::from(i) / 1000.0)).collect::<Vec<f64>>());
        }
        // what the photo shows while the slider is dragged with Alt held (clipping, greyscale,
        // sharpening detail or mask, a mixer band's range: `Overlay::for_control`)
        if Overlay::for_control(c.id).is_some() {
            v["altPreview"] = Value::from(true);
        }
        v
    };
    json!({
        "controls": controls::CONTROLS.iter().map(spec).collect::<Vec<_>>(),
        "indexed": controls::INDEXED.iter().map(spec).collect::<Vec<_>>(),
    })
}

/// The white balance modes, as `[{id, label}]` (`id` is what `develop.wb` takes).
pub fn wb_modes_json() -> Vec<Value> {
    use lightcraft_engine::develop::WbMode;
    WbMode::ALL.iter().filter(|m| **m != WbMode::Custom).map(|m| json!({"id": m, "label": m.label()})).collect()
}

/// A look to show the photo with, nothing committed: a profile (LightCraft's profile browser) or
/// a preset (its Presets panel), for the hover preview and the browsers' thumbnails.
#[derive(Clone, Debug, PartialEq)]
pub enum Look {
    Profile(String),
    Preset(String),
}

impl Look {
    /// `{profile: id}` or `{preset: id}`.
    pub fn from_json(v: &Value) -> Option<Look> {
        let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
        s("profile").map(Look::Profile).or_else(|| s("preset").map(Look::Preset))
    }
}

/// Photo `id`'s settings with `look`: a profile in place of its own, at 100 % unless it is the
/// applied one (`with_profile_id` in panels/profiles.rs); a preset applied at 100 % as
/// `preset.apply` would (`Session::preset_applied`, as panels/presets.rs previews it).
fn look_settings(s: &mut Session, id: PhotoId, look: &Look) -> Result<lightcraft_engine::develop::DevelopSettings, String> {
    match look {
        Look::Profile(profile) => {
            if lightcraft_engine::presets::profile(profile).is_none() {
                return Err(format!("no profile {profile}"));
            }
            let mut d = (*s.develop_of(id).ok_or("no such photo")?).clone();
            if d.profile.id != *profile {
                d.profile.id.clone_from(profile);
                d.profile.amount = 100.0;
            }
            Ok(d)
        }
        Look::Preset(preset) => {
            let p = s.presets.iter().find(|p| p.id == *preset).ok_or_else(|| format!("no preset {preset}"))?.clone();
            s.preset_applied(id, &p, 1.0).ok_or_else(|| "no such photo".into())
        }
    }
}

/// A thumbnail of photo `id` with `look`, `edge` pixels on its long side: a cell of the profile
/// browser or a row of the Presets panel (`Session::variant_job`, cached under the settings).
pub fn look_thumbnail(s: &mut Session, id: PhotoId, look: &Look, edge: usize) -> Result<View, String> {
    let settings = look_settings(s, id, look)?;
    let job = s.variant_job(id, &settings, edge).ok_or("no such photo")?;
    let result = job.run();
    s.accept(&result);
    let img = result.rendered?.image;
    Ok(View { width: img.width, height: img.height, pixels: img.data.into_flattened(), map: json!({}) })
}

/// The presets (built-in and the library's own), as `[{id, name, group, favorite, builtin}]`, in
/// LightCraft's order.
pub fn presets_json(s: &Session) -> Vec<Value> {
    s.presets.iter().map(|p| json!({"id": p.id, "name": p.name, "group": p.group, "favorite": p.favorite, "builtin": p.builtin})).collect()
}

/// The preset groups that are more than the presets in them: `created`, the user's own groups made
/// by name (listed while empty), and `favorite`, the starred groups (built-in ones included),
/// listed before the others (`preset.createGroup`, `preset.favoriteGroup`).
pub fn preset_groups_json(s: &Session) -> Value {
    json!({"created": s.presets.created_groups(), "favorite": s.presets.favorite_groups()})
}

/// What the Info and Keywords panels show of photo `id` (LightCraft's right/info.rs and
/// keywording.rs): the camera card, rating, colour label, the IPTC fields `photo.setMeta` edits
/// (under its names), the capture time and the keywords.
pub fn photo_meta(s: &Session, id: PhotoId) -> Value {
    let Some(p) = s.catalog.photo(id) else { return Value::Null };
    let m = &p.meta;
    json!({
        "camera": m.camera,
        "lens": m.lens,
        "focal": m.focal_mm,
        "aperture": m.aperture,
        "shutter": m.shutter,
        "iso": m.iso,
        "width": p.width,
        "height": p.height,
        "fileSize": p.file_size,
        "format": p.format,
        "fileName": p.file_name,
        "captured": p.captured,
        "rating": p.rating,
        "label": p.label.map(|l| format!("{l:?}").to_lowercase()),
        "title": m.title,
        "caption": m.caption,
        "altText": m.alt_text,
        "extendedDescription": m.extended_description,
        "copyright": m.copyright,
        "copyrightStatus": m.copyright_status.id(),
        "usageTerms": m.usage_terms,
        "copyrightUrl": m.copyright_url,
        "creator": m.creator,
        "location": m.location,
        "city": m.city,
        "state": m.state,
        "country": m.country,
        "countryCode": m.country_code,
        "gps": m.gps.map(|(la, lo)| [la, lo]),
        // what was shot on a film photo (the Film group of right/info.rs)
        "filmStock": m.film_stock,
        "filmCamera": m.film_camera,
        "filmLens": m.film_lens,
        "keywords": m.keywords,
    })
}

/// The built-in profiles (looks), as `[{id, name, group}]`.
pub fn profiles_json() -> Vec<Value> {
    lightcraft_engine::presets::PROFILES.iter().map(|p| json!({"id": p.id, "name": p.name, "group": p.group})).collect()
}

/// The file picker's accept list: every extension this build of LightCraft imports, in both cases
/// (`import::accept_list`, as LightCraft's own web build uses it).
pub fn accept_list() -> String {
    lightcraft_engine::import::accept_list()
}

/// The mask overlay views, by the names `MaskView::parse` reads.
pub fn mask_views_json() -> Vec<Value> {
    MaskView::ALL.iter().map(|v| Value::from(v.name())).collect()
}

/// Convert Negative's film presets in menu order, `[{name, tone, look}]`: the name
/// `develop.negative` takes, and the preset's own tone profile and colour look (the panel's "From
/// Preset (…)" entries). LightCraft's film model, as `panels/negative.rs` lists it.
pub fn film_presets_json() -> Vec<Value> {
    use lightcraft_engine::pipeline::negative::film::PRESETS;
    PRESETS.iter().map(|p| json!({"name": p.name, "tone": p.tone.name(), "look": p.look.name()})).collect()
}

/// The crop aspect menu's own part (the ratios saved under a name, the built-in ones hidden) as
/// the session holds it: what the desktop and web apps keep in their `ui.json`
/// (`cmd/crop_aspects.rs`); the page keeps it in the browser.
pub fn crop_aspects_json(s: &Session) -> Value {
    serde_json::to_value(&s.crop_aspects).unwrap_or(Value::Null)
}

/// Give the session the crop aspect list kept from an earlier visit (entries that don't read are
/// left out, as LightCraft reads its `ui.json`).
pub fn set_crop_aspects(s: &mut Session, v: &Value) -> Result<(), String> {
    s.crop_aspects = serde_json::from_value(v.clone()).map_err(|e| format!("crop aspects: {e}"))?;
    Ok(())
}

/// Point Color's field for one sample (`panels/edit/point_color_field.rs`), as OkLCh colours
/// `[l, c, h°]` the page paints: `field`, `n` × `n` row by row from the top, the colour the render
/// makes of the sample at a hue shift of −100 … 100 across and a saturation shift of 100 … −100
/// down (its other settings as they are); `strip`, `bands` colours from the bottom up at a
/// luminance shift of −100 … 100; and `sampled` / `shifted`, the sample's colour before and after
/// its shifts. `sample` is the sample as the settings JSON holds it.
pub fn point_color_field(sample: &Value, n: usize, bands: usize) -> Result<Value, String> {
    use lightcraft_engine::develop::PointColor;
    let p: PointColor = serde_json::from_value(sample.clone()).map_err(|e| format!("point colour sample: {e}"))?;
    let shifted = |p: &PointColor| {
        let lch = [p.lum as f32, p.chroma as f32, (p.hue as f32).to_radians()];
        let [l, c, h] = lightcraft_engine::pipeline::colorops::mask_point_input(std::slice::from_ref(p), lch);
        let round = |v: f32| (f64::from(v) * 1e5).round() / 1e5;
        json!([round(l), round(c), round(h.to_degrees())])
    };
    let (n, bands) = (n.clamp(2, 64), bands.clamp(2, 128));
    let last = (n - 1) as f64;
    let mut field = Vec::with_capacity(n * n);
    for row in 0..n {
        for col in 0..n {
            let at = PointColor { hue_shift: col as f64 / last * 200.0 - 100.0, sat_shift: 100.0 - row as f64 / last * 200.0, ..p };
            field.push(shifted(&at));
        }
    }
    let strip: Vec<Value> = (0..bands).map(|i| shifted(&PointColor { lum_shift: (i as f64 + 0.5) / bands as f64 * 200.0 - 100.0, ..p })).collect();
    Ok(json!({"n": n, "field": field, "strip": strip, "sampled": [p.lum, p.chroma, p.hue], "shifted": shifted(&p)}))
}

// ---------------------------------------------------------------------------------------------
// Rendering

/// What to render: `{w, h, draft?, before?, applyCrop?, overlay?}`.
pub struct ViewRequest {
    pub w: usize,
    pub h: usize,
    pub draft: bool,
    pub before: bool,
    pub apply_crop: bool,
    pub overlay: Overlay,
    /// Also sample the lens / perspective warp ([`warp_grid`]), for drawing masks.
    pub warp_grid: bool,
    /// The photo with this look (a profile or a preset), nothing committed: the hover preview of
    /// the profile browser and the Presets panel (LightCraft's `request_hover` in panels/detail.rs).
    pub look: Option<Look>,
    /// Color Grading's Blending previewed at full saturation (Alt held while it is dragged:
    /// `RenderJob::with_saturated_grading`).
    pub saturated_grading: bool,
}

impl ViewRequest {
    pub fn from_json(v: &Value) -> ViewRequest {
        let n = |k: &str, d: usize| v.get(k).and_then(Value::as_u64).map_or(d, |x| x as usize).clamp(1, 8192);
        let b = |k: &str, d: bool| v.get(k).and_then(Value::as_bool).unwrap_or(d);
        ViewRequest {
            w: n("w", 1024),
            h: n("h", 1024),
            draft: b("draft", false),
            before: b("before", false),
            apply_crop: b("applyCrop", true),
            overlay: v.get("overlay").map(overlay_from_json).unwrap_or_default(),
            warp_grid: b("warpGrid", false),
            look: Look::from_json(v),
            saturated_grading: b("saturatedGrading", false),
        }
    }
}

/// An overlay drawn into the render, from the page's JSON:
/// `{kind: "mask", id, view?, color?, opacity?}` | `{kind: "allMasks", …}` | `{kind: "spots", threshold}` |
/// `{kind: "pointColor", index}` | `{kind: "control", id}` (the clipping / detail / mixer band
/// preview a slider shows while Alt is held, `Overlay::for_control`) | `{kind: "clipWarnings",
/// shadows, highlights}`.
pub fn overlay_from_json(v: &Value) -> Overlay {
    let num = |k: &str, d: f64| v.get(k).and_then(Value::as_f64).unwrap_or(d);
    let view = || v.get("view").and_then(Value::as_str).and_then(MaskView::parse).unwrap_or_default();
    let color = || {
        let c: Vec<u8> =
            v.get("color").and_then(Value::as_array).map(|a| a.iter().map(|x| x.as_u64().unwrap_or(0).min(255) as u8).collect()).unwrap_or_default();
        if c.len() == 3 { [c[0], c[1], c[2]] } else { [224, 32, 48] }
    };
    let opacity = || num("opacity", 43.0).clamp(0.0, 100.0).round() as u8;
    match v.get("kind").and_then(Value::as_str).unwrap_or("") {
        "mask" => Overlay::Mask { id: num("id", 0.0).clamp(0.0, f64::from(u16::MAX)) as u16, view: view(), color: color(), opacity: opacity() },
        "allMasks" => Overlay::AllMasks { view: view(), color: color(), opacity: opacity() },
        "spots" => Overlay::Spots(num("threshold", 50.0).clamp(0.0, 100.0) as u8),
        "pointColor" => Overlay::PointColorRange(num("index", 0.0).clamp(0.0, 255.0) as u8),
        "control" => v.get("id").and_then(Value::as_str).and_then(Overlay::for_control).unwrap_or_default(),
        // the histogram's clipping warnings (J, and its two corner buttons, each for its own end)
        "clipWarnings" => Overlay::ClipWarnings {
            shadows: v.get("shadows").and_then(Value::as_bool).unwrap_or(false),
            highlights: v.get("highlights").and_then(Value::as_bool).unwrap_or(false),
        },
        _ => Overlay::None,
    }
}

/// A rendered view: 8-bit sRGB RGBA pixels, and how they map onto the photo.
pub struct View {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u8>,
    /// `outToNorm`: affine `[a, b, c, d, e, f]` (x' = ax + cy + e, y' = bx + dy + f) from a pixel of this render to normalized photo
    /// coordinates (the coordinates crop, spots, red eye, the pickers and masks are given in);
    /// `ow`, `oh`: the oriented photo's size; `crop`: `{quad, angle, rect, flipH, flipV}` (the
    /// crop box's corners in normalized coordinates, for the crop tool); `warp`: whether lens or
    /// perspective corrections move pixels (masks are then on the photo before them); `warpGrid`:
    /// that warp sampled ([`warp_grid`]), when asked for.
    pub map: Value,
}

/// Render photo `id` as `req` asks. `stages` keeps the intermediate results of this view, so a
/// slider drag only redoes what the changed setting feeds.
pub fn render_view(s: &mut Session, id: PhotoId, req: &ViewRequest, stages: &Arc<StageCache>) -> Result<View, String> {
    let job = match &req.look {
        Some(look) if !req.before => {
            let settings = look_settings(s, id, look)?;
            s.preview_job(id, req.w, req.h, req.apply_crop, &settings)
        }
        _ if req.before => s.render_job(id, req.w, req.h, true, req.apply_crop),
        _ => s.loupe_job(id, req.w, req.h, req.apply_crop),
    };
    let mut job = job.ok_or("no such photo")?.with_overlay(req.overlay);
    // (a Color Mixer band's range shows against grey without that band's own edits, as the
    // desktop's loupe and histogram show it while Alt is held: panels/scopes.rs)
    if matches!(req.overlay, Overlay::MixerBand { .. }) {
        job = job.without_overlay_edits(req.overlay);
    }
    if req.saturated_grading && !req.before {
        job = job.with_saturated_grading();
    }
    if req.draft {
        job = job.draft();
    }
    job.stages = Some(stages.clone());
    let settings = job.settings.clone();
    let result = job.run();
    s.accept(&result);
    let out = result.rendered?;
    let p = s.catalog.photo(id).ok_or("no such photo")?;
    let frame = Frame::with_lens(p.width.max(1) as usize, p.height.max(1) as usize, &settings, req.apply_crop, embedded_lens(p));
    let to_norm = frame.out_to_norm(out.image.width, out.image.height);
    // the crop box as the crop tool draws it (crates/ui-egui/src/panels/detail/crop.rs: `frame_crop_quad`)
    let geometry = p.develop.crop.geometry;
    let quad = Frame { crop: geometry, ..frame.clone() }.crop_quad_norm();
    let mut map = json!({
        "outToNorm": to_norm.0,
        "ow": frame.ow,
        "oh": frame.oh,
        "warp": frame.warp.as_ref().is_some_and(|w| w.moves_pixels()),
        "crop": {
            "quad": quad.iter().map(|q| [q.x, q.y]).collect::<Vec<_>>(),
            "angle": geometry.angle,
            "rect": [geometry.rect.x0, geometry.rect.y0, geometry.rect.x1, geometry.rect.y1],
            "flipH": frame.flip_h,
            "flipV": frame.flip_v,
            "aspect": p.develop.crop.aspect,
        },
    });
    if let Some(w) = frame.warp.as_ref().filter(|w| req.warp_grid && w.moves_pixels()) {
        map["warpGrid"] = warp_grid(w, frame.ow, frame.oh);
    }
    let img = out.image;
    let (width, height) = (img.width, img.height);
    let mut pixels = img.data.into_flattened();
    if !req.before && expanded(&settings) {
        clear_outside(&frame, &mut pixels, width, height);
        map["expanded"] = json!(true);
    }
    Ok(View { width, height, pixels, map })
}

/// Whether the canvas reaches past the photo: Expand, which shows the photo smaller in its frame
/// (Transform Scale under 100 %) so the crop can take in room around it.
fn expanded(d: &lightcraft_engine::develop::DevelopSettings) -> bool {
    d.geometry.scale < 100.0 - 1e-6
}

/// Clear (alpha 0) the pixels of a render of `frame` (`w` × `h`, RGBA) that fall outside the
/// photo: the room Expand adds around it is transparent. (LightCraft fills it with its light
/// neutral `BLANK`, which stays underneath for a file without transparency.)
fn clear_outside(frame: &Frame, pixels: &mut [u8], w: usize, h: usize) {
    let Some(warp) = frame.warp.as_ref() else { return };
    let a = frame.out_to_norm(w, h).0;
    let (ow, oh) = (frame.ow, frame.oh);
    for y in 0..h {
        let py = y as f64 + 0.5;
        for x in 0..w {
            let px = x as f64 + 0.5;
            let q = lightcraft_geom::Point::new((a[0] * px + a[2] * py + a[4]) * ow, (a[1] * px + a[3] * py + a[5]) * oh);
            let src = warp.to_source(q, 1);
            if !(src.x >= 0.0 && src.y >= 0.0 && src.x <= ow && src.y <= oh) {
                pixels[(y * w + x) * 4 + 3] = 0;
            }
        }
    }
}

/// Samples per side of [`warp_grid`], and the normalized span they cover (past the photo's edges,
/// where handles and guides can be).
const WARP_GRID: usize = 48;
const WARP_SPAN: (f64, f64) = (-0.5, 1.5);

/// A lens / perspective warp sampled on a grid, so the page can move points between the corrected
/// frame and the photo before the warp, where masks live (`Mask::on_photo`; LightCraft's
/// `CanvasMap::for_mask`): `{n, lo, hi, toSource, fromSource}`, each list `(n + 1)²` `[x, y]`
/// pairs flattened, row by row over `lo..=hi` in both axes; `fromSource` has `null`s where the warp
/// can't be undone. The page interpolates between samples (the warps are smooth). Computed again
/// only when the warp changes.
fn warp_grid(w: &lightcraft_engine::pipeline::optics::Warp, ow: f64, oh: f64) -> Value {
    thread_local! {
        static LAST: std::cell::RefCell<Option<(lightcraft_engine::pipeline::optics::Warp, f64, f64, Value)>> = const { std::cell::RefCell::new(None) };
    }
    if let Some(v) = LAST.with_borrow(|l| l.as_ref().filter(|(lw, lw_ow, lw_oh, _)| lw == w && *lw_ow == ow && *lw_oh == oh).map(|(.., v)| v.clone()))
    {
        return v;
    }
    let (lo, hi) = WARP_SPAN;
    let step = (hi - lo) / WARP_GRID as f64;
    let round = |v: f64| v.is_finite().then(|| (v * 1e7).round() / 1e7);
    let mut to = Vec::with_capacity((WARP_GRID + 1) * (WARP_GRID + 1) * 2);
    let mut from = Vec::with_capacity(to.capacity());
    for j in 0..=WARP_GRID {
        for i in 0..=WARP_GRID {
            let q = lightcraft_geom::Point::new((lo + i as f64 * step) * ow, (lo + j as f64 * step) * oh);
            let s = w.to_source(q, 1);
            to.extend([round(s.x / ow), round(s.y / oh)]);
            match w.from_source(q) {
                Some(t) => from.extend([round(t.x / ow), round(t.y / oh)]),
                None => from.extend([None, None]),
            }
        }
    }
    let v = json!({"n": WARP_GRID, "lo": lo, "hi": hi, "toSource": to, "fromSource": from});
    LAST.with_borrow_mut(|l| *l = Some((w.clone(), ow, oh, v.clone())));
    v
}

// ---------------------------------------------------------------------------------------------
// Export

/// A finished file.
pub struct Encoded {
    pub bytes: Vec<u8>,
    pub file_name: String,
    pub mime: &'static str,
}

/// Export photo `id` with LightCraft's export options as JSON (`{"format": "jpeg", "quality": 90,
/// "resize": {...}}`, see `ExportOptions` in `crates/engine/src/export.rs`); fields left out keep
/// their defaults.
pub fn export(s: &mut Session, id: PhotoId, options: &Value) -> Result<Encoded, String> {
    use lightcraft_engine::export::{ExportFormat, OutputSpace, Resize, ResizeMode};
    let mut o: lightcraft_engine::export::ExportOptions = serde_json::from_value(options.clone()).map_err(|e| format!("export options: {e}"))?;
    let (bytes, file_name) = match s.develop_of(id).filter(|d| expanded(d)) {
        Some(d) => {
            // Expand: the photo keeps its own resolution, the room around it is added to the file
            let p = s.catalog.photo(id).ok_or("no such photo")?;
            if o.resize.is_none() {
                let (w, h) = lightcraft_engine::export::output_size(p, &o);
                let long = w.max(h) as f64 * 100.0 / d.geometry.scale.max(1.0);
                o.resize = Some(Resize { mode: ResizeMode::LongEdge, value: long.round() as f32, height: 0, dont_enlarge: false });
            }
            // and is transparent in a file that can be: rendered here, the outside cleared, then
            // encoded as LightCraft's export does (its sharpening, profile and metadata policy)
            let alpha = matches!(o.format, ExportFormat::Png | ExportFormat::Webp | ExportFormat::Tiff | ExportFormat::Avif | ExportFormat::Jxl);
            if alpha && o.color_space == OutputSpace::Srgb && o.bit_depth.is_none_or(|b| b == 8) && o.watermark.is_none() && !o.hdr {
                let (w, h) = lightcraft_engine::export::output_size(p, &o);
                let meta = lightcraft_engine::export::export_metadata(p, &s.catalog, &o);
                let file_name = lightcraft_engine::export::prepare_export(s, id, &o, 1)?.file_name;
                let job = s.render_job(id, w, h, false, true).ok_or("no such photo")?;
                let settings = job.settings.clone();
                let result = job.run();
                s.accept(&result);
                let mut img = result.rendered?.image;
                let p = s.catalog.photo(id).ok_or("no such photo")?;
                let frame = Frame::with_lens(p.width.max(1) as usize, p.height.max(1) as usize, &settings, true, embedded_lens(p));
                let mut pixels = std::mem::take(&mut img.data).into_flattened();
                clear_outside(&frame, &mut pixels, img.width, img.height);
                img.data = pixels.as_chunks::<4>().0.to_vec();
                (lightcraft_engine::export::encode_with_metadata(&img, &o, meta.as_ref())?, file_name)
            } else {
                let out = lightcraft_engine::export::export_photo(s, id, &o, 1)?;
                (out.bytes, out.file_name)
            }
        }
        None => {
            let out = lightcraft_engine::export::export_photo(s, id, &o, 1)?;
            (out.bytes, out.file_name)
        }
    };
    let out = Encoded { bytes, file_name, mime: "" };
    let ext = out.file_name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "tif" | "tiff" => "image/tiff",
        "avif" => "image/avif",
        "jxl" => "image/jxl",
        _ => "application/octet-stream",
    };
    Ok(Encoded { bytes: out.bytes, file_name: out.file_name, mime })
}

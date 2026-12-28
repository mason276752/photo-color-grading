//! The photo editor behind the web page: a LightCraft engine session holding one photo, driven by
//! LightCraft's own editing commands. Plain Rust (no browser code), so it is tested natively on
//! every upstream update.
//!
//! Calls into LightCraft all go through [`upstream`].

pub mod host;
pub mod storage;
pub mod upstream;

pub use host::Host;

use serde_json::{Value, json};

/// Version of the protocol between the page and [`Host`] (method names, the shape of
/// [`Host::state`] and of a render's `map`). Bump it when one of those changes meaning; the
/// commands themselves are LightCraft's and versioned there.
pub const PROTOCOL_VERSION: u32 = 2;

/// What the page needs before any photo is open: every control (range, default, track style,
/// section), the white balance modes, the profiles and the mask overlay views.
pub fn catalog() -> Value {
    let controls = upstream::controls_json();
    json!({
        "protocol": PROTOCOL_VERSION,
        "lightcraft": upstream::lightcraft_version(),
        "controls": controls["controls"],
        "indexed": controls["indexed"],
        "wbModes": upstream::wb_modes_json(),
        "profiles": upstream::profiles_json(),
        "maskViews": upstream::mask_views_json(),
        "accept": upstream::accept_list(),
        "settingsGroups": upstream::settings_groups_json(),
        "filmPresets": upstream::film_presets_json(),
    })
}

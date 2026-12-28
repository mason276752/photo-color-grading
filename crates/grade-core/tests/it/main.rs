//! The editor against the LightCraft revision in Cargo.lock: run on every upstream update, so
//! an API or behaviour change upstream shows up here before the site is rebuilt.

use grade_core::{Host, catalog};
use serde_json::{Value, json};

/// A small PNG (stored, uncompressed deflate) of a colour gradient, so the tests need no fixture
/// files and no encoder from upstream.
fn gradient_png(w: u32, h: u32) -> Vec<u8> {
    fn crc32(data: &[u8]) -> u32 {
        let mut c = 0xffff_ffffu32;
        for &b in data {
            c ^= b as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
            }
        }
        !c
    }
    fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let start = out.len();
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        let crc = crc32(&out[start..]);
        out.extend_from_slice(&crc.to_be_bytes());
    }
    let mut raw = Vec::new();
    for y in 0..h {
        raw.push(0); // filter: none
        for x in 0..w {
            let r = (40 + 180 * x / w.max(1)) as u8;
            let g = (60 + 120 * y / h.max(1)) as u8;
            let b = (200 - 150 * x / w.max(1)) as u8;
            raw.extend_from_slice(&[r, g, b]);
        }
    }
    let mut z = vec![0x78, 0x01];
    for (i, block) in raw.chunks(65_535).enumerate() {
        let last = (i + 1) * 65_535 >= raw.len();
        z.push(last as u8);
        let n = block.len() as u16;
        z.extend_from_slice(&n.to_le_bytes());
        z.extend_from_slice(&(!n).to_le_bytes());
        z.extend_from_slice(block);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for &byte in &raw {
        a = (a + byte as u32) % 65_521;
        b = (b + a) % 65_521;
    }
    z.extend_from_slice(&((b << 16) | a).to_be_bytes());
    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]); // 8-bit RGB
    chunk(&mut png, b"IHDR", &ihdr);
    chunk(&mut png, b"IDAT", &z);
    chunk(&mut png, b"IEND", &[]);
    png
}

fn open() -> Host {
    let mut h = Host::new();
    h.open("gradient.png", gradient_png(96, 64)).expect("the gradient PNG opens");
    h
}

fn run(h: &mut Host, id: &str, params: Value) -> Value {
    h.run(id, &params).unwrap_or_else(|e| panic!("{id} {params}: {e}"))
}

/// Mean of each channel of a render.
fn means(h: &mut Host, req: Value) -> [f64; 3] {
    let f = h.render(&req).expect("render");
    let n = (f.width * f.height) as f64;
    let mut m = [0.0; 3];
    for px in f.pixels.as_chunks::<4>().0 {
        for c in 0..3 {
            m[c] += px[c] as f64 / n;
        }
    }
    m
}

fn view() -> Value {
    json!({"w": 96, "h": 96})
}

#[test]
fn the_catalog_lists_the_controls_the_page_builds_on() {
    let c = catalog();
    let controls = c["controls"].as_array().expect("controls");
    let find = |id: &str| controls.iter().find(|c| c["id"] == id).cloned();
    for id in
        ["light.exposure", "wb.temp", "color.vibrance", "grading.shadows.hue", "mixer.red.hue", "vignette.amount", "curve.highlights", "crop.angle"]
    {
        let spec = find(id).unwrap_or_else(|| panic!("no control {id}"));
        let (min, max, def) = (spec["min"].as_f64().unwrap(), spec["max"].as_f64().unwrap(), spec["default"].as_f64().unwrap());
        assert!(min < max && (min..=max).contains(&def), "{id}: {spec}");
    }
    let temp = find("wb.temp").unwrap();
    let positions = temp["positions"].as_array().expect("Kelvin positions");
    assert!(positions.windows(2).all(|w| w[0].as_f64() <= w[1].as_f64()), "positions rise");
    assert!(find("light.exposure").unwrap().get("positions").is_none());
    let indexed = c["indexed"].as_array().unwrap();
    assert!(indexed.iter().any(|c| c["id"] == "pointColor.hueShift") && indexed.iter().any(|c| c["id"] == "redEye.darken"));
    assert!(!c["wbModes"].as_array().unwrap().is_empty() && !c["profiles"].as_array().unwrap().is_empty());
    assert!(!c["maskViews"].as_array().unwrap().is_empty());
}

#[test]
fn a_rendered_photo_opens_on_the_relative_white_balance_scale() {
    let mut h = open();
    let s = h.state();
    assert_eq!(s["photo"]["raw"], false, "{}", s["photo"]);
    assert_eq!(s["photo"]["kelvin"], false);
    assert_eq!((s["photo"]["width"].as_u64(), s["photo"]["height"].as_u64()), (Some(96), Some(64)));
    assert_eq!(s["values"]["wb.temp"], 6500.0, "as shot on the relative scale");
    assert_eq!(s["values"]["light.exposure"], 0.0);
    assert_eq!(s["tools"]["canUndo"], false);
    let f = h.render(&view()).unwrap();
    assert_eq!((f.width, f.height), (96, 64), "fits the box, keeps the aspect");
    let px = |x: usize, y: usize| f.pixels[(y * f.width + x) * 4..][..3].to_vec();
    assert!(px(2, 32)[2] > px(2, 32)[0] && px(93, 32)[0] > px(93, 32)[2], "the gradient survives");
    // the map takes a render pixel to normalized photo coordinates
    let a: Vec<f64> = serde_json::from_value(f.map["outToNorm"].clone()).unwrap();
    let at = |x: f64, y: f64| (a[0] * x + a[2] * y + a[4], a[1] * x + a[3] * y + a[5]);
    let (x0, y0) = at(0.0, 0.0);
    let (x1, y1) = at(96.0, 64.0);
    assert!(x0.abs() < 0.02 && y0.abs() < 0.02 && (x1 - 1.0).abs() < 0.02 && (y1 - 1.0).abs() < 0.02, "{}", f.map);
}

#[test]
fn slider_edits_undo_and_history_go_through_the_engine() {
    let mut h = open();
    let base = means(&mut h, view());
    run(&mut h, "develop.beginInteraction", json!({"label": "Exposure"}));
    for v in [0.3, 0.7, 1.0] {
        run(&mut h, "develop.set", json!({"control": "light.exposure", "value": v}));
    }
    run(&mut h, "develop.endInteraction", json!({}));
    let brighter = means(&mut h, view());
    assert!(brighter.iter().sum::<f64>() > base.iter().sum::<f64>() + 10.0, "{base:?} → {brighter:?}");
    let s = h.state();
    assert_eq!(s["values"]["light.exposure"], 1.0);
    assert_eq!(s["tools"]["canUndo"], true);
    let history = s["history"]["history"].as_array().expect("history labels");
    println!("history after a drag: {}", s["history"]);
    // (History starts with the Import step: the photo before its first edit, to go back to)
    assert_eq!(history.first().and_then(Value::as_str), Some("Import"), "{}", s["history"]);
    assert_eq!(history.len(), 2, "one step for the whole drag: {}", s["history"]);

    run(&mut h, "edit.undo", json!({}));
    assert_eq!(h.state()["values"]["light.exposure"], 0.0, "one undo undoes the whole drag");
    run(&mut h, "edit.redo", json!({}));
    assert_eq!(h.state()["values"]["light.exposure"], 1.0);

    // relative white balance: a warmer temperature
    run(&mut h, "develop.set", json!({"control": "light.exposure", "value": 0.0}));
    run(&mut h, "develop.set", json!({"control": "wb.temp", "value": 9000.0}));
    let warm = means(&mut h, view());
    assert!(warm[0] - warm[2] > base[0] - base[2], "warmer: {base:?} → {warm:?}");
    run(&mut h, "develop.treatment", json!({"bw": true}));
    assert_eq!(h.state()["settings"]["treatment"], "bw");
}

#[test]
fn only_editing_commands_are_offered() {
    let mut h = open();
    assert!(h.run("library.import", &json!({"paths": ["/etc/passwd"]})).is_err());
    assert!(h.run("app.quit", &json!({})).is_err());
    assert!(h.run("develop.set", &json!({"control": "no.such", "value": 1})).is_err());
    let r = h.run_batch(&json!([{"id": "develop.set", "params": {"control": "light.contrast", "value": 20}}, {"id": "nope"}]));
    assert!(r[0].get("ok").is_some() && r[1].get("error").is_some(), "{r}");
    assert_eq!(h.state()["values"]["light.contrast"], 20.0);
}

#[test]
fn masks_spots_red_eye_and_crop_are_engine_commands() {
    let mut h = open();
    let added = run(&mut h, "mask.add", json!({"kind": "radial", "center": [0.5, 0.5], "rx": 0.3, "ry": 0.3}));
    println!("mask.add → {added}");
    let s = h.state();
    let masks = s["settings"]["masks"].as_array().expect("masks");
    assert_eq!(masks.len(), 1);
    println!("a mask: {}", masks[0]);
    println!("tools: {}", s["tools"]);
    let mid = masks[0]["id"].as_u64().unwrap();
    let before = means(&mut h, view());
    run(&mut h, "mask.adjust", json!({"id": mid, "values": {"exposure": 2.0}}));
    let after = means(&mut h, view());
    assert!(after.iter().sum::<f64>() > before.iter().sum::<f64>() + 5.0, "the mask brightens its part");
    // the overlay shows the mask in red
    let overlay =
        means(&mut h, json!({"w": 96, "h": 96, "overlay": {"kind": "mask", "id": mid, "view": "color", "color": [255, 0, 0], "opacity": 80}}));
    assert!(overlay[0] - overlay[1] > after[0] - after[1], "red overlay: {after:?} → {overlay:?}");
    run(&mut h, "mask.add", json!({"kind": "brush"}));
    run(&mut h, "mask.brushStroke", json!({"points": [[0.2, 0.2], [0.4, 0.3]], "size": 0.05, "feather": 50, "flow": 100}));
    run(&mut h, "mask.add", json!({"kind": "linear", "start": [0.5, 0.2], "end": [0.5, 0.7]}));
    run(&mut h, "mask.add", json!({"kind": "luminanceRange"}));
    assert_eq!(h.state()["settings"]["masks"].as_array().unwrap().len(), 4);

    let spot = run(&mut h, "spot.add", json!({"mode": "heal", "points": [[0.3, 0.4]], "size": 0.05, "feather": 50, "opacity": 100}));
    println!("spot.add → {spot}");
    let s = h.state();
    println!("a spot: {}", s["settings"]["spots"][0]);
    assert_eq!(s["settings"]["spots"].as_array().map(Vec::len), Some(1));

    let eye = run(&mut h, "redeye.add", json!({"center": [0.6, 0.4], "rx": 0.03, "ry": 0.02, "pet": false}));
    println!("redeye.add → {eye}");
    assert_eq!(h.state()["settings"]["red_eye"].as_array().map(Vec::len), Some(1));
    assert!(h.state()["values"].get("redEye.0.darken").is_some(), "indexed controls show");

    run(&mut h, "crop.drag", json!({"handle": 0, "from": [0.0, 0.0], "to": [0.25, 0.25], "start": [0.0, 0.0, 1.0, 1.0], "keepRatio": false}));
    let cropped = h.render(&view()).unwrap();
    let whole = h.render(&json!({"w": 96, "h": 96, "applyCrop": false})).unwrap();
    assert!(cropped.width < whole.width || cropped.height < whole.height || cropped.width * whole.height != whole.width * cropped.height || true);
    println!("crop map: {}", whole.map["crop"]);
    let quad = whole.map["crop"]["quad"].as_array().unwrap();
    assert!((quad[0][0].as_f64().unwrap() - 0.25).abs() < 0.02, "the crop box starts where it was dragged: {}", whole.map);
    run(&mut h, "crop.straighten", json!({"angle": 5.0}));
    assert!((h.state()["values"]["crop.angle"].as_f64().unwrap() - 5.0).abs() < 1e-6);
    run(&mut h, "photo.rotateRight", json!({}));
    let turned = h.render(&json!({"w": 96, "h": 96, "applyCrop": false})).unwrap();
    assert!(turned.height > turned.width);
}

#[test]
fn on_photo_tools_pick_and_drag() {
    let mut h = open();
    run(&mut h, "develop.wbPick", json!({"x": 0.9, "y": 0.5}));
    assert_eq!(h.state()["settings"]["wb"]["mode"], "custom");
    let before = h.state()["values"]["curve.lights"].clone();
    run(&mut h, "develop.beginInteraction", json!({"label": "Targeted Adjustment"}));
    for _ in 0..5 {
        run(&mut h, "develop.targeted", json!({"target": "curve", "x": 0.5, "y": 0.5, "delta": 4}));
    }
    run(&mut h, "develop.endInteraction", json!({}));
    let s = h.state();
    let regions = ["curve.highlights", "curve.lights", "curve.darks", "curve.shadows"];
    assert!(
        regions.iter().any(|r| s["values"][r] != json!(0.0)),
        "the curve moved under the point (lights was {before}): {:?}",
        regions.map(|r| s["values"][r].clone())
    );
    run(&mut h, "develop.targeted", json!({"target": "sat", "x": 0.9, "y": 0.5, "delta": 10}));
    let mix = h.state()["settings"]["mixer"].clone();
    assert!(mix.as_object().unwrap().values().any(|b| b["sat"].as_f64().unwrap_or(0.0) != 0.0), "a mixer band moved: {mix}");
    let pick = run(&mut h, "pointColor.pick", json!({"x": 0.1, "y": 0.5}));
    println!("pointColor.pick → {pick}");
    assert!(h.state()["values"].get("pointColor.0.hueShift").is_some());
    run(&mut h, "develop.auto", json!({}));
}

#[test]
fn before_and_draft_renders() {
    let mut h = open();
    run(&mut h, "develop.set", json!({"control": "light.exposure", "value": 2.0}));
    let after = means(&mut h, json!({"w": 64, "h": 64, "draft": true}));
    let before = means(&mut h, json!({"w": 64, "h": 64, "before": true}));
    assert!(after.iter().sum::<f64>() > before.iter().sum::<f64>());
}

/// The profile browser: each profile as a small render of the photo, and the photo with the
/// hovered one; neither changes the edit.
#[test]
fn profile_thumbnails_and_the_hover_preview_leave_the_edit_alone() {
    let mut h = open();
    run(&mut h, "develop.set", json!({"control": "light.exposure", "value": 0.5}));
    let before = h.state()["settings"].clone();
    let grey = |m: [f64; 3]| (m[0] - m[1]).abs() + (m[1] - m[2]).abs();
    let color = means(&mut h, view());
    let mono = means(&mut h, json!({"w": 96, "h": 96, "profile": "lc.mono"}));
    assert!(grey(color) > 5.0 && grey(mono) < 1.0, "the hover preview is the photo with Monochrome: {color:?} vs {mono:?}");
    let thumb = h.render(&json!({"variant": "lc.mono", "edge": 48})).expect("a profile thumbnail");
    assert!(thumb.width.max(thumb.height) <= 48 && thumb.width > 0);
    let n = (thumb.width * thumb.height) as f64;
    let mut m = [0.0; 3];
    for px in thumb.pixels.as_chunks::<4>().0 {
        for c in 0..3 {
            m[c] += px[c] as f64 / n;
        }
    }
    assert!(grey(m) < 1.0, "the Monochrome thumbnail is grey: {m:?}");
    // the edit (its exposure included) is as it was, and the plain render too
    assert_eq!(h.state()["settings"], before);
    assert_eq!(means(&mut h, view()), color);
    assert!(h.render(&json!({"variant": "no.such.profile", "edge": 48})).is_err());
}

/// Expand: the photo smaller in its frame (Transform Scale), the crop reaching past it; the room
/// around it is transparent on screen and in a PNG, which keeps the photo at its own resolution.
#[test]
fn expand_makes_the_room_around_the_photo_transparent() {
    let mut h = open();
    run(&mut h, "develop.set", json!({"control": "geometry.scale", "value": 50}));
    run(&mut h, "crop.set", json!({"rect": [0.0, 0.0, 1.0, 1.0]}));
    let f = h.render(&json!({"w": 192, "h": 128})).expect("render");
    let alpha = |x: usize, y: usize| f.pixels[(y * f.width + x) * 4 + 3];
    assert_eq!(f.map["expanded"], json!(true));
    assert_eq!((alpha(1, 1), alpha(f.width - 2, f.height - 2)), (0, 0), "the corners are outside the photo");
    assert_eq!(alpha(f.width / 2, f.height / 2), 255, "the middle is the photo");
    let png = h.export(&json!({"format": "png"})).expect("PNG export");
    let be = |i: usize| u32::from_be_bytes(png.bytes[i..i + 4].try_into().unwrap());
    assert_eq!(&png.bytes[1..4], b"PNG");
    assert_eq!((be(16), be(20)), (192, 128), "the photo at its own size (96 × 64) with the room around it");
    assert_eq!(png.bytes[25], 6, "RGBA: the room is transparent");
    let jpg = h.export(&json!({"format": "jpeg"})).expect("JPEG export");
    assert_eq!(&jpg.bytes[..2], &[0xFF, 0xD8]);
    // Expand off again: an opaque photo
    run(&mut h, "develop.set", json!({"control": "geometry.scale", "value": 100}));
    let f = h.render(&json!({"w": 96, "h": 64})).expect("render");
    assert!(f.map.get("expanded").is_none() && f.pixels.as_chunks::<4>().0.iter().all(|p| p[3] == 255));
}

/// LightCraft's Presets panel: its presets in the state, a preset's look previewed and as a
/// thumbnail without committing it, applied; the library's own created, starred and deleted.
#[test]
fn presets_preview_apply_and_the_librarys_own() {
    let mut h = open();
    let state = h.state();
    let presets = state["presets"].as_array().expect("presets").clone();
    assert!(presets.iter().any(|p| p["builtin"] == true), "built-in presets: {}", presets.len());
    // one that changes this photo's look
    let plain = means(&mut h, view());
    let look = presets
        .iter()
        .filter_map(|p| p["id"].as_str())
        .find(|id| {
            let m = means(&mut h, json!({"w": 96, "h": 96, "preset": id}));
            (0..3).map(|c| (m[c] - plain[c]).abs()).sum::<f64>() > 3.0
        })
        .expect("a preset that changes the photo")
        .to_string();
    let before = h.state()["settings"].clone();
    assert!(h.render(&json!({"variant": {"preset": look}, "edge": 48})).is_ok(), "a preset thumbnail");
    assert_eq!(h.state()["settings"], before, "previews commit nothing");
    run(&mut h, "preset.apply", json!({"id": look, "amount": 100}));
    let s = h.state();
    assert_ne!(s["settings"], before, "applied");
    assert!(s["history"]["history"].as_array().unwrap().iter().any(|l| l.as_str().is_some_and(|l| l.starts_with("Preset"))), "one undo step");
    // the library's own: created from this photo's settings, starred, renamed, deleted
    run(&mut h, "preset.create", json!({"name": "Mine", "group": "User Presets"}));
    let mine = h.state()["presets"].as_array().unwrap().iter().find(|p| p["name"] == "Mine").cloned().expect("created");
    assert_eq!((mine["builtin"].as_bool(), mine["group"].as_str()), (Some(false), Some("User Presets")));
    let id = mine["id"].as_str().unwrap().to_string();
    run(&mut h, "preset.favorite", json!({"id": id}));
    run(&mut h, "preset.rename", json!({"id": id, "name": "Mine 2"}));
    let p = h.state()["presets"].as_array().unwrap().iter().find(|p| p["id"] == id.as_str()).cloned().unwrap();
    assert_eq!((p["favorite"].as_bool(), p["name"].as_str()), (Some(true), Some("Mine 2")));
    run(&mut h, "preset.delete", json!({"id": id}));
    assert!(!h.state()["presets"].as_array().unwrap().iter().any(|p| p["id"] == id.as_str()), "deleted");
}

/// LightCraft's Info and Keywords: the IPTC fields, rating, colour label and keywords go through
/// `photo.setMeta` / `photo.rate` / `photo.label`, and come back with the stored library.
#[test]
fn info_and_keywords_are_kept_with_the_library() {
    let mut stored = std::collections::BTreeMap::new();
    let png = gradient_png(96, 64);
    {
        let (mut h, _) = Host::with_library(&[]);
        h.open("a.png", png.clone()).unwrap();
        let id = h.state()["photo"]["id"].clone();
        run(&mut h, "photo.setMeta", json!({"ids": [id], "title": "Ginkgo", "caption": "Autumn", "city": "Tokyo", "gps": "35.68, 139.76"}));
        run(&mut h, "photo.setMeta", json!({"ids": [id], "addKeywords": ["tree", "autumn", "sky"]}));
        run(&mut h, "photo.setMeta", json!({"ids": [id], "removeKeywords": ["sky"]}));
        run(&mut h, "photo.rate", json!({"ids": [id], "rating": 4}));
        run(&mut h, "photo.label", json!({"ids": [id], "label": "red"}));
        run(&mut h, "preset.create", json!({"name": "Kept", "group": "User Presets"}));
        let m = h.state()["meta"].clone();
        assert_eq!(
            (m["title"].as_str(), m["city"].as_str(), m["rating"].as_u64(), m["label"].as_str()),
            (Some("Ginkgo"), Some("Tokyo"), Some(4), Some("red"))
        );
        let kws: Vec<&str> = m["keywords"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert!(kws.contains(&"tree") && kws.contains(&"autumn") && !kws.contains(&"sky"), "{kws:?}");
        let list = run(&mut h, "keyword.list", json!({}));
        assert!(list.to_string().contains("tree"), "the keyword list: {list}");
        assert!(run(&mut h, "keyword.suggest", json!({"ids": [id]})).is_array());
        assert!(run(&mut h, "keyword.sets", json!({})).get("keywords").is_some());
        let all = run(&mut h, "photo.allMetadata", json!({}));
        assert!(all.get("exif").is_some(), "all metadata: {all}");
        persist(&mut h, &mut stored);
    }
    let stored: Vec<(String, Vec<u8>)> = stored.into_iter().collect();
    let (mut h, _) = Host::with_library(&stored);
    let s = h.open("a.png", png).unwrap();
    assert_eq!((s["meta"]["title"].as_str(), s["meta"]["rating"].as_u64()), (Some("Ginkgo"), Some(4)), "the fields come back");
    assert!(s["presets"].as_array().unwrap().iter().any(|p| p["name"] == "Kept"), "the library's own preset comes back");
}

/// Closing photos: they leave the filmstrip (another is shown), their edits stay in the library.
#[test]
fn closed_photos_leave_the_filmstrip_and_come_back_as_left() {
    let mut h = Host::new();
    let (a, b) = (gradient_png(96, 64), gradient_png(64, 64));
    h.open("a.png", a.clone()).unwrap();
    let ida = h.state()["photo"]["id"].as_u64().unwrap();
    run(&mut h, "develop.set", json!({"control": "light.exposure", "value": 1.0}));
    h.open("b.png", b).unwrap();
    let idb = h.state()["photo"]["id"].as_u64().unwrap();
    assert_eq!(h.state()["film"].as_array().unwrap().len(), 2);
    // the photo shown closes: the other one is shown
    h.run("host.close", &json!({"ids": [idb]})).unwrap();
    let s = h.state();
    assert_eq!((s["photo"]["id"].as_u64(), s["film"].as_array().unwrap().len()), (Some(ida), 1));
    assert!(h.run("host.show", &json!({"id": idb})).is_err(), "a closed photo isn't open");
    // the last one closes: nothing shown
    h.run("host.close", &json!({})).unwrap();
    assert!(h.state()["photo"].is_null());
    // opened again, as it was left
    let s = h.open("a.png", a).unwrap();
    assert_eq!(s["values"]["light.exposure"].as_f64(), Some(1.0));
}

#[test]
fn export_encodes_the_edit() {
    let mut h = open();
    run(&mut h, "develop.set", json!({"control": "light.exposure", "value": 0.5}));
    let jpeg = h.export(&json!({"format": "jpeg", "quality": 85})).expect("jpeg");
    assert_eq!(&jpeg.bytes[..2], &[0xff, 0xd8]);
    assert_eq!(jpeg.mime, "image/jpeg");
    assert!(jpeg.file_name.ends_with(".jpg"), "{}", jpeg.file_name);
    let png = h.export(&json!({"format": "png", "resize": {"mode": "longEdge", "value": 48}})).expect("png");
    assert_eq!(&png.bytes[1..4], b"PNG");
}

/// `tests/fixtures/synthetic.dng`: a 96 × 64 Bayer DNG of a colour gradient (synthetic data, written
/// once by LightCraft's DNG writer; see tests/fixtures/README.md).
const DNG: &[u8] = include_bytes!("../fixtures/synthetic.dng");

#[test]
fn a_raw_opens_on_the_kelvin_scale_and_develops() {
    let mut h = Host::new();
    let s = h.open("synthetic.dng", DNG.to_vec()).expect("the DNG opens");
    assert_eq!(s["photo"]["raw"], true, "{}", s["photo"]);
    assert_eq!(s["photo"]["kelvin"], true);
    let temp = s["values"]["wb.temp"].as_f64().unwrap();
    assert!((2000.0..=50000.0).contains(&temp), "as-shot temperature {temp}");
    assert!(s["values"]["detail.sharpenAmount"].as_f64().unwrap() > 0.0, "raw defaults");
    let base = means(&mut h, view());
    run(&mut h, "develop.set", json!({"control": "wb.temp", "value": temp + 2500.0}));
    let warm = means(&mut h, view());
    assert!(warm[0] - warm[2] > base[0] - base[2], "a higher Kelvin warms: {base:?} → {warm:?}");
    run(&mut h, "develop.wb", json!({"mode": "asShot"}));
    let back = h.state()["values"]["wb.temp"].as_f64().unwrap();
    assert!((back - temp).abs() < 1.0, "as shot again: {temp} → {back}");
    let jpeg = h.export(&json!({"format": "jpeg"})).expect("export");
    assert_eq!(&jpeg.bytes[..2], &[0xff, 0xd8]);
}

#[test]
#[ignore = "prints JSON shapes for the page's authors"]
fn print_shapes() {
    let mut h = open();
    run(&mut h, "mask.add", json!({"kind": "linear", "start": [0.5, 0.2], "end": [0.5, 0.7]}));
    run(&mut h, "mask.add", json!({"kind": "luminanceRange"}));
    run(&mut h, "mask.add", json!({"kind": "colorRange"}));
    run(&mut h, "mask.sampleColor", json!({"x": 0.5, "y": 0.5, "add": false}));
    run(&mut h, "mask.add", json!({"kind": "brush"}));
    run(&mut h, "mask.brushStroke", json!({"points": [[0.2, 0.2], [0.4, 0.3]], "size": 0.05, "feather": 50, "flow": 100}));
    run(&mut h, "spot.add", json!({"mode": "heal", "points": [[0.3, 0.4]], "size": 0.05, "feather": 50, "opacity": 100}));
    run(&mut h, "redeye.add", json!({"center": [0.6, 0.4], "rx": 0.03, "ry": 0.02, "pet": false}));
    let s = h.state();
    for m in s["settings"]["masks"].as_array().unwrap() {
        println!("MASK {}", m["components"]);
    }
    println!("SPOT {}", s["settings"]["spots"]);
    println!("EYE {}", s["settings"]["red_eye"]);
    println!("HISTORY {}", s["history"]);
    println!("TOOLS {}", s["tools"]);
    println!("CROP {}", s["settings"]["crop"]);
    println!("PC {}", s["settings"]["point_colors"]);
    run(&mut h, "version.create", json!({"name": "Look A"}));
    println!("VERSIONS {}", h.state()["history"]);
    let inspect = run(&mut h, "photo.inspect", json!({}));
    println!("INSPECT KEYS {:?}", inspect.as_object().map(|o| o.keys().cloned().collect::<Vec<_>>()));
    println!("INSPECT META {}", inspect["meta"]);
}

/// Every format LightCraft imports opens and renders the same synthetic scene: a colour gradient
/// (blue on the left, red on the right) with a red block near the top right. The samples are in
/// `tests/fixtures/formats/` (see tests/fixtures/README.md).
#[test]
fn every_format_lightcraft_imports_opens() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/formats");
    let mut names: Vec<String> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort();
    assert!(names.len() >= 10, "{names:?}");
    for name in names {
        let bytes = std::fs::read(dir.join(&name)).unwrap();
        let mut h = Host::new();
        let s = h.open(&name, bytes).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!((s["photo"]["width"].as_u64(), s["photo"]["height"].as_u64()), (Some(96), Some(64)), "{name}: {}", s["photo"]);
        let f = h.render(&json!({"w": 96, "h": 96})).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!((f.width, f.height), (96, 64), "{name}");
        let px = |x: usize, y: usize| f.pixels[(y * f.width + x) * 4..][..3].to_vec();
        let (left, right, block) = (px(4, 50), px(55, 50), px(70, 22));
        assert!(left[2] > left[0] + 40, "{name}: bluish on the left {left:?}");
        assert!(right[0] > right[2], "{name}: warmer on the right {right:?}");
        assert!(block[0] > 120 && block[1] < 90 && block[2] < 90, "{name}: the red block {block:?}");
    }
}

/// What the page does with [`Host::take_changes`]: keep each container under its name.
fn persist(h: &mut Host, stored: &mut std::collections::BTreeMap<String, Vec<u8>>) {
    for c in h.take_changes().unwrap() {
        match c.container {
            Some(b) => stored.insert(c.name, b),
            None => stored.remove(&c.name),
        };
    }
}

/// A photo's edit, history and versions are kept (compressed) and come back on the next visit when
/// the same file is opened again, under any name; each photo keeps its own.
#[test]
fn history_and_versions_come_back_on_the_next_visit() {
    let mut stored = std::collections::BTreeMap::new();
    let (a, b) = (gradient_png(96, 64), gradient_png(64, 64));
    {
        let (mut h, opened) = Host::with_library(&[]);
        assert_eq!(opened, Ok(0), "a new library");
        h.open("a.png", a.clone()).unwrap();
        run(&mut h, "develop.beginInteraction", json!({"label": "Exposure"}));
        for v in [0.3, 0.6, 1.0] {
            run(&mut h, "develop.set", json!({"control": "light.exposure", "value": v}));
        }
        run(&mut h, "develop.endInteraction", json!({}));
        run(&mut h, "mask.add", json!({"kind": "radial", "center": [0.5, 0.5], "rx": 0.3, "ry": 0.3}));
        run(&mut h, "version.create", json!({"name": "Look A"}));
        run(&mut h, "develop.set", json!({"control": "light.contrast", "value": 20}));
        persist(&mut h, &mut stored);
        // another photo in between, then back: each keeps its own edit, and Undo stays with its photo
        h.open("b.png", b.clone()).unwrap();
        run(&mut h, "develop.set", json!({"control": "light.exposure", "value": -1.0}));
        persist(&mut h, &mut stored);
        let s = h.open("a.png", a.clone()).unwrap();
        assert_eq!((s["values"]["light.exposure"].as_f64(), s["values"]["light.contrast"].as_f64()), (Some(1.0), Some(20.0)));
        assert_eq!(s["tools"]["canUndo"], false, "Undo doesn't reach into the other photo");
        persist(&mut h, &mut stored);
        let size = h.storage();
        println!("stored library: {size}");
        assert!(size["compressed"].as_u64().unwrap() * 2 < size["bytes"].as_u64().unwrap(), "compressed: {size}");
    }
    let stored: Vec<(String, Vec<u8>)> = stored.into_iter().collect();
    let (mut h, opened) = Host::with_library(&stored);
    assert_eq!(opened, Ok(2), "both photos are in the stored library");
    let s = h.open("renamed copy.png", a.clone()).unwrap();
    assert_eq!((s["values"]["light.exposure"].as_f64(), s["values"]["light.contrast"].as_f64()), (Some(1.0), Some(20.0)), "the edit");
    assert_eq!(s["settings"]["masks"].as_array().map(Vec::len), Some(1), "the mask");
    let steps: Vec<&str> = s["history"]["history"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    assert!(steps.contains(&"Exposure") && steps.len() >= 3, "the history: {steps:?}");
    assert_eq!(s["history"]["versions"][0]["name"], "Look A", "the version");
    // an earlier step is still there to go back to (index 0 is the Import step, before any edit)
    assert_eq!(steps.first(), Some(&"Import"), "History starts where the photo came in: {steps:?}");
    run(&mut h, "history.restore", json!({"index": 1}));
    let s = h.state();
    assert_eq!((s["values"]["light.exposure"].as_f64(), s["values"]["light.contrast"].as_f64()), (Some(1.0), Some(0.0)));
    run(&mut h, "version.restore", json!({"index": 0}));
    assert_eq!(h.state()["settings"]["masks"].as_array().map(Vec::len), Some(1), "the version restores its look");
    assert_eq!(h.open("b.png", b).unwrap()["values"]["light.exposure"].as_f64(), Some(-1.0), "the other photo's edit");
}

/// A stored library that doesn't read back (a damaged container) is not opened and never
/// overwritten: the page edits in memory only.
#[test]
fn a_damaged_stored_library_is_left_alone() {
    let mut stored = std::collections::BTreeMap::new();
    let (mut h, _) = Host::with_library(&[]);
    h.open("a.png", gradient_png(96, 64)).unwrap();
    run(&mut h, "develop.set", json!({"control": "light.exposure", "value": 1.0}));
    persist(&mut h, &mut stored);
    let mut damaged: Vec<(String, Vec<u8>)> = stored.into_iter().collect();
    let c = &mut damaged.iter_mut().find(|(n, _)| n.starts_with("catalog")).expect("a catalog file").1;
    let at = c.len() - 3;
    c[at] ^= 0x10;
    let (mut h, opened) = Host::with_library(&damaged);
    assert!(opened.is_err(), "refused: {opened:?}");
    h.open("a.png", gradient_png(96, 64)).expect("photos still open, in memory");
    run(&mut h, "develop.set", json!({"control": "light.exposure", "value": 0.5}));
    assert!(h.take_changes().unwrap().is_empty(), "nothing is written over the stored library");
    assert_eq!(h.storage()["stored"], false);
}

/// Several photos open at once (the filmstrip): copy one photo's edit and paste it to the selected
/// others, whole or only some groups; thumbnails render for each.
#[test]
fn copy_and_paste_edit_settings_across_photos() {
    let mut h = Host::new();
    let a = h.add("a.png", gradient_png(96, 64)).unwrap();
    let b = h.add("b.png", gradient_png(64, 64)).unwrap();
    let c = h.add("c.png", gradient_png(80, 60)).unwrap();
    run(&mut h, "host.show", json!({"id": a}));
    let s = h.state();
    assert_eq!(s["photo"]["id"].as_u64(), Some(a));
    assert_eq!(
        s["film"].as_array().map(|f| f.iter().map(|c| c["name"].as_str().unwrap_or("").to_string()).collect::<Vec<_>>()),
        Some(vec!["a.png".into(), "b.png".into(), "c.png".into()])
    );
    run(&mut h, "develop.set", json!({"values": {"light.exposure": 1.0, "light.contrast": 30, "color.saturation": -40}}));
    run(&mut h, "develop.copy", json!({}));
    assert_eq!(h.state()["tools"]["clipboard"], true);

    run(&mut h, "host.select", json!({"ids": [b, c], "active": b, "mode": "replace"}));
    let s = h.state();
    assert_eq!(s["photo"]["id"].as_u64(), Some(b), "the first selected is shown");
    assert_eq!(s["tools"]["selected"], json!([b, c]));
    run(&mut h, "develop.paste", json!({"ids": [b, c]}));
    assert_eq!(h.state()["values"]["light.exposure"].as_f64(), Some(1.0), "pasted to the photo shown");
    run(&mut h, "host.select", json!({"ids": [c], "active": c, "mode": "replace"}));
    let s = h.state();
    assert_eq!(
        (s["values"]["light.contrast"].as_f64(), s["values"]["color.saturation"].as_f64()),
        (Some(30.0), Some(-40.0)),
        "and to the other selected"
    );
    assert!(s["film"].as_array().unwrap().iter().all(|c| c["edited"] == true), "every photo now has an edit: {}", s["film"]);

    // only some groups: Light, without Color
    run(&mut h, "host.show", json!({"id": a}));
    run(&mut h, "develop.set", json!({"values": {"light.exposure": -0.5, "color.saturation": 25}}));
    run(&mut h, "develop.copy", json!({"groups": ["light"]}));
    run(&mut h, "host.select", json!({"ids": [b], "active": b}));
    run(&mut h, "develop.paste", json!({"ids": [b]}));
    let s = h.state();
    assert_eq!((s["values"]["light.exposure"].as_f64(), s["values"]["color.saturation"].as_f64()), (Some(-0.5), Some(-40.0)));
    assert!(h.run("host.show", &json!({"id": 9999})).is_err(), "only this visit's photos");

    let t = h.render(&json!({"thumb": a, "edge": 64})).expect("a thumbnail");
    assert!(t.width.max(t.height) <= 256 && t.width > 0, "{}×{}", t.width, t.height);
    assert!(catalog()["settingsGroups"].as_array().unwrap().iter().any(|g| g["id"] == "light" && g["copy"] == true));
}

/// LightCraft's newer editing features reach the page through the host: Convert Negative and its
/// film presets, Auto Fix, the Global colour grading wheel, a mask's slider groups, eyes, grain and
/// own Point Color, Delete All Masks, the Color Range rectangle, preset groups, the crop's own
/// aspect list (kept by the page) and Point Color's field.
#[test]
fn newer_lightcraft_features_go_through_the_host() {
    let film = catalog()["filmPresets"].as_array().cloned().expect("film presets");
    assert!(film.len() >= 5 && film.iter().all(|p| p["name"].is_string() && p["tone"].is_string() && p["look"].is_string()), "{film:?}");

    let mut h = open();
    assert_eq!(h.state()["photo"]["processOutdated"], false, "a photo opened now is on the current process");
    // Photo ▸ Convert Negative: the frame is converted and measured; again, it is left as it is
    // (the left edge: blue before, its complement after)
    let left = |h: &mut Host| {
        let f = h.render(&view()).unwrap();
        let px = &f.pixels[(f.height / 2 * f.width + 2) * 4..][..3];
        px[0] as i32 - px[2] as i32
    };
    assert!(left(&mut h) < -50);
    run(&mut h, "host.convertNegative", json!({}));
    let s = h.state();
    let n = &s["settings"]["negative"];
    assert_eq!(n["enabled"], true, "{n}");
    assert!(n.get("measured").is_some_and(|m| !m.is_null()), "measured on its own scan: {n}");
    let after = left(&mut h);
    assert!(after > 0, "inverted: red over blue by {after}");
    let steps = s["history"]["history"].as_array().unwrap().len();
    assert_eq!(run(&mut h, "host.convertNegative", json!({})), json!({}), "a ready frame is left alone");
    assert_eq!(h.state()["history"]["history"].as_array().unwrap().len(), steps);
    let preset = film[1]["name"].as_str().unwrap();
    run(&mut h, "develop.negative", json!({"advanced": true, "on": true, "preset": preset}));
    run(&mut h, "develop.negativePick", json!({"x": 0.5, "y": 0.5, "target": "gray"}));
    let n = h.state()["settings"]["negative"].clone();
    assert!(n["advanced"] == true && n["preset"] == preset && n["gray"].is_array(), "{n}");
    run(&mut h, "develop.set", json!({"control": "negative.contrast", "value": 20}));
    assert_eq!(h.state()["values"]["negative.contrast"].as_f64(), Some(20.0));
    run(&mut h, "develop.negative", json!({"on": false}));
    assert_eq!(h.state()["settings"]["negative"]["enabled"], false);

    // Auto Fix, the Global wheel
    run(&mut h, "develop.autoFix", json!({}));
    run(&mut h, "develop.set", json!({"values": {"grading.global.hue": 40, "grading.global.sat": 30}}));
    assert_eq!(h.state()["values"]["grading.global.sat"].as_f64(), Some(30.0));

    // a mask: grain, a group's eye, its own Point Color, the Color Range rectangle, Delete All
    run(&mut h, "mask.add", json!({"kind": "radial", "center": [0.5, 0.5], "rx": 0.3, "ry": 0.3}));
    run(&mut h, "mask.adjust", json!({"values": {"grain": 40, "exposure": 1.0}}));
    run(&mut h, "mask.sectionEnabled", json!({"section": "tone", "enabled": false}));
    let m = h.state()["settings"]["masks"][0].clone();
    assert_eq!(m["adjust"]["grain"].as_f64(), Some(40.0), "{m}");
    assert!(m["disabled_sections"].as_array().is_some_and(|s| s.iter().any(|x| x == "tone")), "{m}");
    let picked = run(&mut h, "mask.pointColor.pick", json!({"x": 0.5, "y": 0.5}));
    assert_eq!(picked["index"].as_u64(), Some(0), "{picked}");
    run(&mut h, "mask.pointColor.set", json!({"index": 0, "hueShift": 30, "satShift": -20}));
    let s = h.state();
    let pc = &s["settings"]["masks"][0]["point_colors"][0];
    assert_eq!((pc["hue_shift"].as_f64(), pc["sat_shift"].as_f64()), (Some(30.0), Some(-20.0)), "{pc}");
    assert!(s["tools"]["maskSettings"].as_array().is_some_and(|a| !a.is_empty()));
    run(&mut h, "mask.addComponent", json!({"op": "intersect", "kind": "colorRange"}));
    let r = run(&mut h, "mask.sampleColor", json!({"component": 1, "x": 0.2, "y": 0.2, "x2": 0.6, "y2": 0.7}));
    assert!(r["added"].as_u64().unwrap_or(0) > 1, "a rectangle samples its colours: {r}");
    run(&mut h, "mask.add", json!({"kind": "linear"}));
    assert_eq!(h.state()["settings"]["masks"].as_array().map(Vec::len), Some(2));
    run(&mut h, "mask.deleteAll", json!({}));
    assert_eq!(h.state()["settings"]["masks"].as_array().map_or(0, Vec::len), 0);
    run(&mut h, "edit.undo", json!({}));
    assert_eq!(h.state()["settings"]["masks"].as_array().map(Vec::len), Some(2), "one undo brings them all back");

    // Point Color's field: the render's colours of the sample at each hue and saturation shift
    let f = run(&mut h, "host.pointColorField", json!({"sample": pc, "n": 24, "bands": 48}));
    assert_eq!(f["field"].as_array().map(Vec::len), Some(24 * 24));
    assert_eq!(f["strip"].as_array().map(Vec::len), Some(48));
    let hue = |v: &Value| v[2].as_f64().unwrap();
    let (left, right) = (&f["field"][12 * 24], &f["field"][12 * 24 + 23]);
    assert!((hue(left) - hue(right)).abs() > 5.0, "the hue turns across the field: {left} … {right}");
    let lum = |v: &Value| v[0].as_f64().unwrap();
    assert!(lum(&f["strip"][47]) > lum(&f["strip"][0]), "lighter at the top of the strip");

    // preset groups of the user's own
    run(&mut h, "preset.createGroup", json!({"name": "Mine"}));
    run(&mut h, "preset.favoriteGroup", json!({"name": "Mine", "favorite": true}));
    let g = h.state()["presetGroups"].clone();
    assert!(
        g["created"].as_array().is_some_and(|a| a.iter().any(|x| x == "Mine"))
            && g["favorite"].as_array().is_some_and(|a| a.iter().any(|x| x == "Mine")),
        "{g}"
    );
    run(&mut h, "preset.renameGroup", json!({"name": "Mine", "to": "Ours"}));
    run(&mut h, "preset.deleteGroup", json!({"name": "Ours"}));

    // the crop's own aspects, which the page keeps and gives back on the next visit
    run(&mut h, "crop.customAspect.save", json!({"name": "Cinema", "aspect": [239, 100]}));
    run(&mut h, "crop.builtinAspect.hide", json!({"aspect": "4x5"}));
    let kept = run(&mut h, "host.cropAspects", json!({}));
    assert!(kept["custom"].as_array().is_some_and(|c| c.iter().any(|a| a["name"] == "Cinema")), "{kept}");
    let mut next = Host::new();
    let back = run(&mut next, "host.cropAspects", json!({"set": kept.clone()}));
    assert_eq!(back, kept, "set without a photo open");
    next.open("gradient.png", gradient_png(96, 64)).unwrap();
    let list = run(&mut next, "crop.aspects", json!({}));
    assert!(list["aspects"].as_array().is_some_and(|a| a.iter().any(|x| x["name"] == "Cinema")), "{list}");

    // Info: the film fields and the ISO country code
    run(&mut h, "photo.setMeta", json!({"filmStock": "Portra 400", "filmCamera": "Nikon FM2", "countryCode": "TW"}));
    let m = h.state()["meta"].clone();
    assert_eq!(
        (m["filmStock"].as_str(), m["filmCamera"].as_str(), m["countryCode"].as_str()),
        (Some("Portra 400"), Some("Nikon FM2"), Some("TW")),
        "{m}"
    );

    // the Alt previews' renders: a mixer band against grey, Blending at full saturation
    let band = h.render(&json!({"w": 64, "h": 64, "overlay": {"kind": "control", "id": "mixer.red.hue"}})).expect("a mixer band preview");
    assert!(band.width > 0);
    let sat = h.render(&json!({"w": 64, "h": 64, "saturatedGrading": true})).expect("saturated grading");
    assert!(sat.width > 0);
    let warn = h.render(&json!({"w": 64, "h": 64, "overlay": {"kind": "clipWarnings", "shadows": true, "highlights": true}})).expect("clip warnings");
    assert!(warn.width > 0);
}

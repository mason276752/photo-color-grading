//! The library's files as the browser keeps them: in memory while the page runs, persisted as
//! losslessly compressed containers.
//!
//! LightCraft's library is a journal (`catalog.snap`, `catalog.log`, plus small JSON files): every
//! edit, history step and version is an operation appended to the log, compacted into a snapshot
//! now and then. [`Files`] holds those files; the page persists what changed after every batch of
//! edits ([`Files::take_changes`]) and hands everything back on the next visit ([`Files::load`]).
//!
//! A persisted file is a container of zlib streams (deflate with an Adler-32 checksum each) and the
//! file's length, so loading checks every byte. Appends compress only what was appended (a new
//! chunk); every [`MAX_CHUNKS`] chunks the whole file is compressed again as one, so the
//! repetition between log records (each holds a photo's develop settings) is used too.
//!
//! Container: `b"PGZ1"`, the file's length (u64 LE), the chunk count (u32 LE), then per chunk its
//! length (u32 LE) and a zlib stream. The chunks, inflated and joined, are the file.

use std::collections::HashMap;
use std::io;
use std::sync::{Arc, Mutex};

const MAGIC: &[u8; 4] = b"PGZ1";
/// Chunks a file is kept in before it is compressed again as a whole.
pub const MAX_CHUNKS: usize = 16;
/// zlib level: the best (these files are small; a flush compresses only what changed).
const LEVEL: u8 = 9;

#[derive(Default)]
struct File {
    data: Vec<u8>,
    /// Compressed chunks covering `data[..covered]`.
    chunks: Vec<Vec<u8>>,
    covered: usize,
    dirty: bool,
}

#[derive(Default)]
struct Inner {
    files: HashMap<String, File>,
    removed: Vec<String>,
}

/// The library's files, shared by every store handle on them.
#[derive(Clone, Default)]
pub struct Files(Arc<Mutex<Inner>>);

/// A file that changed: its new container, or `None` when it was removed.
pub struct Change {
    pub name: String,
    pub container: Option<Vec<u8>>,
}

impl Files {
    fn inner(&self) -> io::Result<std::sync::MutexGuard<'_, Inner>> {
        self.0.lock().map_err(|_| io::Error::other("library files poisoned"))
    }

    /// Files persisted earlier, as [`Files::take_changes`] gave them out. Every container is
    /// checked; one that doesn't decode is an error and nothing is loaded.
    pub fn load(persisted: &[(String, Vec<u8>)]) -> Result<Files, String> {
        let mut files = HashMap::new();
        for (name, container) in persisted {
            let (data, chunks) = unpack(container).map_err(|e| format!("{name}: {e}"))?;
            let covered = data.len();
            files.insert(name.clone(), File { data, chunks, covered, dirty: false });
        }
        Ok(Files(Arc::new(Mutex::new(Inner { files, removed: Vec::new() }))))
    }

    pub fn read(&self, name: &str) -> io::Result<Option<Vec<u8>>> {
        Ok(self.inner()?.files.get(name).map(|f| f.data.clone()))
    }

    pub fn write(&self, name: &str, data: &[u8]) -> io::Result<()> {
        let mut g = self.inner()?;
        g.removed.retain(|n| n != name);
        g.files.insert(name.to_string(), File { data: data.to_vec(), chunks: Vec::new(), covered: 0, dirty: true });
        Ok(())
    }

    pub fn append(&self, name: &str, data: &[u8]) -> io::Result<()> {
        let mut g = self.inner()?;
        g.removed.retain(|n| n != name);
        let f = g.files.entry(name.to_string()).or_default();
        f.data.extend_from_slice(data);
        f.dirty = true;
        Ok(())
    }

    pub fn truncate(&self, name: &str, len: u64) -> io::Result<()> {
        let mut g = self.inner()?;
        if let Some(f) = g.files.get_mut(name) {
            let len = usize::try_from(len).unwrap_or(usize::MAX).min(f.data.len());
            if len < f.data.len() {
                f.data.truncate(len);
                if len < f.covered {
                    f.chunks.clear();
                    f.covered = 0;
                }
                f.dirty = true;
            }
        }
        Ok(())
    }

    pub fn remove(&self, name: &str) -> io::Result<()> {
        let mut g = self.inner()?;
        if g.files.remove(name).is_some() || !g.removed.iter().any(|n| n == name) {
            g.removed.push(name.to_string());
        }
        Ok(())
    }

    /// What changed since the last call, compressed: append-only growth adds a chunk, anything
    /// else (or too many chunks) compresses the file again as one.
    pub fn take_changes(&self) -> io::Result<Vec<Change>> {
        let mut g = self.inner()?;
        let mut out: Vec<Change> = g.removed.drain(..).map(|name| Change { name, container: None }).collect();
        for (name, f) in g.files.iter_mut().filter(|(_, f)| f.dirty) {
            if f.covered < f.data.len() {
                if f.chunks.len() + 1 > MAX_CHUNKS {
                    f.chunks = vec![compress(&f.data)];
                } else {
                    f.chunks.push(compress(&f.data[f.covered..]));
                }
                f.covered = f.data.len();
            } else if f.data.is_empty() {
                f.chunks.clear();
            }
            f.dirty = false;
            out.push(Change { name: name.clone(), container: Some(pack(f.data.len(), &f.chunks)) });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    /// (uncompressed bytes, compressed bytes) of everything held: what the stored library weighs.
    pub fn sizes(&self) -> (usize, usize) {
        let Ok(g) = self.inner() else { return (0, 0) };
        g.files.values().fold((0, 0), |(raw, packed), f| (raw + f.data.len(), packed + f.chunks.iter().map(|c| c.len() + 4).sum::<usize>() + 16))
    }
}

fn compress(data: &[u8]) -> Vec<u8> {
    miniz_oxide::deflate::compress_to_vec_zlib(data, LEVEL)
}

/// A container of `chunks` holding `len` bytes.
pub fn pack(len: usize, chunks: &[Vec<u8>]) -> Vec<u8> {
    let mut out = Vec::with_capacity(16 + chunks.iter().map(|c| c.len() + 4).sum::<usize>());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(len as u64).to_le_bytes());
    out.extend_from_slice(&(chunks.len() as u32).to_le_bytes());
    for c in chunks {
        out.extend_from_slice(&(c.len() as u32).to_le_bytes());
        out.extend_from_slice(c);
    }
    out
}

/// A container's file and chunks; every chunk's checksum and the total length are checked.
pub fn unpack(container: &[u8]) -> Result<(Vec<u8>, Vec<Vec<u8>>), String> {
    let take = |at: &mut usize, n: usize| -> Result<&[u8], String> {
        let s = container.get(*at..*at + n).ok_or("the container is cut short")?;
        *at += n;
        Ok(s)
    };
    let mut at = 0;
    if take(&mut at, 4)? != MAGIC {
        return Err("not a stored library file".into());
    }
    let len = u64::from_le_bytes(take(&mut at, 8)?.try_into().map_err(|_| "bad length")?);
    let count = u32::from_le_bytes(take(&mut at, 4)?.try_into().map_err(|_| "bad chunk count")?);
    let mut data = Vec::new();
    let mut chunks = Vec::new();
    for _ in 0..count {
        let n = u32::from_le_bytes(take(&mut at, 4)?.try_into().map_err(|_| "bad chunk length")?) as usize;
        let chunk = take(&mut at, n)?;
        let mut part = miniz_oxide::inflate::decompress_to_vec_zlib(chunk).map_err(|e| format!("a chunk doesn't decompress ({:?})", e.status))?;
        data.append(&mut part);
        chunks.push(chunk.to_vec());
    }
    if at != container.len() || data.len() as u64 != len {
        return Err(format!("{} bytes where {len} were stored", data.len()));
    }
    Ok((data, chunks))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Appends, rewrites, truncation and removal come back byte for byte, through as many
    /// flushes as it takes to recompress a file as one.
    #[test]
    fn stored_files_come_back_exactly() {
        let files = Files::default();
        let mut expect: HashMap<String, Vec<u8>> = HashMap::new();
        let mut stored: HashMap<String, Vec<u8>> = HashMap::new();
        let mut flush = |files: &Files, stored: &mut HashMap<String, Vec<u8>>| {
            for c in files.take_changes().unwrap() {
                match c.container {
                    Some(b) => stored.insert(c.name, b),
                    None => stored.remove(&c.name),
                };
            }
        };
        for i in 0..50u32 {
            let rec = format!("{{\"op\":\"develop\",\"step\":{i},\"exposure\":{}}}\n", f64::from(i) / 10.0).repeat(1 + (i as usize % 3));
            files.append("catalog.log", rec.as_bytes()).unwrap();
            expect.entry("catalog.log".into()).or_default().extend_from_slice(rec.as_bytes());
            if i % 7 == 0 {
                let snap = format!("snapshot {i} {}", "x".repeat(i as usize * 10));
                files.write("catalog.snap", snap.as_bytes()).unwrap();
                expect.insert("catalog.snap".into(), snap.into_bytes());
            }
            if i == 30 {
                files.truncate("catalog.log", 100).unwrap();
                expect.get_mut("catalog.log").unwrap().truncate(100);
            }
            flush(&files, &mut stored);
        }
        files.write("view.json", b"{}").unwrap();
        files.remove("view.json").unwrap();
        flush(&files, &mut stored);
        assert!(!stored.contains_key("view.json"), "a removed file is removed");
        let back = Files::load(&stored.iter().map(|(k, v)| (k.clone(), v.clone())).collect::<Vec<_>>()).unwrap();
        for (name, want) in &expect {
            assert_eq!(back.read(name).unwrap().as_ref(), Some(want), "{name}");
        }
        assert!(stored["catalog.log"].len() < expect["catalog.log"].len() / 3, "the log compresses");
    }

    #[test]
    fn a_damaged_container_is_refused() {
        let files = Files::default();
        files.write("catalog.snap", &b"settings ".repeat(500)).unwrap();
        let mut c = files.take_changes().unwrap().remove(0).container.unwrap();
        let last = c.len() - 1;
        c[last] ^= 0x40;
        assert!(Files::load(&[("catalog.snap".into(), c.clone())]).is_err(), "a flipped bit");
        c.truncate(c.len() - 10);
        assert!(Files::load(&[("catalog.snap".into(), c)]).is_err(), "a cut container");
        assert!(Files::load(&[("x".into(), b"PGZ0".to_vec())]).is_err());
    }
}

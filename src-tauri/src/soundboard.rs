//! Soundboard ZIP export / import with progress events.

use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::task::run_blocking;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipCopyEntry {
    pub src: String,
    pub dest_rel: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgress {
    pub percent: u32,
    pub current: u32,
    pub total: u32,
}

fn emit_progress_if_changed(
    app: &AppHandle,
    event: &str,
    current: u32,
    total: u32,
    last_percent: &mut Option<u32>,
) {
    let percent = if total == 0 {
        100
    } else {
        ((current as u64 * 100) / total as u64) as u32
    };
    if *last_percent == Some(percent) && current < total {
        return;
    }
    *last_percent = Some(percent);
    let _ = app.emit(
        event,
        TransferProgress {
            percent,
            current,
            total,
        },
    );
}

/// Media formats that are already compressed gain ~0% from Deflate while paying
/// heavy CPU cost on export and import. Store them directly; Deflate only
/// uncompressed audio (WAV/AIFF) and SQLite/text files.
fn is_already_compressed(rel: &str) -> bool {
    let ext = Path::new(rel)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp3"
            | "ogg"
            | "oga"
            | "opus"
            | "flac"
            | "m4a"
            | "aac"
            | "wma"
            | "gif"
            | "webp"
            | "png"
            | "jpg"
            | "jpeg"
            | "zip"
    )
}

pub(crate) fn sanitize_zip_rel(rel: &str) -> Result<String, String> {
    let norm = rel.replace('\\', "/");
    if norm.starts_with('/') || norm.contains("..") {
        return Err(format!("invalid zip path: {rel}"));
    }
    Ok(norm)
}

fn safe_extract_path(dest: &Path, dest_norm: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = sanitize_zip_rel(rel)?;
    let out = dest.join(Path::new(&rel));
    // Parent may not exist yet — compare prefix after normalizing.
    let out_norm = out.components().collect::<PathBuf>();
    if !out_norm.starts_with(dest_norm) && !out.starts_with(dest) {
        return Err("zip path escapes destination".into());
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn make_temp_dir(app: AppHandle) -> Result<String, String> {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let base = app
        .path()
        .temp_dir()
        .or_else(|_| app.path().app_cache_dir())
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join(format!("soundninja-{ms}"));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn export_soundboard_zip(
    app: AppHandle,
    zip_path: String,
    entries: Vec<ZipCopyEntry>,
) -> Result<(), String> {
    run_blocking(move || export_soundboard_zip_blocking(app, zip_path, entries)).await
}

fn export_soundboard_zip_blocking(
    app: AppHandle,
    zip_path: String,
    entries: Vec<ZipCopyEntry>,
) -> Result<(), String> {
    if let Some(parent) = Path::new(&zip_path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file = File::create(&zip_path).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(BufWriter::with_capacity(256 * 1024, file));
    let opts_deflate = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let opts_stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let total = entries.len() as u32;
    let total_max = total.max(1);
    let mut last_percent = None;
    emit_progress_if_changed(&app, "soundboard_export_progress", 0, total_max, &mut last_percent);

    for (i, entry) in entries.iter().enumerate() {
        let dest = sanitize_zip_rel(&entry.dest_rel)?;
        let src_file = File::open(&entry.src).map_err(|e| format!("{}: {e}", entry.src))?;
        let mut src = BufReader::with_capacity(128 * 1024, src_file);
        let opts = if is_already_compressed(&dest) {
            opts_stored
        } else {
            opts_deflate
        };
        zip.start_file(&dest, opts).map_err(|e| e.to_string())?;
        std::io::copy(&mut src, &mut zip).map_err(|e| format!("{}: {e}", entry.src))?;
        emit_progress_if_changed(
            &app,
            "soundboard_export_progress",
            (i + 1) as u32,
            total_max,
            &mut last_percent,
        );
    }

    zip.finish().map_err(|e| e.to_string())?;
    emit_progress_if_changed(
        &app,
        "soundboard_export_progress",
        total_max,
        total_max,
        &mut last_percent,
    );
    Ok(())
}

#[tauri::command]
pub async fn import_soundboard_zip(
    app: AppHandle,
    zip_path: String,
    dest_dir: String,
) -> Result<String, String> {
    run_blocking(move || import_soundboard_zip_blocking(app, zip_path, dest_dir)).await
}

fn import_soundboard_zip_blocking(
    app: AppHandle,
    zip_path: String,
    dest_dir: String,
) -> Result<String, String> {
    let dest = PathBuf::from(&dest_dir);
    fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    let dest_abs = dest.canonicalize().unwrap_or_else(|_| dest.to_path_buf());
    let dest_norm = dest_abs.components().collect::<PathBuf>();

    let file = File::open(&zip_path).map_err(|e| e.to_string())?;
    let mut archive =
        ZipArchive::new(BufReader::with_capacity(256 * 1024, file)).map_err(|e| e.to_string())?;

    let has_project = archive.file_names().any(|raw| {
        let name = raw.replace('\\', "/");
        name == "project.sninja" || name.ends_with("/project.sninja")
    });
    if !has_project {
        return Err("ZIP is missing project.sninja".into());
    }

    let total = archive.len() as u32;
    let total_max = total.max(1);
    let mut last_percent = None;
    emit_progress_if_changed(&app, "soundboard_import_progress", 0, total_max, &mut last_percent);

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().replace('\\', "/");
        if name.ends_with('/') {
            let dir = safe_extract_path(&dest, &dest_norm, name.trim_end_matches('/'))?;
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        } else {
            let out = safe_extract_path(&dest, &dest_norm, &name)?;
            if let Some(parent) = out.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let outfile = File::create(&out).map_err(|e| e.to_string())?;
            let mut writer = BufWriter::with_capacity(128 * 1024, outfile);
            std::io::copy(&mut entry, &mut writer).map_err(|e| e.to_string())?;
            std::io::Write::flush(&mut writer).map_err(|e| e.to_string())?;
        }
        emit_progress_if_changed(
            &app,
            "soundboard_import_progress",
            (i + 1) as u32,
            total_max,
            &mut last_percent,
        );
    }

    let db = dest.join("project.sninja");
    if !db.exists() {
        // Nested project.sninja (folder zip)
        for entry in walkdir_one(&dest) {
            if entry.file_name().and_then(|n| n.to_str()) == Some("project.sninja") {
                return Ok(entry.to_string_lossy().to_string());
            }
        }
        return Err("project.sninja not found after extract".into());
    }
    Ok(db.to_string_lossy().to_string())
}

fn walkdir_one(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                out.push(p);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::sanitize_zip_rel;

    #[test]
    fn sanitize_zip_rel_rejects_parent_dir() {
        assert!(sanitize_zip_rel("../etc/passwd").is_err());
        assert!(sanitize_zip_rel("/abs").is_err());
    }

    #[test]
    fn sanitize_zip_rel_normalizes_slashes() {
        assert_eq!(sanitize_zip_rel("a\\b\\c.wav").unwrap(), "a/b/c.wav");
    }
}

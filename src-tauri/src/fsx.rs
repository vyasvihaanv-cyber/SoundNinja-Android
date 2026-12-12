//! Unrestricted absolute-path file helpers.
//!
//! The Projects and Themes folders can live anywhere on disk (portable exe
//! dir or a user-chosen location), which is outside the tauri-plugin-fs
//! AppData scope. These commands run in Rust — unaffected by the frontend
//! filesystem scope — so the UI can read/write theme CSS, list fonts and copy
//! font files regardless of where the data folders were relocated.

use rayon::prelude::*;
use serde::Serialize;
use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};

#[tauri::command(async)]
pub fn read_text_file_abs(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Reads a binary file and returns its base64-encoded contents. Used to load
/// uploaded font files into the frontend as `@font-face` data URLs.
#[tauri::command(async)]
pub fn read_file_base64_abs(path: String) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    Ok(STANDARD.encode(bytes))
}

#[tauri::command(async)]
pub fn write_text_file_abs(path: String, contents: String) -> Result<(), String> {
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, contents).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn write_file_base64_abs(path: String, contents_base64: String) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let bytes = STANDARD
        .decode(contents_base64.trim())
        .map_err(|e| e.to_string())?;
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, bytes).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn path_exists_abs(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command(async)]
pub fn make_dir_abs(path: String) -> Result<(), String> {
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

/// Lists file names in `dir` whose extension is in `exts` (case-insensitive).
/// Pass an empty `exts` to list every file. Non-existent dir → empty list.
#[tauri::command(async)]
pub fn list_dir_files_abs(dir: String, exts: Vec<String>) -> Result<Vec<String>, String> {
    let path = Path::new(&dir);
    if !path.exists() {
        return Ok(vec![]);
    }
    let lower: Vec<String> = exts.iter().map(|e| e.to_lowercase()).collect();
    let mut out = Vec::new();
    for entry in fs::read_dir(path).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if lower.is_empty() {
            out.push(name);
            continue;
        }
        let ext = Path::new(&name)
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if lower.contains(&ext) {
            out.push(name);
        }
    }
    out.sort();
    Ok(out)
}

const IMAGE_EXTS: &[&str] = &["gif", "webp", "png", "jpg", "jpeg"];

/// Absolute paths of image files (gif/webp/png/jpg/jpeg) in `dir`.
/// Direct children only. Missing dir → empty list.
#[tauri::command(async)]
pub fn list_image_files_abs(dir: String) -> Result<Vec<String>, String> {
    let path = Path::new(&dir);
    if !path.exists() {
        return Ok(vec![]);
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(path).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let p = entry.path();
        let ext = p
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if !IMAGE_EXTS.contains(&ext.as_str()) {
            continue;
        }
        out.push(p.to_string_lossy().into_owned());
    }
    out.sort();
    Ok(out)
}

/// Copies `src` to an exact destination path (creates parent dirs).
#[tauri::command(async)]
pub fn copy_file_to_abs(src: String, dst: String) -> Result<String, String> {
    let src_path = PathBuf::from(&src);
    let dst_path = PathBuf::from(&dst);
    if let Some(parent) = dst_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(&src_path, &dst_path).map_err(|e| e.to_string())?;
    Ok(dst_path.to_string_lossy().to_string())
}

/// Copies `src` into `dst_dir`, keeping the original file name.
/// Returns the destination absolute path.
#[tauri::command(async)]
pub fn copy_file_abs(src: String, dst_dir: String) -> Result<String, String> {
    let src_path = PathBuf::from(&src);
    let name = src_path
        .file_name()
        .ok_or_else(|| "source has no file name".to_string())?;
    fs::create_dir_all(&dst_dir).map_err(|e| e.to_string())?;
    let dst = Path::new(&dst_dir).join(name);
    fs::copy(&src_path, &dst).map_err(|e| e.to_string())?;
    Ok(dst.to_string_lossy().to_string())
}

/// Deletes a file if it exists. No error when already absent.
#[tauri::command(async)]
pub fn delete_file_abs(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Deletes a directory recursively if it exists. No error when already absent.
#[tauri::command(async)]
pub fn delete_dir_abs(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if p.exists() {
        fs::remove_dir_all(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportAudioFile {
    pub path: String,
    pub file_name: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportFolderGroup {
    pub name: String,
    pub path: String,
    pub audio: Vec<ImportAudioFile>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportFolder {
    pub path: String,
    pub name: String,
    #[serde(rename = "rootAudio")]
    pub root_audio: Vec<ImportAudioFile>,
    pub groups: Vec<ImportFolderGroup>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportDropScan {
    pub files: Vec<ImportAudioFile>,
    pub folders: Vec<ImportFolder>,
    pub skipped: usize,
}

fn normalize_exts(exts: Vec<String>) -> Vec<String> {
    let out: Vec<String> = exts
        .into_iter()
        .map(|e| e.trim_start_matches('.').to_lowercase())
        .filter(|e| !e.is_empty())
        .collect();
    if out.is_empty() {
        vec!["mp3".into(), "wav".into(), "ogg".into()]
    } else {
        out
    }
}

fn file_ext(path: &Path) -> String {
    path.extension()
        .map(|v| v.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn name_ext(path: &Path) -> String {
    file_name_string(path)
        .rsplit_once('.')
        .map(|(_, ext)| ext.trim().to_lowercase())
        .unwrap_or_default()
}

fn matches_ext(path: &Path, exts: &[String]) -> bool {
    let ext = file_ext(path);
    if !ext.is_empty() && exts.contains(&ext) {
        return true;
    }
    let from_name = name_ext(path);
    !from_name.is_empty() && exts.contains(&from_name)
}

fn normalize_import_path(raw: &str) -> PathBuf {
    let mut s = raw.trim().trim_matches('"').to_string();
    if let Some(rest) = s.strip_prefix("file:///") {
        s = rest.to_string();
    } else if let Some(rest) = s.strip_prefix("file://") {
        s = rest.to_string();
    }
    PathBuf::from(s)
}

/// Fast entry classification: uses `DirEntry::file_type()` directly (zero extra
/// `stat` syscalls on regular files/dirs) and falls back to `fs::metadata` only
/// for symlinks or reparse points (OneDrive placeholders, junctions).
enum EntryKind {
    File,
    Dir,
    Other,
}

fn classify_dir_entry(entry: &fs::DirEntry, path: &Path) -> EntryKind {
    if let Ok(ft) = entry.file_type() {
        if ft.is_file() {
            return EntryKind::File;
        }
        if ft.is_dir() {
            return EntryKind::Dir;
        }
    }
    match fs::metadata(path) {
        Ok(m) if m.is_file() => EntryKind::File,
        Ok(m) if m.is_dir() => EntryKind::Dir,
        _ => EntryKind::Other,
    }
}

fn file_name_string(path: &Path) -> String {
    path.file_name()
        .map(|v| v.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

fn to_audio(path: &Path) -> ImportAudioFile {
    ImportAudioFile {
        path: path.to_string_lossy().into_owned(),
        file_name: file_name_string(path),
    }
}

fn read_error(dir: &Path, e: std::io::Error) -> String {
    format!("Failed to read folder '{}': {}", dir.to_string_lossy(), e)
}

fn collect_audio_recursive(dir: &Path, exts: &[String]) -> Result<Vec<ImportAudioFile>, String> {
    let mut out = Vec::new();
    let mut queue = VecDeque::new();
    queue.push_back(dir.to_path_buf());
    while let Some(current) = queue.pop_front() {
        let entries = fs::read_dir(&current).map_err(|e| read_error(&current, e))?;
        let mut subdirs = Vec::new();
        for entry_res in entries {
            let entry = entry_res.map_err(|e| read_error(&current, e))?;
            let path = entry.path();
            match classify_dir_entry(&entry, &path) {
                EntryKind::File => {
                    if matches_ext(&path, exts) {
                        out.push(to_audio(&path));
                    }
                }
                EntryKind::Dir => subdirs.push(path),
                EntryKind::Other => {}
            }
        }
        subdirs.sort();
        queue.extend(subdirs);
    }
    out.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
    Ok(out)
}

fn scan_folder(dir: &Path, exts: &[String]) -> Result<Option<ImportFolder>, String> {
    let entries = fs::read_dir(dir).map_err(|e| read_error(dir, e))?;
    let mut root_audio = Vec::new();
    let mut subdirs = Vec::new();
    for entry_res in entries {
        let entry = entry_res.map_err(|e| read_error(dir, e))?;
        let path = entry.path();
        match classify_dir_entry(&entry, &path) {
            EntryKind::File => {
                if matches_ext(&path, exts) {
                    root_audio.push(to_audio(&path));
                }
            }
            EntryKind::Dir => subdirs.push(path),
            EntryKind::Other => {}
        }
    }
    root_audio.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
    subdirs.sort();

    // Scan immediate subfolders in parallel while preserving sorted order.
    let group_results: Result<Vec<Option<ImportFolderGroup>>, String> = if subdirs.len() > 1 {
        subdirs
            .par_iter()
            .map(|sub| {
                let audio = collect_audio_recursive(sub, exts)?;
                if audio.is_empty() {
                    return Ok(None);
                }
                Ok(Some(ImportFolderGroup {
                    name: file_name_string(sub),
                    path: sub.to_string_lossy().into_owned(),
                    audio,
                }))
            })
            .collect()
    } else {
        subdirs
            .iter()
            .map(|sub| {
                let audio = collect_audio_recursive(sub, exts)?;
                if audio.is_empty() {
                    return Ok(None);
                }
                Ok(Some(ImportFolderGroup {
                    name: file_name_string(sub),
                    path: sub.to_string_lossy().into_owned(),
                    audio,
                }))
            })
            .collect()
    };
    let groups: Vec<ImportFolderGroup> = group_results?.into_iter().flatten().collect();

    if root_audio.is_empty() && groups.is_empty() {
        return Ok(None);
    }

    Ok(Some(ImportFolder {
        path: dir.to_string_lossy().into_owned(),
        name: file_name_string(dir),
        root_audio,
        groups,
    }))
}

/// Classify dropped/picked paths into loose audio files and folders
/// (root-level audio + one group per immediate subfolder, nested audio flattened).
#[tauri::command(async)]
pub fn inspect_import_drop(
    paths: Vec<String>,
    exts: Vec<String>,
) -> Result<ImportDropScan, String> {
    let exts = normalize_exts(exts);
    let mut files = Vec::new();
    let mut folders = Vec::new();
    let mut skipped = 0usize;

    for raw in paths {
        let path = normalize_import_path(&raw);
        let Ok(meta) = fs::metadata(&path) else {
            skipped += 1;
            continue;
        };
        if meta.is_file() {
            if matches_ext(&path, &exts) {
                files.push(to_audio(&path));
            } else {
                skipped += 1;
            }
        } else if meta.is_dir() {
            match scan_folder(&path, &exts)? {
                Some(folder) => folders.push(folder),
                None => skipped += 1,
            }
        } else {
            skipped += 1;
        }
    }

    Ok(ImportDropScan {
        files,
        folders,
        skipped,
    })
}

#[tauri::command(async)]
pub fn paths_exist_abs(paths: Vec<String>) -> Vec<bool> {
    if paths.len() >= 32 {
        paths.par_iter().map(|p| Path::new(p).exists()).collect()
    } else {
        paths.iter().map(|p| Path::new(p).exists()).collect()
    }
}

#[derive(Serialize)]
pub struct SoundFileMeta {
    pub path: String,
    pub size: u64,
    pub mtime: u64,
}

fn stat_sound_meta(path: String) -> Option<SoundFileMeta> {
    let meta = fs::metadata(&path).ok()?;
    let size = meta.len();
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Some(SoundFileMeta { path, size, mtime })
}

/// Cheap `stat` for board sort (size + mtime). Missing files are omitted.
#[tauri::command(async)]
pub fn get_sound_file_meta(paths: Vec<String>) -> Vec<SoundFileMeta> {
    if paths.len() >= 32 {
        paths.into_par_iter().filter_map(stat_sound_meta).collect()
    } else {
        paths.into_iter().filter_map(stat_sound_meta).collect()
    }
}

#[derive(Serialize)]
pub struct FileNameMatch {
    pub name: String,
    pub paths: Vec<String>,
}

/// BFS scan of `roots` up to `max_depth` for files whose basename is in `names`.
#[tauri::command(async)]
pub fn find_files_by_names(
    roots: Vec<String>,
    names: Vec<String>,
    max_depth: usize,
) -> Result<Vec<FileNameMatch>, String> {
    use std::collections::HashMap;
    let wanted: std::collections::HashSet<String> = names
        .iter()
        .map(|n| n.to_lowercase())
        .collect();
    let mut found: HashMap<String, Vec<String>> = HashMap::new();

    for root in roots {
        let root_path = PathBuf::from(&root);
        if !root_path.exists() {
            continue;
        }
        let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
        queue.push_back((root_path, 0));
        while let Some((dir, depth)) = queue.pop_front() {
            let entries = match fs::read_dir(&dir) {
                Ok(e) => e,
                Err(_) => continue,
            };
            for entry_res in entries {
                let Ok(entry) = entry_res else { continue };
                let path = entry.path();
                let Ok(ty) = entry.file_type() else { continue };
                if ty.is_file() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if wanted.contains(&name.to_lowercase()) {
                        found.entry(name).or_default().push(path.to_string_lossy().to_string());
                    }
                } else if ty.is_dir() && depth < max_depth {
                    queue.push_back((path, depth + 1));
                }
            }
        }
    }

    Ok(found
        .into_iter()
        .map(|(name, paths)| FileNameMatch { name, paths })
        .collect())
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    cleaned.trim().trim_matches('.').to_string()
}

fn guess_ext_from_bytes(header: &[u8]) -> Option<&'static str> {
    if header.len() >= 4 && &header[..4] == b"RIFF" && header.len() >= 12 && &header[8..12] == b"WAVE" {
        return Some("wav");
    }
    if header.len() >= 3 && &header[..3] == b"ID3" {
        return Some("mp3");
    }
    if header.len() >= 2 && header[0] == 0xFF && (header[1] & 0xE0) == 0xE0 {
        return Some("mp3");
    }
    if header.len() >= 4 && &header[..4] == b"OggS" {
        return Some("ogg");
    }
    if header.len() >= 4 && &header[..4] == b"fLaC" {
        return Some("flac");
    }
    if header.len() >= 8 && &header[4..8] == b"ftyp" {
        return Some("m4a");
    }
    if header.len() >= 6 && (&header[..6] == b"GIF87a" || &header[..6] == b"GIF89a") {
        return Some("gif");
    }
    if header.len() >= 8 && &header[..8] == b"\x89PNG\r\n\x1a\n" {
        return Some("png");
    }
    if header.len() >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF {
        return Some("jpg");
    }
    if header.len() >= 12 && &header[..4] == b"RIFF" && &header[8..12] == b"WEBP" {
        return Some("webp");
    }
    if header.len() >= 4 && &header[..4] == b"PK\x03\x04" {
        return Some("zip");
    }
    None
}

fn filename_from_uri(uri: &str, fallback_name: Option<&str>) -> String {
    let decoded = percent_decode(uri);
    let last_seg = decoded
        .split(['/', '\\'])
        .filter(|s| !s.is_empty())
        .next_back()
        .unwrap_or("");
    // SAF document IDs often look like `primary:Music/clip.mp3`
    let after_colon = last_seg.rsplit(':').next().unwrap_or(last_seg);
    let candidate = sanitize_filename(after_colon);
    if !candidate.is_empty() && candidate.contains('.') {
        return candidate;
    }
    let fb = fallback_name.map(sanitize_filename).unwrap_or_default();
    if !candidate.is_empty() {
        if let Some((_, ext)) = fb.rsplit_once('.') {
            return format!("{candidate}.{ext}");
        }
        return candidate;
    }
    if !fb.is_empty() {
        fb
    } else {
        "imported_file".to_string()
    }
}

fn unique_dest_path(dest_dir: &Path, filename: &str) -> PathBuf {
    let candidate = dest_dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match filename.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, Some(e)),
        _ => (filename, None),
    };
    let mut n = 2usize;
    loop {
        let name = match ext {
            Some(e) => format!("{stem}_{n}.{e}"),
            None => format!("{stem}_{n}"),
        };
        let p = dest_dir.join(name);
        if !p.exists() {
            return p;
        }
        n += 1;
    }
}

fn open_uri_or_path_read(app: &tauri::AppHandle, uri_or_path: &str) -> Result<fs::File, String> {
    use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
    if uri_or_path.starts_with("content://") || uri_or_path.starts_with("file://") {
        let url = tauri::Url::parse(uri_or_path).map_err(|e| e.to_string())?;
        let mut opts = OpenOptions::new();
        opts.read(true);
        app.fs()
            .open(FilePath::Url(url), opts)
            .map_err(|e| e.to_string())
    } else {
        fs::File::open(uri_or_path).map_err(|e| e.to_string())
    }
}

#[tauri::command(async)]
pub fn stage_uri_to_local(
    app: tauri::AppHandle,
    uri_or_path: String,
    dest_dir: String,
    fallback_name: Option<String>,
) -> Result<String, String> {
    use std::io::{Read, Write};

    if !uri_or_path.starts_with("content://") && !uri_or_path.starts_with("file://") {
        return Ok(uri_or_path);
    }

    let mut src = open_uri_or_path_read(&app, &uri_or_path)?;
    let mut head = [0u8; 64];
    let n = src.read(&mut head).map_err(|e| e.to_string())?;

    let mut name = filename_from_uri(&uri_or_path, fallback_name.as_deref());
    if !name.contains('.') {
        if let Some(ext) = guess_ext_from_bytes(&head[..n]) {
            name = format!("{name}.{ext}");
        }
    }

    let dir = PathBuf::from(&dest_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dst_path = unique_dest_path(&dir, &name);
    let mut dst = fs::File::create(&dst_path).map_err(|e| e.to_string())?;
    if n > 0 {
        dst.write_all(&head[..n]).map_err(|e| e.to_string())?;
    }
    std::io::copy(&mut src, &mut dst).map_err(|e| e.to_string())?;
    dst.flush().map_err(|e| e.to_string())?;
    Ok(dst_path.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn write_local_file_to_uri(
    app: tauri::AppHandle,
    local_path: String,
    dest_uri_or_path: String,
) -> Result<(), String> {
    use std::io::Write;
    use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};

    let mut src = fs::File::open(&local_path).map_err(|e| e.to_string())?;
    if dest_uri_or_path.starts_with("content://") || dest_uri_or_path.starts_with("file://") {
        let url = tauri::Url::parse(&dest_uri_or_path).map_err(|e| e.to_string())?;
        let mut opts = OpenOptions::new();
        opts.write(true).truncate(true);
        let mut dst = app
            .fs()
            .open(FilePath::Url(url), opts)
            .map_err(|e| e.to_string())?;
        std::io::copy(&mut src, &mut dst).map_err(|e| e.to_string())?;
        dst.flush().map_err(|e| e.to_string())?;
    } else {
        let dst_p = Path::new(&dest_uri_or_path);
        if let Some(parent) = dst_p.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut dst = fs::File::create(dst_p).map_err(|e| e.to_string())?;
        std::io::copy(&mut src, &mut dst).map_err(|e| e.to_string())?;
        dst.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn read_text_from_uri(app: tauri::AppHandle, uri_or_path: String) -> Result<String, String> {
    use std::io::Read;
    let mut f = open_uri_or_path_read(&app, &uri_or_path)?;
    let mut s = String::new();
    f.read_to_string(&mut s).map_err(|e| e.to_string())?;
    Ok(s)
}

#[tauri::command(async)]
pub fn write_text_to_uri(
    app: tauri::AppHandle,
    uri_or_path: String,
    contents: String,
) -> Result<(), String> {
    use std::io::Write;
    use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};

    if uri_or_path.starts_with("content://") || uri_or_path.starts_with("file://") {
        let url = tauri::Url::parse(&uri_or_path).map_err(|e| e.to_string())?;
        let mut opts = OpenOptions::new();
        opts.write(true).truncate(true);
        let mut dst = app
            .fs()
            .open(FilePath::Url(url), opts)
            .map_err(|e| e.to_string())?;
        dst.write_all(contents.as_bytes())
            .map_err(|e| e.to_string())?;
        dst.flush().map_err(|e| e.to_string())?;
    } else {
        write_text_file_abs(uri_or_path, contents)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        inspect_import_drop, list_image_files_abs, ImportAudioFile, ImportDropScan, ImportFolder,
    };
    use std::fs;

    fn write_bytes(path: &std::path::Path, bytes: &[u8]) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, bytes).unwrap();
    }

    #[test]
    fn inspect_import_drop_splits_files_and_flattens_nested_groups() {
        let root = std::env::temp_dir().join(format!("sn-import-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        write_bytes(&root.join("loose.mp3"), b"mp3");
        write_bytes(&root.join("skip.txt"), b"nope");
        let folder = root.join("Board");
        write_bytes(&folder.join("root.wav"), b"wav");
        fs::create_dir_all(folder.join("empty")).unwrap();
        write_bytes(&folder.join("Sub").join("nested.ogg"), b"ogg");
        write_bytes(&folder.join("Sub").join("deep").join("deep.mp3"), b"mp3");

        let scan = inspect_import_drop(
            vec![
                root.join("loose.mp3").to_string_lossy().into_owned(),
                root.join("skip.txt").to_string_lossy().into_owned(),
                folder.to_string_lossy().into_owned(),
            ],
            vec!["mp3".into(), "wav".into(), "ogg".into()],
        )
        .unwrap();
        let _ = fs::remove_dir_all(&root);

        assert_eq!(scan.files.len(), 1);
        assert!(scan.files[0].file_name.eq_ignore_ascii_case("loose.mp3"));
        assert_eq!(scan.skipped, 1);
        assert_eq!(scan.folders.len(), 1);
        assert_eq!(scan.folders[0].name, "Board");
        assert_eq!(scan.folders[0].root_audio.len(), 1);
        assert_eq!(scan.folders[0].groups.len(), 1);
        assert_eq!(scan.folders[0].groups[0].name, "Sub");
        assert_eq!(scan.folders[0].groups[0].audio.len(), 2);
    }

    #[test]
    fn inspect_import_drop_empty_folder_counts_as_skipped() {
        let dir = std::env::temp_dir().join(format!("sn-import-empty-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let scan = inspect_import_drop(
            vec![dir.to_string_lossy().into_owned()],
            vec!["mp3".into()],
        )
        .unwrap();
        let _ = fs::remove_dir_all(&dir);
        assert!(scan.files.is_empty());
        assert!(scan.folders.is_empty());
        assert_eq!(scan.skipped, 1);
    }

    #[test]
    fn inspect_import_drop_root_wav_folder_is_not_skipped() {
        let dir = std::env::temp_dir().join(format!("sn-import-rootwav-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write_bytes(&dir.join("clip.wav"), b"wav");
        let scan = inspect_import_drop(
            vec![dir.to_string_lossy().into_owned()],
            vec!["wav".into()],
        )
        .unwrap();
        let _ = fs::remove_dir_all(&dir);
        assert!(scan.files.is_empty());
        assert_eq!(scan.folders.len(), 1);
        assert_eq!(scan.folders[0].root_audio.len(), 1);
        assert!(scan.folders[0].root_audio[0]
            .file_name
            .eq_ignore_ascii_case("clip.wav"));
        assert_eq!(scan.skipped, 0);
    }

    #[test]
    fn import_folder_json_should_use_root_audio_camel_case() {
        let scan = ImportDropScan {
            files: vec![],
            folders: vec![ImportFolder {
                path: "/tmp/board".into(),
                name: "board".into(),
                root_audio: vec![ImportAudioFile {
                    path: "/tmp/board/a.mp3".into(),
                    file_name: "a.mp3".into(),
                }],
                groups: vec![],
            }],
            skipped: 0,
        };
        let json = serde_json::to_value(&scan).unwrap();
        let folder = &json["folders"][0];
        assert!(folder.get("rootAudio").is_some());
        assert!(folder.get("root_audio").is_none());
        assert_eq!(folder["rootAudio"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn inspect_import_drop_empty_exts_still_finds_root_mp3() {
        let dir = std::env::temp_dir().join(format!("sn-import-defext-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write_bytes(&dir.join("hit.mp3"), b"mp3");
        let scan = inspect_import_drop(vec![dir.to_string_lossy().into_owned()], vec![])
            .unwrap();
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(scan.folders.len(), 1);
        assert_eq!(scan.folders[0].root_audio.len(), 1);
    }

    #[test]
    fn list_image_files_abs_returns_matching_full_paths() {
        let dir = std::env::temp_dir().join(format!("sn-img-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.gif"), b"GIF89a").unwrap();
        fs::write(dir.join("b.txt"), b"nope").unwrap();
        fs::write(dir.join("c.PNG"), b"png").unwrap();
        let listed = list_image_files_abs(dir.to_string_lossy().into_owned()).unwrap();
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(listed.len(), 2);
        let lower: Vec<String> = listed.iter().map(|p| p.replace('\\', "/").to_lowercase()).collect();
        assert!(lower.iter().any(|p| p.ends_with("/a.gif")));
        assert!(lower.iter().any(|p| p.ends_with("/c.png")));
    }

    #[test]
    fn list_image_files_abs_missing_dir_is_empty() {
        let listed = list_image_files_abs(String::from("/this/path/does/not/exist-sn-test")).unwrap();
        assert!(listed.is_empty());
    }
}
